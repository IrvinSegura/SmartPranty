"""Household activity: what each member did, and how much of it the others have not seen yet."""

import uuid
from datetime import UTC, datetime

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.core.dates import as_utc, utc_now
from app.modules.activity.models import ActivityEvent, ActivityKind
from app.modules.activity.schemas import ActivityEventRead
from app.modules.auth.models import User
from app.modules.households.models import HouseholdMember


def record(
    db: Session,
    household_id: uuid.UUID,
    actor: User | None,
    kind: ActivityKind,
    subject: str | None = None,
    *,
    detail: str | None = None,
    count: int = 1,
) -> None:
    """Adds the event to the session only: it is saved by the caller's commit, together with the change it describes."""
    db.add(
        ActivityEvent(
            household_id=household_id,
            actor_user_id=actor.id if actor else None,
            actor_name=actor.display_name if actor else "Alguien",
            kind=kind,
            subject=subject[:160] if subject else None,
            detail=detail,
            count=count,
        )
    )


def _utc(value: datetime) -> datetime:
    return as_utc(value).astimezone(UTC)


def list_events(
    db: Session,
    household_id: uuid.UUID,
    limit: int,
    before: datetime | None = None,
    after: datetime | None = None,
) -> list[ActivityEvent]:
    """Newest first. `before` pages back through history; `after` returns only what happened since a poll."""
    stmt = select(ActivityEvent).where(ActivityEvent.household_id == household_id)
    if before is not None:
        stmt = stmt.where(ActivityEvent.created_at < _utc(before))
    if after is not None:
        stmt = stmt.where(ActivityEvent.created_at > _utc(after))
    stmt = stmt.order_by(ActivityEvent.created_at.desc(), ActivityEvent.id.desc()).limit(limit)
    return list(db.scalars(stmt))


def unread_count(db: Session, membership: HouseholdMember) -> int:
    """What the others did since this member last opened the history (or since they joined)."""
    seen_at = membership.activity_seen_at or membership.created_at
    return db.scalar(
        select(func.count())
        .select_from(ActivityEvent)
        .where(
            ActivityEvent.household_id == membership.household_id,
            ActivityEvent.created_at > _utc(seen_at),
            or_(ActivityEvent.actor_user_id.is_(None), ActivityEvent.actor_user_id != membership.user_id),
        )
    ) or 0


def mark_seen(db: Session, membership: HouseholdMember) -> None:
    membership.activity_seen_at = utc_now()
    db.commit()


def to_read(event: ActivityEvent, user_id: uuid.UUID) -> ActivityEventRead:
    return ActivityEventRead(
        id=event.id,
        kind=event.kind,
        actor_name=event.actor_name,
        is_mine=event.actor_user_id == user_id,
        subject=event.subject,
        detail=event.detail,
        count=event.count,
        created_at=_utc(event.created_at),
    )
