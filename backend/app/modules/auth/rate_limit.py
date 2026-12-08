"""Sign-in and sign-up throttling backed by the database, so it holds across restarts and several API workers.

Each attempt is committed *before* it is counted (and before the slow password hash), so parallel requests see
each other: the n-th request of a burst counts at least n attempts and only `limit` of them get through.

Limits, over a sliding window:
- login, per email + IP: stops guessing one account's password without letting others lock its owner out;
- login, per IP: stops one client sweeping through many emails;
- login, per email from any IP: caps guessing one password from rotating addresses;
- sign-up, per IP: stops mass account creation (and checking which emails exist via the 409);
- invitation codes, per user and per IP: stops guessing codes to join other households;
- AI captures, per user and per household per day: each one is a paid Claude call.

IPv6 clients are counted per /64, the block one customer usually gets, so rotating addresses inside it does not help.
"""

import ipaddress
import math
import secrets
import uuid
from datetime import datetime, timedelta

from fastapi import HTTPException, Request
from sqlalchemy import ColumnElement, delete, func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.dates import as_utc, utc_now
from app.modules.auth.models import AttemptKind, AuthAttempt

# Pruning old rows on every attempt makes concurrent requests wait on the same row locks during an attack.
_PRUNE_ONE_IN = 20


def client_ip(request: Request) -> str:
    """The direct peer (its /64 for IPv6). Behind a reverse proxy, run uvicorn with --proxy-headers."""
    host = request.client.host if request.client else "unknown"
    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        return host
    if isinstance(address, ipaddress.IPv6Address):
        if address.ipv4_mapped is not None:
            return str(address.ipv4_mapped)  # dual-stack sockets report IPv4 clients as ::ffff:a.b.c.d
        return str(ipaddress.ip_network(f"{address}/64", strict=False))
    return str(address)


def _count(db: Session, condition: ColumnElement[bool]) -> int:
    return db.scalar(select(func.count()).select_from(AuthAttempt).where(condition)) or 0


def _too_many(db: Session, condition: ColumnElement[bool], window: timedelta, now: datetime) -> HTTPException:
    oldest = db.scalar(select(func.min(AuthAttempt.created_at)).where(condition))
    wait = max(1, math.ceil(((as_utc(oldest) + window) - now).total_seconds())) if oldest else 60
    return HTTPException(
        status_code=429,
        detail=f"Demasiados intentos. Espera {math.ceil(wait / 60)} min e intenta de nuevo.",
        headers={"Retry-After": str(wait)},
    )


def _claim(
    db: Session,
    kind: AttemptKind,
    email: str,
    ip: str,
    window: timedelta,
    limits: list[tuple[ColumnElement[bool], int]],
) -> None:
    """Records an attempt, then rejects it with 429 if any limit is exceeded counting it."""
    now = utc_now()
    start = now - window
    if secrets.randbelow(_PRUNE_ONE_IN) == 0:
        db.execute(delete(AuthAttempt).where(AuthAttempt.kind == kind, AuthAttempt.created_at < start))
    attempt = AuthAttempt(kind=kind, email=email, ip=ip, created_at=now)
    db.add(attempt)
    db.commit()  # visible to concurrent requests from here on

    recent = (AuthAttempt.kind == kind) & (AuthAttempt.created_at >= start)
    for condition, limit in limits:
        if _count(db, recent & condition) > limit:
            db.delete(attempt)  # a rejected attempt must not extend the lockout
            db.commit()
            raise _too_many(db, recent & condition, window, now)
    db.commit()  # end the read transaction: the connection goes back to the pool while the password is hashed


def claim_login_attempt(db: Session, email: str, ip: str) -> None:
    """Counts as a failure until clear_login_failures() is called after a correct password."""
    _claim(
        db,
        AttemptKind.LOGIN,
        email,
        ip,
        timedelta(minutes=settings.login_failure_window_minutes),
        [
            ((AuthAttempt.email == email) & (AuthAttempt.ip == ip), settings.login_max_failures_per_email_ip),
            (AuthAttempt.ip == ip, settings.login_max_failures_per_ip),
            (AuthAttempt.email == email, settings.login_max_failures_per_email),
        ],
    )


def clear_login_failures(db: Session, email: str, ip: str) -> None:
    """Not committed here: it is saved together with the new session."""
    db.execute(
        delete(AuthAttempt).where(
            AuthAttempt.kind == AttemptKind.LOGIN, AuthAttempt.email == email, AuthAttempt.ip == ip
        )
    )


def claim_register_attempt(db: Session, email: str, ip: str) -> None:
    _claim(
        db,
        AttemptKind.REGISTER,
        email,
        ip,
        timedelta(minutes=settings.register_window_minutes),
        [(AuthAttempt.ip == ip, settings.register_max_per_ip)],
    )


def claim_invitation_attempt(db: Session, user_id: uuid.UUID, ip: str) -> None:
    """Every code tried counts (joining is rare, so legitimate users never get near the limit)."""
    subject = f"user:{user_id}"
    _claim(
        db,
        AttemptKind.INVITATION,
        subject,
        ip,
        timedelta(minutes=settings.invitation_window_minutes),
        [
            (AuthAttempt.email == subject, settings.invitation_max_attempts_per_user),
            (AuthAttempt.ip == ip, settings.invitation_max_attempts_per_ip),
        ],
    )


def claim_capture(db: Session, user_id: uuid.UUID, household_id: uuid.UUID) -> None:
    """One paid AI call. The household key is kept in `ip` so both limits use the existing indexes."""
    subject = f"user:{user_id}"
    household = f"household:{household_id}"
    _claim(
        db,
        AttemptKind.CAPTURE,
        subject,
        household,
        timedelta(days=1),
        [
            (AuthAttempt.email == subject, settings.capture_max_per_user_per_day),
            (AuthAttempt.ip == household, settings.capture_max_per_household_per_day),
        ],
    )
