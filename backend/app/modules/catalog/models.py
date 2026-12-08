import enum
import uuid

from decimal import Decimal

from sqlalchemy import JSON, Boolean, Integer, Numeric, String
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, str_enum


class StorageLocation(str, enum.Enum):
    FRIDGE = "fridge"
    FREEZER = "freezer"
    PANTRY = "pantry"


class CatalogItem(Base):
    """Canonical ingredient. Receipts, voice, recipes and the shopping list all map to these rows."""

    __tablename__ = "catalog_items"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(120), unique=True)
    # Regional names and receipt abbreviations, e.g. ["tomate rojo", "jit saladet"].
    synonyms: Mapped[list[str]] = mapped_column(JSON, default=list)
    category: Mapped[str] = mapped_column(String(60))
    default_unit: Mapped[str] = mapped_column(String(20))
    default_location: Mapped[StorageLocation] = mapped_column(str_enum(StorageLocation))
    # Shelf life per location in days; null means "not usually stored there".
    shelf_life_fridge_days: Mapped[int | None] = mapped_column(Integer)
    shelf_life_freezer_days: Mapped[int | None] = mapped_column(Integer)
    shelf_life_pantry_days: Mapped[int | None] = mapped_column(Integer)
    # Staples (salt, oil, garlic) are assumed available when matching recipes.
    is_staple: Mapped[bool] = mapped_column(Boolean, default=False)
    # Typical retail price in MXN per default_unit. Only an estimate, used for the "you rescued $X" stats.
    reference_price: Mapped[Decimal | None] = mapped_column(Numeric(10, 2))
