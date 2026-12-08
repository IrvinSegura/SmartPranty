import uuid
from datetime import date
from functools import lru_cache

from fastapi import APIRouter, Depends, HTTPException, Path, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.database import get_db
from app.core.dates import local_today
from app.modules.barcodes import service
from app.modules.barcodes.open_food_facts import NoProductSource, OpenFoodFacts, ProductLookupError, ProductSource
from app.modules.capture.schemas import DraftItem
from app.modules.catalog.models import CatalogItem
from app.modules.households.access import current_membership

router = APIRouter(
    prefix="/households/{household_id}/barcodes",
    tags=["barcodes"],
    dependencies=[Depends(current_membership)],
)

UNKNOWN_CODE = "No reconocimos este código. Escribe qué producto es y lo recordaremos."


@lru_cache
def _open_food_facts(base_url: str, user_agent: str) -> OpenFoodFacts:
    return OpenFoodFacts(base_url, user_agent)


def get_product_source() -> ProductSource:
    if not settings.open_food_facts_url:
        return NoProductSource()
    return _open_food_facts(settings.open_food_facts_url, settings.open_food_facts_user_agent)


@router.get("/{code}", response_model=DraftItem)
def lookup_barcode(
    household_id: uuid.UUID,
    code: str = Path(pattern=r"^\d{8,14}$", description="EAN-8, EAN-13, UPC-A or UPC-E"),
    name: str | None = Query(
        None, min_length=1, max_length=120, description="What the user says the product is, for unknown codes"
    ),
    today: date = Depends(local_today),
    db: Session = Depends(get_db),
    source: ProductSource = Depends(get_product_source),
):
    """A reviewable draft for a scanned code. 404 means nobody knows it yet: ask the user and call again with `name`."""
    catalog = list(db.scalars(select(CatalogItem)))
    if name is not None and name.strip():
        return service.draft_from_name(name.strip(), catalog, code, today)
    try:
        draft = service.lookup(db, household_id, code, catalog, source, today)
    except ProductLookupError:
        # Same answer as an unknown code: the user can still name it and keep going.
        draft = None
    if draft is None:
        raise HTTPException(status_code=404, detail=UNKNOWN_CODE)
    return draft
