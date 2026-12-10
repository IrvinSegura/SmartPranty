import logging
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import date
from functools import lru_cache

import anthropic
from fastapi import APIRouter, Depends, HTTPException, Request, UploadFile
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.database import get_db, release_connection
from app.core.dates import local_today
from app.modules.capture.parser import CaptureError, CaptureParser
from app.modules.capture.schemas import CaptureResult, TextCaptureRequest
from app.modules.catalog.models import CatalogItem
from app.modules.auth.rate_limit import claim_capture, client_ip, finish_capture, release_capture, start_capture
from app.modules.households.access import current_membership
from app.modules.households.models import HouseholdMember

router = APIRouter(
    prefix="/households/{household_id}/capture",
    tags=["capture"],
    dependencies=[Depends(current_membership)],
)

logger = logging.getLogger(__name__)

ALLOWED_IMAGE_TYPES = {"image/jpeg", "image/png", "image/webp"}
MAX_IMAGE_BYTES = 8 * 1024 * 1024
# Longer than a slow receipt takes, shorter than the SDK's 10-minute default, so a stuck call frees its worker.
CLAUDE_TIMEOUT_SECONDS = 60


def get_parser() -> CaptureParser:
    if not settings.anthropic_api_key:
        # Without a key the SDK raises a bare TypeError (500); tell the app what is actually missing.
        raise HTTPException(
            status_code=503,
            detail="La captura con IA no está configurada en el servidor (falta ANTHROPIC_API_KEY).",
        )
    return _build_parser(settings.anthropic_api_key)


@lru_cache
def _build_parser(api_key: str) -> CaptureParser:
    # No SDK retries: the parser retries error statuses itself, and never a timeout (it may already be billed).
    client = anthropic.Anthropic(api_key=api_key, timeout=CLAUDE_TIMEOUT_SECONDS, max_retries=0)
    return CaptureParser(client, settings.claude_model)


def _catalog(db: Session) -> list[CatalogItem]:
    """Loads the catalog and gives the connection back to the pool before the slow AI call.

    Rows loaded earlier in the request (the membership) are detached too; their columns stay readable.
    """
    items = list(db.scalars(select(CatalogItem)))
    release_connection(db)
    return items


def _claim(db: Session, membership: HouseholdMember) -> uuid.UUID:
    """Each capture is a paid Claude call: counted per user and per household per day (429 past the limit).

    Claimed inside the endpoint, once the request is known to be valid: a dependency would run before FastAPI
    validates the body, so a 422 would use up the quota. A server without a key has already answered 503.
    """
    return claim_capture(db, membership.user_id, membership.household_id)


@contextmanager
def _running_capture(db: Session, membership: HouseholdMember, request: Request) -> Iterator[None]:
    """Caps the captures running at once in the whole service: overall, per user and per address.

    Each holds a worker thread while Claude works; the daily quota alone would let a few accounts take them all.
    """
    running_id = start_capture(db, membership.user_id, client_ip(request))
    try:
        yield
    finally:
        finish_capture(db, running_id)


def _failed(db: Session, claim_id: uuid.UUID, exc: CaptureError) -> HTTPException:
    """A call the AI service refused with an error was not billed, so it does not use up the quota."""
    if not exc.billed:
        try:
            release_capture(db, claim_id)
        except SQLAlchemyError:
            # The user still gets the real error; one capture counted too many is the lesser problem.
            logger.exception("Could not give back the capture quota")
    return HTTPException(status_code=502, detail=str(exc))


@router.post("/text", response_model=CaptureResult)
def capture_text(
    household_id: uuid.UUID,
    payload: TextCaptureRequest,
    request: Request,
    membership: HouseholdMember = Depends(current_membership),
    today: date = Depends(local_today),
    db: Session = Depends(get_db),
    parser: CaptureParser = Depends(get_parser),
):
    """Dictation or quick text: "compré un kilo de pechuga, jitomate y leche"."""
    with _running_capture(db, membership, request):
        # The catalog first: if the database fails here, nothing was claimed yet.
        catalog = _catalog(db)
        claim_id = _claim(db, membership)
        try:
            items = parser.parse_text(payload.text, catalog, payload.source, today)
        except CaptureError as exc:
            raise _failed(db, claim_id, exc) from exc
    return CaptureResult(items=items)


# A plain `def` on purpose: FastAPI runs it in a worker thread, so the blocking Claude call never stalls the event loop.
@router.post("/receipt", response_model=CaptureResult)
def capture_receipt(
    household_id: uuid.UUID,
    image: UploadFile,
    request: Request,
    membership: HouseholdMember = Depends(current_membership),
    today: date = Depends(local_today),
    db: Session = Depends(get_db),
    parser: CaptureParser = Depends(get_parser),
):
    """Photo of a supermarket receipt."""
    if image.content_type not in ALLOWED_IMAGE_TYPES:
        raise HTTPException(status_code=415, detail="Usa una foto JPG, PNG o WEBP.")
    data = image.file.read(MAX_IMAGE_BYTES + 1)
    if len(data) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="La foto es demasiado grande (máx. 8 MB).")
    with _running_capture(db, membership, request):
        catalog = _catalog(db)
        claim_id = _claim(db, membership)
        try:
            items = parser.parse_receipt(data, image.content_type, catalog, today)
        except CaptureError as exc:
            raise _failed(db, claim_id, exc) from exc
    return CaptureResult(items=items)
