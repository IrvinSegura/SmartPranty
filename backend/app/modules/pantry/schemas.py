import unicodedata
import uuid
from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from typing import Annotated

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints

from app.modules.catalog.models import StorageLocation
from app.modules.pantry.expiry import Urgency
from app.modules.pantry.models import CaptureSource, ConsumptionKind, ItemStatus, StockLevel


# Column sizes and Numeric(10, 3). The app checks the same limits before saving (pantry-item-sheet.tsx).
MAX_NAME_LENGTH = 120
MAX_UNIT_LENGTH = 20
MAX_QUANTITY = Decimal("9999999")
_QUANTITY_STEP = Decimal("0.001")


def _plain_text(value: str) -> str:
    """No control, invisible or bidi characters: names reach other members' activity feed and notifications."""
    if any(unicodedata.category(c) in ("Cc", "Cf") for c in value):
        raise ValueError("Usa solo letras, números y signos comunes.")
    return value


def _stored_quantity(value: Decimal) -> Decimal:
    """Rounded the way the column stores it, so 0.0001 is refused instead of being saved as 0."""
    if value > MAX_QUANTITY + 1:
        raise ValueError("La cantidad es demasiado grande.")
    rounded = value.quantize(_QUANTITY_STEP, rounding=ROUND_HALF_UP)
    if not 0 < rounded <= MAX_QUANTITY:
        raise ValueError("La cantidad debe ser mayor que cero y menor que 10 millones.")
    return rounded


ItemName = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_NAME_LENGTH), AfterValidator(_plain_text)
]
ItemUnit = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_UNIT_LENGTH), AfterValidator(_plain_text)
]
ItemQuantity = Annotated[Decimal, AfterValidator(_stored_quantity)]


class PantryItemCreate(BaseModel):
    """One reviewed line from the capture screen (or a manual entry)."""

    display_name: ItemName
    catalog_item_id: uuid.UUID | None = None
    quantity: ItemQuantity
    unit: ItemUnit
    location: StorageLocation
    # Omit to let the server estimate it from the catalog.
    expires_on: date | None = None
    level: StockLevel | None = None
    source: CaptureSource = CaptureSource.MANUAL
    # EAN/UPC of a scanned product; saving it teaches the household's barcode list.
    barcode: str | None = Field(default=None, pattern=r"^\d{8,14}$")


class PantryItemUpdate(BaseModel):
    """Fixes from the edit sheet: what the capture got wrong, what was partly used, where it is now."""

    # Spaces are trimmed before the length check, so "  " is not a name.
    display_name: ItemName | None = None
    quantity: ItemQuantity | None = None
    unit: ItemUnit | None = None
    level: StockLevel | None = None
    location: StorageLocation | None = None
    expires_on: date | None = None


class PantryItemRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    catalog_item_id: uuid.UUID | None
    display_name: str
    quantity: Decimal
    unit: str
    level: StockLevel | None
    location: StorageLocation
    expires_on: date
    status: ItemStatus
    source: CaptureSource
    urgency: Urgency
    days_left: int
    # The rules behind `urgency` and behind a moved item's new date, so the app applies them to changes it makes
    # offline exactly as the server will when they sync.
    soon_threshold_days: int
    shelf_life_days: dict[StorageLocation, int] = Field(
        description="Days it keeps in each location, counted from the day it is moved there"
    )


class ConsumeRequest(BaseModel):
    kind: ConsumptionKind


class PantryStatsRead(BaseModel):
    """One month of what was used in time and what was thrown away. Values are estimates in MXN."""

    month: str = Field(description="YYYY-MM")
    used_count: int
    # Used with at most `soon_threshold_days` left (or already past the date): food that was about to be lost.
    rescued_count: int
    rescued_value: Decimal
    discarded_count: int
    discarded_value: Decimal
    # Rescued or discarded items without a reference price (not in the catalog, or a unit that cannot be converted).
    unpriced_count: int


class DigestRead(BaseModel):
    """Payload for the single daily notification."""

    title: str
    body: str
    item_ids: list[uuid.UUID]


class UpcomingDigestRead(DigestRead):
    """The digest as it would read on a given day, so the phone can schedule a week of local notifications."""

    day: date
