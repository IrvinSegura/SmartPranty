import uuid
from datetime import date
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.database import release_connection
from app.modules.barcodes.models import BarcodeProduct
from app.modules.barcodes.open_food_facts import ProductInfo, ProductSource
from app.modules.capture.schemas import DraftItem
from app.modules.catalog.models import CatalogItem, StorageLocation
from app.modules.catalog.service import find_match, match_product_name
from app.modules.catalog.units import convert_quantity
from app.modules.pantry.expiry import estimate_expiry
from app.modules.pantry.models import CaptureSource
from app.modules.pantry.schemas import PantryItemCreate


def _draft(
    code: str,
    display_name: str,
    catalog_item: CatalogItem | None,
    quantity: Decimal,
    unit: str,
    location: StorageLocation,
    today: date,
) -> DraftItem:
    return DraftItem(
        display_name=display_name,
        catalog_item_id=catalog_item.id if catalog_item else None,
        matched=catalog_item is not None,
        quantity=float(quantity),
        unit=unit,
        location=location,
        expires_on=estimate_expiry(catalog_item, location, today),
        source=CaptureSource.BARCODE,
        barcode=code,
    )


def package_size(info: ProductInfo, catalog_item: CatalogItem | None) -> tuple[Decimal, str]:
    """The package in the catalog's unit when possible (1000 g of rice -> 1 kg), otherwise one piece."""
    if catalog_item is not None:
        if info.quantity is not None and info.unit is not None:
            converted = convert_quantity(info.quantity, info.unit, catalog_item.default_unit)
            if converted is not None:
                return converted, catalog_item.default_unit
        return Decimal(1), catalog_item.default_unit
    if info.quantity is not None and info.unit is not None:
        if info.unit in ("g", "ml") and info.quantity >= 1000:
            return info.quantity / 1000, "kg" if info.unit == "g" else "l"
        return info.quantity, info.unit
    return Decimal(1), "pieza"


def draft_from_product(info: ProductInfo, catalog: list[CatalogItem], code: str, today: date) -> DraftItem:
    """Packaged products keep their own name unless they are a catalog ingredient (milk, rice, eggs)."""
    match = match_product_name(info.name, catalog)
    quantity, unit = package_size(info, match)
    location = match.default_location if match else StorageLocation.PANTRY
    return _draft(code, match.name if match else info.name, match, quantity, unit, location, today)


def draft_from_name(name: str, catalog: list[CatalogItem], code: str, today: date) -> DraftItem:
    """For a code nobody knows: the user typed what it is."""
    match = find_match(name, catalog) or match_product_name(name, catalog)
    unit = match.default_unit if match else "pieza"
    location = match.default_location if match else StorageLocation.PANTRY
    return _draft(code, match.name if match else name, match, Decimal(1), unit, location, today)


def lookup(
    db: Session,
    household_id: uuid.UUID,
    code: str,
    catalog: list[CatalogItem],
    source: ProductSource,
    today: date,
) -> DraftItem | None:
    """What the household saved for this code before wins; then the public product database."""
    known = db.scalar(
        select(BarcodeProduct).where(BarcodeProduct.household_id == household_id, BarcodeProduct.code == code)
    )
    if known is not None:
        catalog_item = next((c for c in catalog if c.id == known.catalog_item_id), None)
        return _draft(code, known.display_name, catalog_item, known.quantity, known.unit, known.location, today)
    # Open Food Facts can take seconds: the catalog stays readable, the pooled connection does not wait.
    release_connection(db)
    info = source.find(code)
    return draft_from_product(info, catalog, code, today) if info else None


def remember(db: Session, household_id: uuid.UUID, code: str, line: PantryItemCreate) -> None:
    """Save the reviewed line for this code, so the next scan comes back exactly as the user left it."""
    try:
        with db.begin_nested():
            row = db.scalar(
                select(BarcodeProduct).where(BarcodeProduct.household_id == household_id, BarcodeProduct.code == code)
            ) or BarcodeProduct(household_id=household_id, code=code)
            row.display_name = line.display_name
            row.catalog_item_id = line.catalog_item_id
            row.quantity = line.quantity
            row.unit = line.unit
            row.location = line.location
            db.add(row)
    except IntegrityError:
        # Another device saved the same code at the same moment; its version is just as good.
        pass
