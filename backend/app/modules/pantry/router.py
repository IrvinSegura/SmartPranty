import uuid
from datetime import date, timedelta
from typing import Annotated

from fastapi import APIRouter, Body, Depends, Query, Response
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.database import get_db
from app.core.dates import local_today
from app.modules.activity import service as activity
from app.modules.activity.models import ActivityKind
from app.modules.auth.dependencies import get_current_user
from app.modules.auth.models import User
from app.modules.catalog.models import StorageLocation
from app.modules.households.access import current_membership, require_member_of
from app.modules.households.models import HouseholdMember
from app.modules.pantry import service
from app.modules.pantry.models import ConsumptionKind, PantryItem
from app.modules.pantry.schemas import (
    ConsumeRequest,
    DigestRead,
    PantryItemCreate,
    PantryItemRead,
    PantryItemUpdate,
    PantryStatsRead,
    UpcomingDigestRead,
)

router = APIRouter(tags=["pantry"])

# A long receipt has ~60 lines; anything far beyond that is not a real purchase.
MAX_LINES_PER_SAVE = 200


def _item_for_member(db: Session, item_id: uuid.UUID, user: User, *, for_update: bool = False) -> PantryItem:
    item = service.get_item(db, item_id, for_update=for_update)
    require_member_of(db, item.household_id, user, not_found=service.ITEM_NOT_FOUND)
    return item


@router.get(
    "/households/{household_id}/pantry",
    response_model=list[PantryItemRead],
    dependencies=[Depends(current_membership)],
)
def list_pantry(
    household_id: uuid.UUID,
    location: StorageLocation | None = None,
    today: date = Depends(local_today),
    db: Session = Depends(get_db),
):
    return [service.to_read(i, today) for i in service.list_active(db, household_id, today, location, with_catalog=True)]


@router.post("/households/{household_id}/pantry", response_model=list[PantryItemRead], status_code=201)
def add_to_pantry(
    household_id: uuid.UUID,
    payload: Annotated[list[PantryItemCreate], Body(max_length=MAX_LINES_PER_SAVE)],
    membership: HouseholdMember = Depends(current_membership),
    today: date = Depends(local_today),
    db: Session = Depends(get_db),
):
    if payload:
        activity.record(
            db, household_id, membership.user, ActivityKind.PANTRY_ADDED, payload[0].display_name, count=len(payload)
        )
    return [service.to_read(i, today) for i in service.add_items(db, household_id, payload, today)]


@router.get(
    "/households/{household_id}/pantry/digest",
    response_model=DigestRead | None,
    dependencies=[Depends(current_membership)],
)
def daily_digest(household_id: uuid.UUID, today: date = Depends(local_today), db: Session = Depends(get_db)):
    digest = service.build_digest(service.list_active(db, household_id, today), today, settings.soon_threshold_days)
    return digest if digest is not None else Response(status_code=204)


@router.get(
    "/households/{household_id}/pantry/digests",
    response_model=list[UpcomingDigestRead],
    dependencies=[Depends(current_membership)],
)
def upcoming_digests(
    household_id: uuid.UUID,
    days: int = Query(7, ge=1, le=14, description="How many days, starting today"),
    today: date = Depends(local_today),
    db: Session = Depends(get_db),
):
    """Digests for the coming days, assuming the pantry does not change. Days with nothing urgent are left out.

    The app schedules one local notification per returned day and re-syncs whenever it is opened,
    so the messages stay accurate without push notifications.
    """
    items = service.list_active(db, household_id, today)
    upcoming = []
    for offset in range(days):
        day = today + timedelta(days=offset)
        digest = service.build_digest(items, day, settings.soon_threshold_days)
        if digest is not None:
            upcoming.append(UpcomingDigestRead(day=day, **digest.model_dump()))
    return upcoming


@router.get(
    "/households/{household_id}/pantry/stats",
    response_model=PantryStatsRead,
    dependencies=[Depends(current_membership)],
)
def pantry_stats(
    household_id: uuid.UUID,
    month: str | None = Query(None, pattern=r"^\d{4}-(0[1-9]|1[0-2])$", description="YYYY-MM; defaults to this month"),
    today: date = Depends(local_today),
    db: Session = Depends(get_db),
):
    """What was rescued (used close to its date) and what was thrown away in one month, with estimated value."""
    month_start = date.fromisoformat(f"{month}-01") if month else today.replace(day=1)
    return service.month_stats(db, household_id, month_start, settings.soon_threshold_days)


@router.patch("/pantry/{item_id}", response_model=PantryItemRead)
def update_pantry_item(
    item_id: uuid.UUID,
    payload: PantryItemUpdate,
    user: User = Depends(get_current_user),
    today: date = Depends(local_today),
    db: Session = Depends(get_db),
):
    item = _item_for_member(db, item_id, user, for_update=True)
    if payload.location is not None and payload.location != item.location:
        activity.record(
            db, item.household_id, user, ActivityKind.PANTRY_MOVED, item.display_name, detail=payload.location.value
        )
    item = service.update_item(db, item, payload, today)
    return service.to_read(item, today)


@router.post("/pantry/{item_id}/consume", response_model=PantryItemRead)
def consume_pantry_item(
    item_id: uuid.UUID,
    payload: ConsumeRequest,
    user: User = Depends(get_current_user),
    today: date = Depends(local_today),
    db: Session = Depends(get_db),
):
    item = _item_for_member(db, item_id, user)
    kind = ActivityKind.PANTRY_USED if payload.kind == ConsumptionKind.USED else ActivityKind.PANTRY_DISCARDED
    # A repeated or concurrent request (offline replay, two members) gets its 409 here, before any history entry.
    service.claim_consumption(db, item, payload.kind)
    activity.record(db, item.household_id, user, kind, item.display_name)
    item = service.consume_item(db, item, payload.kind, today)
    return service.to_read(item, today)
