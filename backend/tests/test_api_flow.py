"""End-to-end flow of the four MVP screens against an in-memory database and a fake Claude client."""

import uuid
from datetime import date, timedelta

import pytest
from sqlalchemy import event

from app.core.config import settings
from app.modules.capture.schemas import ExtractedItem, Extraction
from app.modules.shopping.models import ShoppingListItem, ShoppingOrigin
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


def test_typed_shopping_items_are_matched_to_the_catalog(client):
    household = create_household(client)
    milk = client.post(f"/households/{household}/shopping-list", json={"display_name": "Leche"}).json()
    assert milk["catalog_item_id"] is not None
    unknown = client.post(f"/households/{household}/shopping-list", json={"display_name": "servilletas"}).json()
    assert unknown["catalog_item_id"] is None
    almond = client.post(f"/households/{household}/shopping-list", json={"display_name": "leche de almendra"}).json()
    assert almond["catalog_item_id"] is None  # starts like milk, but is not milk

    # The cream a recipe needs is not added twice when someone already typed it.
    client.post(f"/households/{household}/shopping-list", json={"display_name": "crema"})
    recipe = next(r for r in client.get(f"/households/{household}/recipes/suggestions").json() if "crema" in r["missing"])
    added = client.post(f"/households/{household}/shopping-list/from-recipe/{recipe['recipe_id']}").json()
    assert "crema" not in [i["display_name"] for i in added]

    for item in (milk, unknown):
        client.patch(f"/shopping-list/{item['id']}", json={"checked": True})
    moved = {i["display_name"]: i for i in client.post(f"/households/{household}/shopping-list/checkout").json()}
    assert moved["Leche"]["location"] == "fridge"
    assert moved["Leche"]["catalog_item_id"] == milk["catalog_item_id"]
    assert moved["servilletas"]["location"] == "pantry"


def test_checkout_matches_items_saved_without_a_catalog_link(client, db):
    household = create_household(client)
    db.add(ShoppingListItem(
            household_id=uuid.UUID(household), display_name="huevos", unit="pieza", origin=ShoppingOrigin.MANUAL, checked=True
        ))
    db.commit()

    moved = client.post(f"/households/{household}/shopping-list/checkout").json()

    assert moved[0]["catalog_item_id"] is not None
    assert moved[0]["location"] == "fridge"


def test_recipe_detail_says_what_the_household_has(client):
    household = create_household(client)
    catalog = {c["name"]: c["id"] for q in ("pechuga", "espinaca") for c in client.get("/catalog/search", params={"q": q}).json()}
    client.post(
        f"/households/{household}/pantry",
        json=[
            {"display_name": "pechuga de pollo", "catalog_item_id": catalog["pechuga de pollo"], "quantity": 1, "unit": "kg", "location": "fridge"},
            {"display_name": "espinaca", "catalog_item_id": catalog["espinaca"], "quantity": 1, "unit": "manojo", "location": "fridge"},
        ],
    )
    suggestion = client.get(f"/households/{household}/recipes/suggestions").json()[0]

    recipe = client.get(f"/households/{household}/recipes/{suggestion['recipe_id']}").json()

    assert recipe["title"] == suggestion["title"] and recipe["steps"]
    status = {i["name"]: i["status"] for i in recipe["ingredients"]}
    assert status["pechuga de pollo"] == "rescue"  # two days left in the fridge
    assert status["crema"] == "missing"
    assert status["espinaca"] == "have"  # in the pantry, not about to expire
    assert status["ajo"] == "staple"
    assert {i["name"] for i in recipe["ingredients"] if i["status"] == "missing" and not i["optional"]} == set(
        suggestion["missing"]
    )
    quantities = {i["name"]: i["quantity"] for i in recipe["ingredients"]}
    assert quantities["pechuga de pollo"] == "0.4"  # not "0.400"
    assert quantities["crema"] == "200"  # not "2E+2"
    assert client.get(f"/households/{household}/recipes/{uuid.uuid4()}").status_code == 404
    assert client.get("/catalog/search", params={"q": "x" * 61}).status_code == 422


def test_moving_to_freezer_extends_expiry(client):
    household = create_household(client)
    chicken = client.get("/catalog/search", params={"q": "pechuga"}).json()[0]
    item = client.post(
        f"/households/{household}/pantry",
        json=[{"display_name": "pechuga de pollo", "catalog_item_id": chicken["id"], "quantity": 1, "unit": "kg", "location": "fridge"}],
    ).json()[0]

    moved = client.patch(f"/pantry/{item['id']}", json={"location": "freezer"}).json()

    assert moved["expires_on"] == str(date.today() + timedelta(days=270))


def test_items_carry_the_rules_the_app_needs_offline(client):
    """The app re-dates a move and labels an edited date offline with these, as the server will on sync."""
    household = create_household(client)
    chicken = client.get("/catalog/search", params={"q": "pechuga"}).json()[0]
    client.post(
        f"/households/{household}/pantry",
        json=[
            {"display_name": "pechuga de pollo", "catalog_item_id": chicken["id"], "quantity": 1, "unit": "kg", "location": "fridge"},
            {"display_name": "algo sin catálogo", "quantity": 1, "unit": "pieza", "location": "fridge"},
        ],
    )

    items = {i["display_name"]: i for i in client.get(f"/households/{household}/pantry").json()}

    # Where the catalog has no figure (raw chicken in the pantry), the server's fallback applies, as on a move.
    assert items["pechuga de pollo"]["shelf_life_days"] == {"fridge": 2, "freezer": 270, "pantry": 180}
    assert items["algo sin catálogo"]["shelf_life_days"] == {"fridge": 5, "freezer": 90, "pantry": 180}
    assert items["pechuga de pollo"]["soon_threshold_days"] == settings.soon_threshold_days


def _cheese(client) -> str:
    household = create_household(client)
    item = client.post(
        f"/households/{household}/pantry",
        json=[{"display_name": "queso", "quantity": 1, "unit": "pieza", "location": "fridge"}],
    ).json()[0]
    return f"/pantry/{item['id']}"


def test_editing_a_pantry_item(client):
    url = _cheese(client)

    # What the capture got wrong, and half of it used.
    edited = client.patch(url, json={"display_name": "  queso oaxaca ", "quantity": "0.25", "unit": "kg"}).json()

    assert (edited["display_name"], float(edited["quantity"]), edited["unit"]) == ("queso oaxaca", 0.25, "kg")
    assert edited["location"] == "fridge"  # untouched fields stay
    assert client.patch(url, json={"quantity": "0.98765"}).json()["quantity"] == "0.988"


def test_a_date_given_with_a_new_location_is_kept(client):
    url = _cheese(client)
    chosen = str(date.today() + timedelta(days=5))

    moved = client.patch(url, json={"location": "freezer", "expires_on": chosen}).json()

    assert (moved["location"], moved["expires_on"]) == ("freezer", chosen)


@pytest.mark.parametrize(
    "changes",
    [
        {"display_name": "   "},
        {"display_name": None},
        {"display_name": "queso\u202efresco"},  # a bidi override would disguise the name in other members' feeds
        {"unit": None},
        {"quantity": 0},
        {"quantity": "0.0004"},  # stored with 3 decimals: that is 0
        {"quantity": "99999999"},
        {"location": None},
        {"expires_on": None},
    ],
)
def test_invalid_edits_are_refused(client, changes):
    assert client.patch(_cheese(client), json=changes).status_code == 422


def test_an_item_already_used_cannot_be_edited(client):
    url = _cheese(client)
    client.post(f"{url}/consume", json={"kind": "used"})

    assert client.patch(url, json={"quantity": 1}).status_code == 409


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


def test_saving_a_line_with_an_unknown_catalog_id_saves_nothing(client):
    household = create_household(client)
    milk = client.get("/catalog/search", params={"q": "leche"}).json()[0]
    lines = [
        {"display_name": "leche", "catalog_item_id": milk["id"], "quantity": 1, "unit": "l", "location": "fridge"},
        {"display_name": "inventado", "catalog_item_id": str(uuid.uuid4()), "quantity": 1, "unit": "pieza", "location": "pantry"},
    ]

    response = client.post(f"/households/{household}/pantry", json=lines)

    assert response.status_code == 422
    assert response.json()["detail"] == "inventado: no está en el catálogo."
    assert client.get(f"/households/{household}/pantry").json() == []
    assert client.get(f"/households/{household}/activity").json()["events"] == []  # no "added milk" for nothing


def test_saving_many_lines_reads_the_catalog_once(client, session_factory):
    household = create_household(client)
    catalog = [c for q in ("leche", "pechuga", "espinaca", "huevo") for c in client.get("/catalog/search", params={"q": q}).json()]
    lines = [
        {"display_name": c["name"], "catalog_item_id": c["id"], "quantity": 1, "unit": c["default_unit"], "location": c["default_location"]}
        for c in catalog
    ]
    lines.append(dict(lines[0]))  # the same product twice on one receipt
    lines.append({"display_name": "algo sin catálogo", "quantity": 1, "unit": "pieza", "location": "fridge"})
    statements: list[str] = []
    engine = session_factory.kw["bind"]

    def record(conn, cursor, statement, *args):
        statements.append(statement)

    event.listen(engine, "before_cursor_execute", record)
    try:
        response = client.post(f"/households/{household}/pantry", json=lines)
    finally:
        event.remove(engine, "before_cursor_execute", record)

    assert response.status_code == 201, response.text
    saved = response.json()
    assert len(saved) == len(lines) > 2
    assert sum("FROM catalog_items" in s for s in statements) == 1
    assert saved[-2]["expires_on"] == saved[0]["expires_on"]  # the repeated line got the same catalog row
    assert saved[-1]["shelf_life_days"] == {"fridge": 5, "freezer": 90, "pantry": 180}  # the fallback
