import uuid
from datetime import datetime
from decimal import Decimal

from sqlalchemy import DateTime, ForeignKey, Numeric, String, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, str_enum
from app.modules.catalog.models import StorageLocation


class BarcodeProduct(Base):
    """A product this household already saved from a scan, as they reviewed it (name, size, where they keep it).

    Kept per household: a code another family named wrongly never shows up here.
    """

    __tablename__ = "barcode_products"
    __table_args__ = (UniqueConstraint("household_id", "code"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    # The unique (household_id, code) constraint also serves lookups by household.
    household_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("households.id", ondelete="CASCADE"))
    code: Mapped[str] = mapped_column(String(14))
    display_name: Mapped[str] = mapped_column(String(120))
    catalog_item_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("catalog_items.id"))
    quantity: Mapped[Decimal] = mapped_column(Numeric(10, 3))
    unit: Mapped[str] = mapped_column(String(20))
    location: Mapped[StorageLocation] = mapped_column(str_enum(StorageLocation))
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
