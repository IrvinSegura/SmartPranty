import uuid
from datetime import date
from functools import lru_cache

import anthropic
from fastapi import APIRouter, Depends, HTTPException, UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.database import get_db
from app.core.dates import local_today
from app.modules.capture.parser import CaptureError, CaptureParser
from app.modules.capture.schemas import CaptureResult, TextCaptureRequest
from app.modules.catalog.models import CatalogItem
from app.modules.auth.rate_limit import claim_capture
from app.modules.households.access import current_membership
from app.modules.households.models import HouseholdMember

router = APIRouter(
    prefix="/households/{household_id}/capture",
    tags=["capture"],
    dependencies=[Depends(current_membership)],
)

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


def claim_capture_quota(
    household_id: uuid.UUID,
    membership: HouseholdMember = Depends(current_membership),
    db: Session = Depends(get_db),
    _parser: CaptureParser = Depends(get_parser),  # a server without a key answers 503 without using the quota
) -> None:
    """Each capture is a paid Claude call: counted per user and per household per day (429 past the limit)."""
    claim_capture(db, membership.user_id, household_id)


@lru_cache
def _build_parser(api_key: str) -> CaptureParser:
    client = anthropic.Anthropic(api_key=api_key, timeout=CLAUDE_TIMEOUT_SECONDS, max_retries=1)
    return CaptureParser(client, settings.claude_model)


def _catalog(db: Session) -> list[CatalogItem]:
    """Loads the catalog and gives the connection back to the pool before the slow AI call.

    The items are detached with their columns loaded, so the parser can still read them; without this the
    request would sit "idle in transaction" on a pooled connection for as long as Claude takes.
    """
    items = list(db.scalars(select(CatalogItem)))
    db.expunge_all()
    db.rollback()
    return items


@router.post("/text", response_model=CaptureResult, dependencies=[Depends(claim_capture_quota)])
def capture_text(
    household_id: uuid.UUID,
    payload: TextCaptureRequest,
    today: date = Depends(local_today),
    db: Session = Depends(get_db),
    parser: CaptureParser = Depends(get_parser),
):
    """Dictation or quick text: "compré un kilo de pechuga, jitomate y leche"."""
    try:
        items = parser.parse_text(payload.text, _catalog(db), payload.source, today)
    except CaptureError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    return CaptureResult(items=items)


# A plain `def` on purpose: FastAPI runs it in a worker thread, so the blocking Claude call never stalls the event loop.
@router.post("/receipt", response_model=CaptureResult, dependencies=[Depends(claim_capture_quota)])
def capture_receipt(
    household_id: uuid.UUID,
    image: UploadFile,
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
    try:
        items = parser.parse_receipt(data, image.content_type, _catalog(db), today)
    except CaptureError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    return CaptureResult(items=items)
