from datetime import date

from app.modules.catalog.models import CatalogItem, StorageLocation
from app.modules.pantry.expiry import Urgency, estimate_expiry, urgency

TODAY = date(2026, 11, 21)


def chicken() -> CatalogItem:
    return CatalogItem(name="pechuga de pollo", shelf_life_fridge_days=2, shelf_life_freezer_days=270)


def test_uses_catalog_shelf_life_per_location():
    assert estimate_expiry(chicken(), StorageLocation.FRIDGE, TODAY) == date(2026, 11, 23)
    assert estimate_expiry(chicken(), StorageLocation.FREEZER, TODAY) == date(2027, 8, 18)


def test_falls_back_when_catalog_has_no_value_or_item_is_unknown():
    assert estimate_expiry(chicken(), StorageLocation.PANTRY, TODAY) == date(2027, 5, 20)
    assert estimate_expiry(None, StorageLocation.FRIDGE, TODAY) == date(2026, 11, 26)


def test_urgency_buckets():
    assert urgency(date(2026, 11, 20), TODAY, 3) == Urgency.EXPIRED
    assert urgency(TODAY, TODAY, 3) == Urgency.TODAY
    assert urgency(date(2026, 11, 24), TODAY, 3) == Urgency.SOON
    assert urgency(date(2026, 11, 25), TODAY, 3) == Urgency.OK
