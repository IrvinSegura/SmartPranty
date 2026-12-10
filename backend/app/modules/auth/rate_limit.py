"""Sign-in and sign-up throttling backed by the database, so it holds across restarts and several API workers.

Each attempt is committed *before* it is counted (and before the slow password hash), so parallel requests see
each other: the n-th request of a burst counts at least n attempts and only `limit` of them get through.

Limits, over a sliding window:
- login, per email + IP: stops guessing one account's password without letting others lock its owner out;
- login, per IP: stops one client sweeping through many emails;
- login, per email from any IP: caps guessing one password from rotating addresses;
- sign-up, per IP: stops mass account creation (and checking which emails exist via the 409);
- invitation codes, per user and per IP: stops guessing codes to join other households;
- AI captures, per user and per household per day: each one is a paid Claude call;
- AI captures running at once, overall, per user and per IP: each one holds a worker thread while Claude works.

IPv6 clients are counted per /64, the block one customer usually gets, so rotating addresses inside it does not help.
"""

import ipaddress
import logging
import math
import secrets
import uuid
from datetime import datetime, timedelta

from fastapi import HTTPException, Request
from sqlalchemy import ColumnElement, delete, func, select, true
from sqlalchemy.exc import OperationalError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.dates import as_utc, utc_now
from app.modules.auth.models import AttemptKind, AuthAttempt

logger = logging.getLogger(__name__)

# Pruning old rows on every attempt makes concurrent requests wait on the same row locks during an attack.
_PRUNE_ONE_IN = 20
# A capture ends well before this (one Claude timeout, capture/router.py CLAUDE_TIMEOUT_SECONDS, plus one quick retry);
# a row older than this was left by a process that died mid-capture, and stops counting. Keep it above that timeout.
CAPTURE_RUNNING_MAX_AGE = timedelta(minutes=5)
# Any fixed number: the key of the PostgreSQL advisory lock that serializes start_capture() across processes.
_CAPTURE_SLOT_LOCK = 0x5350_4341
# Each turn takes milliseconds; a request still waiting after this answers "busy" (503) instead of queueing on.
CAPTURE_SLOT_LOCK_WAIT = "2s"
_LOCK_NOT_AVAILABLE = "55P03"  # PostgreSQL's code for a lock_timeout
# When every capture slot of the service is busy: a short capture finishes in about this long.
BUSY_RETRY_AFTER_SECONDS = 10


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
) -> AuthAttempt:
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
    return attempt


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


def claim_capture(db: Session, user_id: uuid.UUID, household_id: uuid.UUID) -> uuid.UUID:
    """One paid AI call. The household key is kept in `ip` so both limits use the existing indexes.

    Returns the claim's id, for release_capture() when the call turns out to cost nothing.
    """
    subject = f"user:{user_id}"
    household = f"household:{household_id}"
    return _claim(
        db,
        AttemptKind.CAPTURE,
        subject,
        household,
        timedelta(days=1),
        [
            (AuthAttempt.email == subject, settings.capture_max_per_user_per_day),
            (AuthAttempt.ip == household, settings.capture_max_per_household_per_day),
        ],
    ).id


def release_capture(db: Session, claim_id: uuid.UUID) -> None:
    """Gives back a capture the AI service never billed (it was down, saturated or rejected the request)."""
    db.execute(delete(AuthAttempt).where(AuthAttempt.id == claim_id, AuthAttempt.kind == AttemptKind.CAPTURE))
    db.commit()


def start_capture(db: Session, user_id: uuid.UUID, ip: str) -> uuid.UUID:
    """Takes a running-capture slot (429 or 503 when none is free); give it back with finish_capture().

    Counted in the database, so the limits hold across every API process. Unlike _claim(), starts are serialized
    with a transaction lock and a row is written only once it fits: a refused request never holds a slot, even for
    an instant, so a burst of them cannot crowd out other users.
    """
    if db.get_bind().dialect.name == "postgresql":
        _lock_capture_slots(db)
    now = _database_now(db)
    start = now - CAPTURE_RUNNING_MAX_AGE
    if secrets.randbelow(_PRUNE_ONE_IN) == 0:
        db.execute(delete(AuthAttempt).where(AuthAttempt.kind == AttemptKind.CAPTURE_RUNNING, AuthAttempt.created_at < start))
    subject = f"user:{user_id}"
    running = (AuthAttempt.kind == AttemptKind.CAPTURE_RUNNING) & (AuthAttempt.created_at >= start)
    limits = [
        (AuthAttempt.email == subject, settings.capture_max_in_flight_per_user, _busy_user),
        (AuthAttempt.ip == ip, settings.capture_max_in_flight_per_ip, _busy_network),
        (true(), settings.capture_max_in_flight, _busy_service),
    ]
    for condition, limit, refusal in limits:
        if _count(db, running & condition) >= limit:
            db.rollback()
            raise refusal()
    slot = AuthAttempt(kind=AttemptKind.CAPTURE_RUNNING, email=subject, ip=ip, created_at=now)
    db.add(slot)
    db.commit()
    return slot.id


def _lock_capture_slots(db: Session) -> None:
    """Waits its turn for the lock, but not forever: a queue of requests must not take every pooled connection.

    Released by the commit or rollback in start_capture(); it covers a few quick queries, never the Claude call.
    """
    db.execute(select(func.set_config("lock_timeout", CAPTURE_SLOT_LOCK_WAIT, True)))  # this transaction only
    try:
        db.execute(select(func.pg_advisory_xact_lock(_CAPTURE_SLOT_LOCK)))
    except OperationalError as exc:
        db.rollback()
        if getattr(exc.orig, "sqlstate", None) == _LOCK_NOT_AVAILABLE:
            raise _busy_service() from exc
        raise


def _database_now(db: Session) -> datetime:
    """The database's clock: every API process dates and ages its running captures against the same one.

    With each process's own clock, one running a few minutes behind would write rows the others already consider
    stale. SQLite (the tests' database, one process) has no time zone-aware clock, so it uses the process's.
    """
    if db.get_bind().dialect.name == "postgresql":
        return as_utc(db.scalar(select(func.clock_timestamp())))
    return utc_now()


def finish_capture(db: Session, running_id: uuid.UUID) -> None:
    """Frees the slot. A failure here is only logged: the row stops counting after CAPTURE_RUNNING_MAX_AGE."""
    try:
        db.rollback()  # whatever the capture left half done; its own writes were committed or given up already
        db.execute(
            delete(AuthAttempt).where(AuthAttempt.id == running_id, AuthAttempt.kind == AttemptKind.CAPTURE_RUNNING)
        )
        db.commit()
    except SQLAlchemyError:
        logger.exception("Could not free a running-capture slot")
        db.rollback()


def _busy_user() -> HTTPException:
    return HTTPException(status_code=429, detail="Ya tienes una captura en curso. Espera a que termine.")


def _busy_network() -> HTTPException:
    return HTTPException(status_code=429, detail="Hay varias capturas en curso desde tu red. Espera a que terminen.")


def _busy_service() -> HTTPException:
    return HTTPException(
        status_code=503,
        detail="Hay muchas capturas en curso. Intenta de nuevo en unos segundos.",
        headers={"Retry-After": str(BUSY_RETRY_AFTER_SECONDS)},
    )
