import uuid
from datetime import date
from decimal import Decimal

from pydantic import BaseModel, ConfigDict, Field

from app.modules.catalog.models import StorageLocation
from app.modules.pantry.expiry import Urgency
from app.modules.pantry.models import CaptureSource, ConsumptionKind, ItemStatus, StockLevel


class PantryItemCreate(BaseModel):
    """One reviewed line from the capture screen (or a manual entry)."""

    display_name: str = Field(min_length=1, max_length=120)
    catalog_item_id: uuid.UUID | None = None
    # Numeric(10, 3) in the database.
    quantity: Decimal = Field(gt=0, le=Decimal("9999999"))
    unit: str = Field(min_length=1, max_length=20)
    location: StorageLocation
    # Omit to let the server estimate it from the catalog.
    expires_on: date | None = None
    level: StockLevel | None = None
    source: CaptureSource = CaptureSource.MANUAL
    # EAN/UPC of a scanned product; saving it teaches the household's barcode list.
    barcode: str | None = Field(default=None, pattern=r"^\d{8,14}$")


class PantryItemUpdate(BaseModel):
    quantity: Decimal | None = Field(default=None, gt=0, le=Decimal("9999999"))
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
