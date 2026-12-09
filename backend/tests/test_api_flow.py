"""End-to-end flow of the four MVP screens against an in-memory database and a fake Claude client."""

from datetime import date, timedelta

from app.modules.capture.schemas import ExtractedItem, Extraction
from tests import helpers


def create_household(client) -> str:
    """Signs in a fresh user on this client and gives them a household."""
    client.headers.update(helpers.sign_up_headers(client))
    return helpers.create_household(client, dict(client.headers))


def test_voice_capture_returns_reviewable_drafts(client, fake_messages):
    household = create_household(client)
    fake_messages.next_output = Extraction(
        items=[
            ExtractedItem(name="pechuga de pollo", quantity=1, unit="kg", location="fridge"),
            ExtractedItem(name="Jitomate", quantity=0.5, unit="kg", location="fridge"),
            ExtractedItem(name="yogur natural", quantity=1, unit="pieza", location="fridge"),
        ]
    )

    response = client.post(
        f"/households/{household}/capture/text",
        json={"text": "compré un kilo de pechuga, medio de jitomate y un yogur"},
    )

    assert response.status_code == 200
    items = response.json()["items"]
    assert [i["display_name"] for i in items] == ["pechuga de pollo", "jitomate", "yogur natural"]
    assert [i["matched"] for i in items] == [True, True, False]
    assert items[0]["expires_on"] == str(date.today() + timedelta(days=2))
    # The catalog is sent to Claude so it can return canonical names.
    assert "pechuga de pollo" in fake_messages.calls[0]["system"]


def test_full_cycle_pantry_recipes_shopping(client):
    household = create_household(client)
    catalog = {c["name"]: c["id"] for q in ("pechuga", "espinaca") for c in client.get("/catalog/search", params={"q": q}).json()}

    # 1. Save reviewed items; the pantry is ordered by expiry.
    saved = client.post(
        f"/households/{household}/pantry",
        json=[
            {"display_name": "espinaca", "catalog_item_id": catalog["espinaca"], "quantity": 1, "unit": "manojo", "location": "fridge"},
            {"display_name": "pechuga de pollo", "catalog_item_id": catalog["pechuga de pollo"], "quantity": 1, "unit": "kg", "location": "fridge"},
        ],
    )
    assert saved.status_code == 201
    pantry = client.get(f"/households/{household}/pantry").json()
    assert [i["display_name"] for i in pantry] == ["pechuga de pollo", "espinaca"]
    assert pantry[0]["urgency"] == "soon"

    digest = client.get(f"/households/{household}/pantry/digest").json()
    assert "pechuga de pollo" in digest["body"]

    # 2. Recipes that rescue chicken and spinach come first.
    suggestions = client.get(f"/households/{household}/recipes/suggestions").json()
    top = suggestions[0]
    assert top["title"] == "Pollo con espinacas a la crema"
    assert top["missing"] == ["crema"]

    # 3. Send the missing cream to the shopping list, buy it, and move it to the pantry.
    added = client.post(f"/households/{household}/shopping-list/from-recipe/{top['recipe_id']}").json()
    assert [i["display_name"] for i in added] == ["crema"]
    again = client.post(f"/households/{household}/shopping-list/from-recipe/{top['recipe_id']}").json()
    assert again == []  # no duplicates

    client.patch(f"/shopping-list/{added[0]['id']}", json={"checked": True})
    moved = client.post(f"/households/{household}/shopping-list/checkout").json()
    assert [i["display_name"] for i in moved] == ["crema"]
    assert client.get(f"/households/{household}/shopping-list").json() == []

    # 4. Mark the chicken as used.
    chicken_id = pantry[0]["id"]
    used = client.post(f"/pantry/{chicken_id}/consume", json={"kind": "used"})
    assert used.json()["status"] == "used"
    assert client.post(f"/pantry/{chicken_id}/consume", json={"kind": "used"}).status_code == 409


def test_moving_to_freezer_extends_expiry(client):
    household = create_household(client)
    chicken = client.get("/catalog/search", params={"q": "pechuga"}).json()[0]
    item = client.post(
        f"/households/{household}/pantry",
        json=[{"display_name": "pechuga de pollo", "catalog_item_id": chicken["id"], "quantity": 1, "unit": "kg", "location": "fridge"}],
    ).json()[0]

    moved = client.patch(f"/pantry/{item['id']}", json={"location": "freezer"}).json()

    assert moved["expires_on"] == str(date.today() + timedelta(days=270))


def test_upcoming_digests_cover_the_days_something_is_about_to_expire(client):
    household = create_household(client)
    today = date.today()
    client.post(
        f"/households/{household}/pantry",
        json=[
            {"display_name": "leche", "quantity": 1, "unit": "l", "location": "fridge", "expires_on": str(today + timedelta(days=5))},
            {"display_name": "arroz", "quantity": 1, "unit": "kg", "location": "pantry", "expires_on": str(today + timedelta(days=300))},
        ],
    )

    digests = client.get(f"/households/{household}/pantry/digests", params={"days": 7}).json()

    # Milk turns "soon" 3 days before it expires and is last mentioned on its expiry day; nothing after that.
    assert [d["day"] for d in digests] == [str(today + timedelta(days=n)) for n in (2, 3, 4, 5)]
    assert all("leche" in d["body"] and "arroz" not in d["body"] for d in digests)
    assert client.get(f"/households/{household}/pantry/digests", params={"days": 15}).status_code == 422
