import uuid
from datetime import date
from typing import Literal

from pydantic import BaseModel, Field

from app.modules.catalog.models import StorageLocation
from app.modules.pantry.models import CaptureSource

# --- What Claude returns (structured output schema) ---


class ExtractedItem(BaseModel):
    name: str = Field(description="Canonical catalog name when it matches, otherwise a short clean Spanish name")
    quantity: float
    unit: Literal["kg", "g", "l", "ml", "pieza", "paquete", "lata", "manojo", "frasco", "bolsa"]
    location: Literal["fridge", "freezer", "pantry"]


class Extraction(BaseModel):
    items: list[ExtractedItem]


# --- What the API returns to the review screen ---


class TextCaptureRequest(BaseModel):
    text: str = Field(min_length=1, max_length=4000)
    source: Literal[CaptureSource.VOICE, CaptureSource.MANUAL] = CaptureSource.VOICE


class DraftItem(BaseModel):
    """An editable line on the review screen. Nothing is saved until the user confirms."""

    display_name: str
    catalog_item_id: uuid.UUID | None
    matched: bool
    quantity: float
    unit: str
    location: StorageLocation
    expires_on: date
    source: CaptureSource
    # Set for scanned products; sent back on save so the household learns the code.
    barcode: str | None = None


class CaptureResult(BaseModel):
    items: list[DraftItem]
