"""Monthly "you rescued $X" stats from used and discarded items."""

from datetime import date, timedelta

from tests import helpers


def setup_household(client) -> tuple[str, dict[str, str]]:
    client.headers.update(helpers.sign_up_headers(client))
    household = helpers.create_household(client, dict(client.headers))
    catalog = {
        c["name"]: c["id"]
        for q in ("pechuga", "leche", "jitomate", "queso fresco")
        for c in client.get("/catalog/search", params={"q": q}).json()
    }
    return household, catalog


def add(client, household, name, catalog_id, quantity, unit, days_left, level=None) -> str:
    line = {
        "display_name": name,
        "catalog_item_id": catalog_id,
        "quantity": quantity,
        "unit": unit,
        "location": "fridge",
        "expires_on": str(date.today() + timedelta(days=days_left)),
        "level": level,
    }
    response = client.post(f"/households/{household}/pantry", json=[line])
    assert response.status_code == 201, response.text
    return response.json()[0]["id"]


def consume(client, item_id, kind):
    response = client.post(f"/pantry/{item_id}/consume", json={"kind": kind})
    assert response.status_code == 200, response.text


def test_month_stats_count_rescued_and_wasted_food(client):
    household, catalog = setup_household(client)
    # Used one day before its date: rescued, 1 kg x $140.
    consume(client, add(client, household, "pechuga de pollo", catalog["pechuga de pollo"], 1, "kg", 1), "used")
    # Used with plenty of time left: used, not rescued.
    consume(client, add(client, household, "leche", catalog["leche"], 2, "l", 10), "used")
    # Half a kilo of cheese at "half" level, used today: rescued, 1 kg x $160 x 0.5.
    consume(client, add(client, household, "queso fresco", catalog["queso fresco"], 1, "kg", 0, "half"), "used")
    # 500 g of tomato thrown away: $30/kg x 0.5.
    consume(client, add(client, household, "jitomate", catalog["jitomate"], 500, "g", -1), "discarded")
    # Not in the catalog, so it cannot be priced.
    consume(client, add(client, household, "yogur natural", None, 1, "pieza", 2), "discarded")
    # Still in the pantry: not counted.
    add(client, household, "leche", catalog["leche"], 1, "l", 1)

    stats = client.get(f"/households/{household}/pantry/stats").json()

    assert stats == {
        "month": date.today().strftime("%Y-%m"),
        "used_count": 3,
        "rescued_count": 2,
        "rescued_value": "220.00",
        "discarded_count": 2,
        "discarded_value": "15.00",
        "unpriced_count": 1,
    }


def test_stats_for_another_month_and_validation(client):
    household, catalog = setup_household(client)
    consume(client, add(client, household, "pechuga de pollo", catalog["pechuga de pollo"], 1, "kg", 1), "used")

    last_month = (date.today().replace(day=1) - timedelta(days=1)).strftime("%Y-%m")
    stats = client.get(f"/households/{household}/pantry/stats", params={"month": last_month}).json()
    assert (stats["month"], stats["used_count"], stats["rescued_value"]) == (last_month, 0, "0.00")

    assert client.get(f"/households/{household}/pantry/stats", params={"month": "2026-13"}).status_code == 422


def test_stats_use_the_callers_day(client):
    """An item used late on the 31st (phone's time) counts for that month even if the server is already on the 1st."""
    household, catalog = setup_household(client)
    item = add(client, household, "pechuga de pollo", catalog["pechuga de pollo"], 1, "kg", 1)
    yesterday = date.today() - timedelta(days=1)

    response = client.post(f"/pantry/{item}/consume", json={"kind": "used"}, headers={"X-Local-Date": yesterday.isoformat()})
    assert response.status_code == 200

    stats = client.get(
        f"/households/{household}/pantry/stats", params={"month": yesterday.strftime("%Y-%m")}
    ).json()
    assert stats["rescued_count"] == 1


def test_stats_are_only_for_members(client):
    household, _ = setup_household(client)
    client.headers.update(helpers.sign_up_headers(client))
    assert client.get(f"/households/{household}/pantry/stats").status_code == 404
