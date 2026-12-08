import uuid

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.modules.catalog import service
from app.modules.catalog.models import StorageLocation

router = APIRouter(prefix="/catalog", tags=["catalog"])


class CatalogItemRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    category: str
    default_unit: str
    default_location: StorageLocation


@router.get("/search", response_model=list[CatalogItemRead])
def search_catalog(q: str, db: Session = Depends(get_db)):
    return service.search(db, q)
