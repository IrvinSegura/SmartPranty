import uuid
from datetime import datetime

from pydantic import BaseModel

from app.modules.activity.models import ActivityKind


class ActivityEventRead(BaseModel):
    id: uuid.UUID
    kind: ActivityKind
    actor_name: str
    # True for the caller's own actions: the app says "Tú" and never alerts about them.
    is_mine: bool
    subject: str | None
    detail: str | None
    count: int
    created_at: datetime


class ActivityPage(BaseModel):
    events: list[ActivityEventRead]
    # Events by other members since the caller last marked the history as seen.
    unread_count: int
