"""Accounts and device sessions. Knows nothing about households, so other modules can depend on it, not the reverse."""

from datetime import timedelta

from fastapi import HTTPException
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.dates import utc_now
from app.modules.auth import rate_limit
from app.modules.auth.models import AuthSession, User
from app.modules.auth.security import (
    DUMMY_PASSWORD_HASH,
    hash_password,
    hash_token,
    new_session_token,
    verify_password,
)

EMAIL_TAKEN = "Ya existe una cuenta con ese correo. Inicia sesión."
BAD_CREDENTIALS = "Correo o contraseña incorrectos."


def normalize_email(email: str) -> str:
    return email.strip().lower()


def start_session(db: Session, user: User) -> str:
    """Creates a session for one device and returns its token (shown once; only its hash is stored)."""
    now = utc_now()
    # Housekeeping: the user's expired sessions are useless and would otherwise pile up forever.
    db.execute(delete(AuthSession).where(AuthSession.user_id == user.id, AuthSession.expires_at < now))
    token = new_session_token()
    db.add(
        AuthSession(
            user_id=user.id,
            token_hash=hash_token(token),
            expires_at=now + timedelta(days=settings.session_ttl_days),
        )
    )
    db.commit()
    return token


def register(db: Session, email: str, password: str, display_name: str, ip: str) -> tuple[User, str]:
    email = normalize_email(email)
    rate_limit.claim_register_attempt(db, email, ip)
    if db.scalar(select(User.id).where(User.email == email)) is not None:
        raise HTTPException(status_code=409, detail=EMAIL_TAKEN)
    db.commit()  # release the connection while the password is hashed
    user = User(email=email, display_name=display_name, password_hash=hash_password(password))
    db.add(user)
    try:
        db.flush()
    except IntegrityError as exc:  # two sign-ups with the same email at the same time
        db.rollback()
        raise HTTPException(status_code=409, detail=EMAIL_TAKEN) from exc
    return user, start_session(db, user)


def authenticate(db: Session, email: str, password: str, ip: str) -> tuple[User, str]:
    email = normalize_email(email)
    user = db.scalar(select(User).where(User.email == email))
    stored_hash = user.password_hash if user else DUMMY_PASSWORD_HASH
    # Commits the attempt (and ends the transaction) before the slow hash; raises 429 when over a limit.
    rate_limit.claim_login_attempt(db, email, ip)
    if not verify_password(password, stored_hash) or user is None:
        raise HTTPException(status_code=401, detail=BAD_CREDENTIALS)
    rate_limit.clear_login_failures(db, email, ip)
    return user, start_session(db, user)


def end_session(db: Session, session: AuthSession) -> None:
    db.delete(session)
    db.commit()
