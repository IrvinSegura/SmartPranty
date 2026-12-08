from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.modules.auth import service
from app.modules.auth.dependencies import get_current_session, get_current_user
from app.modules.auth.models import AuthSession, User
from app.modules.auth.rate_limit import client_ip
from app.modules.auth.schemas import LoginRequest, RegisterRequest, SessionRead, UserRead

router = APIRouter(prefix="/auth", tags=["auth"])

TOO_MANY = {429: {"description": "Too many attempts; see the Retry-After header"}}


@router.post("/register", response_model=SessionRead, status_code=201, responses=TOO_MANY)
def register(payload: RegisterRequest, request: Request, db: Session = Depends(get_db)) -> SessionRead:
    user, token = service.register(db, payload.email, payload.password, payload.display_name, client_ip(request))
    return SessionRead(token=token, user=UserRead.model_validate(user))


@router.post("/login", response_model=SessionRead, responses=TOO_MANY)
def login(payload: LoginRequest, request: Request, db: Session = Depends(get_db)) -> SessionRead:
    user, token = service.authenticate(db, payload.email, payload.password, client_ip(request))
    return SessionRead(token=token, user=UserRead.model_validate(user))


@router.post("/logout", status_code=204)
def logout(session: AuthSession = Depends(get_current_session), db: Session = Depends(get_db)) -> Response:
    service.end_session(db, session)
    return Response(status_code=204)


@router.get("/me", response_model=UserRead)
def me(user: User = Depends(get_current_user)) -> User:
    """The signed-in account. Its households are at GET /households."""
    return user
