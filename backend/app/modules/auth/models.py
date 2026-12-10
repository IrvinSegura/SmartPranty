import enum
import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Index, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, str_enum


class User(Base):
    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    # Stored lowercase so "Ana@Mail.com" and "ana@mail.com" are the same account.
    email: Mapped[str] = mapped_column(String(254), unique=True)
    display_name: Mapped[str] = mapped_column(String(80))
    password_hash: Mapped[str] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class AuthSession(Base):
    """One signed-in device. Opaque tokens (not JWT) so signing out or removing a device takes effect at once."""

    __tablename__ = "auth_sessions"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())



class AttemptKind(str, enum.Enum):
    LOGIN = "login"
    REGISTER = "register"
    # Not sign-in attempts, but throttled the same way (see auth/rate_limit.py); `email` then holds the subject key.
    INVITATION = "invitation"
    CAPTURE = "capture"
    # An AI capture running right now (a row per capture, deleted when it ends), so every API process sees them all.
    CAPTURE_RUNNING = "capture_running"


class AuthAttempt(Base):
    """A sign-in or sign-up attempt, counted over a sliding window to slow down guessing (see auth/rate_limit.py).

    Login rows are written before the password is checked and deleted on success, so they count failures.
    The same table holds the other throttled actions (see AttemptKind): for those `email` and `ip` hold subject keys
    ("user:<id>", "household:<id>"), and a "capture_running" row lives only while that AI capture runs.
    """

    __tablename__ = "auth_attempts"
    # Match the two counting queries: (kind, ip, time) and (kind, email, ip, time).
    __table_args__ = (
        Index("ix_auth_attempts_kind_ip_created_at", "kind", "ip", "created_at"),
        Index("ix_auth_attempts_kind_email_ip_created_at", "kind", "email", "ip", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    kind: Mapped[AttemptKind] = mapped_column(str_enum(AttemptKind))
    email: Mapped[str] = mapped_column(String(254))
    ip: Mapped[str] = mapped_column(String(64))
    # Set in Python (not server_default) so SQLite and Postgres compare it the same way against the window start.
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
