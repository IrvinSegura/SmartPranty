import json
from datetime import date, timedelta
from pathlib import Path

import pytest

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


# Shared with the app (mobile/src/lib/format.test.ts), which labels dates changed offline with the same rule.
URGENCY_CASES = json.loads((Path(__file__).parent / "urgency-cases.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("case", URGENCY_CASES, ids=lambda c: f"{c['days_left']}d-threshold{c['soon_threshold_days']}")
def test_urgency_matches_the_cases_shared_with_the_app(case):
    expires_on = TODAY + timedelta(days=case["days_left"])
    assert urgency(expires_on, TODAY, case["soon_threshold_days"]) == Urgency(case["urgency"])
