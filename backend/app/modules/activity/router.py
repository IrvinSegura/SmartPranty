from datetime import datetime

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.modules.activity import service
from app.modules.activity.schemas import ActivityPage
from app.modules.households.access import current_membership
from app.modules.households.models import HouseholdMember

router = APIRouter(prefix="/households/{household_id}/activity", tags=["activity"])


@router.get("", response_model=ActivityPage)
def list_activity(
    limit: int = Query(30, ge=1, le=100),
    before: datetime | None = Query(None, description="Older than this time: the next page of history"),
    after: datetime | None = Query(None, description="Newer than this time: what happened since the last poll"),
    membership: HouseholdMember = Depends(current_membership),
    db: Session = Depends(get_db),
) -> ActivityPage:
    events = service.list_events(db, membership.household_id, limit, before=before, after=after)
    return ActivityPage(
        events=[service.to_read(e, membership.user_id) for e in events],
        unread_count=service.unread_count(db, membership),
    )


@router.post("/seen", status_code=204)
def mark_activity_seen(membership: HouseholdMember = Depends(current_membership), db: Session = Depends(get_db)):
    """Clears the unread count (the Household tab badge) for the caller."""
    service.mark_seen(db, membership)
    return Response(status_code=204)
