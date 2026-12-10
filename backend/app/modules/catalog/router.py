import uuid

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.modules.auth.dependencies import get_current_user
from app.modules.catalog import service
from app.modules.catalog.models import StorageLocation

router = APIRouter(prefix="/catalog", tags=["catalog"], dependencies=[Depends(get_current_user)])


class CatalogItemRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    category: str
    default_unit: str
    default_location: StorageLocation


@router.get("/search", response_model=list[CatalogItemRead])
def search_catalog(q: str = Query(max_length=60), db: Session = Depends(get_db)):
    return service.search(db, q)
