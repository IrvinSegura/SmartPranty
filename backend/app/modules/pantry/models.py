import enum
import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import Date, DateTime, ForeignKey, Numeric, String, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base, str_enum
from app.modules.catalog.models import CatalogItem, StorageLocation


class ItemStatus(str, enum.Enum):
    ACTIVE = "active"
    USED = "used"
    DISCARDED = "discarded"


class StockLevel(str, enum.Enum):
    """Coarse level for things nobody weighs (cheese, rice). Countables use quantity instead."""

    FULL = "full"
    HALF = "half"
    LOW = "low"


class CaptureSource(str, enum.Enum):
    MANUAL = "manual"
    VOICE = "voice"
    RECEIPT = "receipt"
    BARCODE = "barcode"
    SHOPPING_LIST = "shopping_list"


class PantryItem(Base):
    __tablename__ = "pantry_items"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    household_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("households.id", ondelete="CASCADE"), index=True)
    catalog_item_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("catalog_items.id"))
    display_name: Mapped[str] = mapped_column(String(120))
    quantity: Mapped[Decimal] = mapped_column(Numeric(10, 3))
    unit: Mapped[str] = mapped_column(String(20))
    level: Mapped[StockLevel | None] = mapped_column(str_enum(StockLevel))
    location: Mapped[StorageLocation] = mapped_column(str_enum(StorageLocation))
    expires_on: Mapped[date] = mapped_column(Date, index=True)
    status: Mapped[ItemStatus] = mapped_column(str_enum(ItemStatus), default=ItemStatus.ACTIVE, index=True)
    source: Mapped[CaptureSource] = mapped_column(str_enum(CaptureSource), default=CaptureSource.MANUAL)
    added_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    # Its shelf life per location goes to the app with each item (see service.to_read).
    catalog_item: Mapped[CatalogItem | None] = relationship()


class ConsumptionKind(str, enum.Enum):
    USED = "used"
    DISCARDED = "discarded"


class ConsumptionEvent(Base):
    """History of used/discarded items; feeds the "you rescued $X this month" stats and shelf-life tuning."""

    __tablename__ = "consumption_events"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    pantry_item_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("pantry_items.id", ondelete="CASCADE"), index=True)
    kind: Mapped[ConsumptionKind] = mapped_column(str_enum(ConsumptionKind))
    # The user's calendar day (X-Local-Date), so monthly stats follow their time zone.
    consumed_on: Mapped[date] = mapped_column(Date, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
