"""Pure expiry rules: no DB access, so they are trivial to unit test."""

import enum
from datetime import date, timedelta

from app.modules.catalog.models import CatalogItem, StorageLocation

# Used when an item is not in the catalog yet. Conservative on purpose.
FALLBACK_SHELF_LIFE_DAYS = {
    StorageLocation.FRIDGE: 5,
    StorageLocation.FREEZER: 90,
    StorageLocation.PANTRY: 180,
}


class Urgency(str, enum.Enum):
    EXPIRED = "expired"
    TODAY = "today"
    SOON = "soon"
    OK = "ok"


def shelf_life_days_for(catalog_item: CatalogItem | None, location: StorageLocation) -> int:
    if catalog_item is not None:
        days = {
            StorageLocation.FRIDGE: catalog_item.shelf_life_fridge_days,
            StorageLocation.FREEZER: catalog_item.shelf_life_freezer_days,
            StorageLocation.PANTRY: catalog_item.shelf_life_pantry_days,
        }[location]
        if days is not None:
            return days
    return FALLBACK_SHELF_LIFE_DAYS[location]


def estimate_expiry(catalog_item: CatalogItem | None, location: StorageLocation, stored_on: date) -> date:
    return stored_on + timedelta(days=shelf_life_days_for(catalog_item, location))


def urgency(expires_on: date, today: date, soon_threshold_days: int) -> Urgency:
    remaining = (expires_on - today).days
    if remaining < 0:
        return Urgency.EXPIRED
    if remaining == 0:
        return Urgency.TODAY
    if remaining <= soon_threshold_days:
        return Urgency.SOON
    return Urgency.OK
