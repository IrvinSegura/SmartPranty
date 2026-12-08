import enum
import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Index, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, str_enum
from app.core.dates import utc_now


class ActivityKind(str, enum.Enum):
    PANTRY_ADDED = "pantry_added"
    PANTRY_USED = "pantry_used"
    PANTRY_DISCARDED = "pantry_discarded"
    PANTRY_MOVED = "pantry_moved"
    SHOPPING_ADDED = "shopping_added"
    SHOPPING_CHECKED = "shopping_checked"
    SHOPPING_CHECKOUT = "shopping_checkout"
    MEMBER_JOINED = "member_joined"
    MEMBER_LEFT = "member_left"
    MEMBER_REMOVED = "member_removed"
    PLAN_CREATED = "plan_created"


class ActivityEvent(Base):
    """One thing a member did in a shared household: the history the Household tab shows to everyone."""

    __tablename__ = "activity_events"
    __table_args__ = (Index("ix_activity_events_household_created_at", "household_id", "created_at"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    household_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("households.id", ondelete="CASCADE"))
    actor_user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    # Copied, so the history still says who did it after that person leaves or deletes the account.
    actor_name: Mapped[str] = mapped_column(String(80))
    kind: Mapped[ActivityKind] = mapped_column(str_enum(ActivityKind))
    # What it was about: an item name, a recipe title, a member's name.
    subject: Mapped[str | None] = mapped_column(String(160))
    # Extra context for the sentence: a storage location, or "recipe" / "plan" for lines added in bulk.
    detail: Mapped[str | None] = mapped_column(String(40))
    count: Mapped[int] = mapped_column(Integer, default=1)
    # Set in Python with microseconds so the order is exact on SQLite too, and the polling cursor never skips.
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
