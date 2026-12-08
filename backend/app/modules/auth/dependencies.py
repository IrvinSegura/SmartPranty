from datetime import UTC, datetime

from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.dates import as_utc
from app.modules.auth.models import AuthSession, User
from app.modules.auth.security import hash_token

# auto_error=False so a missing header returns our 401 (with WWW-Authenticate) instead of FastAPI's 403.
bearer = HTTPBearer(auto_error=False)


def _unauthorized() -> HTTPException:
    return HTTPException(
        status_code=401,
        detail="Tu sesión expiró. Vuelve a iniciar sesión.",
        headers={"WWW-Authenticate": "Bearer"},
    )


def get_current_session(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> AuthSession:
    if credentials is None:
        raise _unauthorized()
    session = db.scalar(select(AuthSession).where(AuthSession.token_hash == hash_token(credentials.credentials)))
    if session is None or as_utc(session.expires_at) <= datetime.now(UTC):
        raise _unauthorized()
    return session


def get_current_user(session: AuthSession = Depends(get_current_session), db: Session = Depends(get_db)) -> User:
    user = db.get(User, session.user_id)
    if user is None:
        raise _unauthorized()
    return user
