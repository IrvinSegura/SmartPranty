"""Regressions found in the full-app review: concurrency guards, input limits, throttles and planner fallbacks."""

import uuid
from datetime import timedelta
from types import SimpleNamespace

import pytest
from sqlalchemy import func, select

from app.core.config import settings
from app.modules.activity.models import ActivityEvent
from app.modules.auth.rate_limit import client_ip
from app.modules.capture.schemas import Extraction, ExtractedItem
from app.modules.pantry.models import ConsumptionEvent, PantryItem
from app.modules.planner.engine import generate
from tests.helpers import create_household, sign_up_headers
from tests.test_planner import CHICKEN, CREAM, MONDAY, SALT, SPINACH, ing, recipe, titles


def _household(client):
    headers = sign_up_headers(client)
    return headers, create_household(client, headers)


def _add(client, headers, household, **line):
    body = {"display_name": "leche", "quantity": 1, "unit": "l", "location": "fridge", **line}
    response = client.post(f"/households/{household}/pantry", json=[body], headers=headers)
    assert response.status_code == 201, response.text
    return response.json()[0]


def test_checkout_twice_moves_each_item_once(client, db):
    headers, household = _household(client)
    item = client.post(
        f"/households/{household}/shopping-list", json={"display_name": "leche", "unit": "l"}, headers=headers
    ).json()
    client.patch(f"/shopping-list/{item['id']}", json={"checked": True}, headers=headers)

    first = client.post(f"/households/{household}/shopping-list/checkout", headers=headers).json()
    replay = client.post(f"/households/{household}/shopping-list/checkout", headers=headers).json()

    assert [i["display_name"] for i in first] == ["leche"]
    assert replay == []
    count = db.scalar(select(func.count()).select_from(PantryItem).where(PantryItem.household_id == uuid.UUID(household)))
    assert count == 1


def test_consuming_twice_records_one_event_and_one_history_entry(client, db):
    headers, household = _household(client)
    item = _add(client, headers, household)

    assert client.post(f"/pantry/{item['id']}/consume", json={"kind": "used"}, headers=headers).status_code == 200
    assert client.post(f"/pantry/{item['id']}/consume", json={"kind": "discarded"}, headers=headers).status_code == 409

    events = db.scalar(select(func.count()).select_from(ConsumptionEvent).where(ConsumptionEvent.pantry_item_id == uuid.UUID(item["id"])))
    history = db.scalar(
        select(func.count())
        .select_from(ActivityEvent)
        .where(ActivityEvent.household_id == uuid.UUID(household), ActivityEvent.subject == "leche")
    )
    assert events == 1
    assert history == 2  # added + used, not a second "discarded"


@pytest.mark.parametrize("field", ["quantity", "location", "expires_on"])
def test_patch_with_explicit_null_is_a_client_error(client, field):
    headers, household = _household(client)
    item = _add(client, headers, household)
    response = client.patch(f"/pantry/{item['id']}", json={field: None}, headers=headers)
    assert response.status_code == 422


def test_unknown_catalog_item_and_oversized_values_are_rejected(client):
    headers, household = _household(client)
    unknown = str(uuid.uuid4())
    pantry = f"/households/{household}/pantry"
    line = {"display_name": "x", "quantity": 1, "unit": "l", "location": "fridge"}

    assert client.post(pantry, json=[{**line, "catalog_item_id": unknown}], headers=headers).status_code == 422
    assert client.post(pantry, json=[{**line, "unit": "u" * 21}], headers=headers).status_code == 422
    assert client.post(pantry, json=[{**line, "quantity": 10**8}], headers=headers).status_code == 422
    assert client.post(pantry, json=[line] * 201, headers=headers).status_code == 422
    shopping = client.post(
        f"/households/{household}/shopping-list",
        json={"display_name": "x", "catalog_item_id": unknown},
        headers=headers,
    )
    assert shopping.status_code == 422


def test_invitation_codes_are_throttled(client, monkeypatch):
    monkeypatch.setattr(settings, "invitation_max_attempts_per_user", 3)
    headers = sign_up_headers(client)
    statuses = [
        client.post("/invitations/accept", json={"code": "AAAA-AAAA"}, headers=headers).status_code for _ in range(4)
    ]
    assert statuses[-1] == 429
    assert 429 not in statuses[:3]


def test_ai_captures_have_a_daily_quota(client, fake_messages, monkeypatch):
    monkeypatch.setattr(settings, "capture_max_per_user_per_day", 2)
    fake_messages.next_output = Extraction(items=[ExtractedItem(name="leche", quantity=0, unit="l", location="fridge")])
    headers, household = _household(client)
    url = f"/households/{household}/capture/text"

    first = client.post(url, json={"text": "leche"}, headers=headers)
    assert first.status_code == 200
    assert first.json()["items"][0]["quantity"] == 1  # a "0 l" line becomes 1 so saving does not fail
    assert client.post(url, json={"text": "leche"}, headers=headers).status_code == 200
    assert client.post(url, json={"text": "leche"}, headers=headers).status_code == 429


@pytest.mark.parametrize(
    ("host", "expected"),
    [
        ("203.0.113.7", "203.0.113.7"),
        ("2001:db8:1:2:aaaa::1", "2001:db8:1:2::/64"),
        ("2001:db8:1:2:ffff::9", "2001:db8:1:2::/64"),
        ("::ffff:203.0.113.7", "203.0.113.7"),
        ("testclient", "testclient"),
    ],
)
def test_client_ip_groups_ipv6_by_64(host, expected):
    assert client_ip(SimpleNamespace(client=SimpleNamespace(host=host))) == expected


def test_a_day_repeats_a_recipe_when_no_new_one_fits():
    # Fits: needs only chicken. The other recipe always misses 4 ingredients, so it never fits.
    simple = recipe("Pollo asado", 30, ing(CHICKEN, "pollo"))
    hopeless = recipe(
        "Imposible", 30, *(ing(uuid.uuid4(), f"raro {n}") for n in range(4)), ing(SPINACH, "espinaca"), ing(CREAM, "crema")
    )
    plan = generate([simple, hopeless], [], {SALT}, MONDAY, 4)
    # Day 1 cooks it, days 2-3 are too close to repeat, day 4 repeats it instead of staying empty.
    assert titles(plan) == ["Pollo asado", None, None, "Pollo asado"]
    assert plan[3].day == MONDAY + timedelta(days=3)
