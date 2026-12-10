"""Weekly menu: the pure planner, and the shared plan through the API."""

import uuid
from datetime import date, timedelta
from decimal import Decimal

from app.core.dates import LOCAL_DATE_HEADER
from app.modules.planner.engine import (
    PlanIngredient,
    PlanRecipe,
    PlannedDay,
    StockEntry,
    alternative,
    generate,
    shopping_needs,
    simulate,
)
from tests.helpers import create_household, sign_up_headers

MONDAY = date(2026, 11, 23)
CHICKEN, SPINACH, CREAM, EGG, TOMATO, ONION, SALT = (uuid.uuid4() for _ in range(7))


def ing(catalog_id, name, qty="1", unit="pieza", optional=False):
    return PlanIngredient(catalog_id, name, Decimal(qty), unit, optional)


def recipe(title, prep, *ingredients):
    return PlanRecipe(uuid.uuid4(), title, prep, tuple(ingredients))


CHICKEN_SPINACH = recipe("Pollo con espinacas", 20, ing(CHICKEN, "pollo"), ing(SPINACH, "espinaca"), ing(CREAM, "crema"))
CHICKEN_TINGA = recipe("Tinga", 35, ing(CHICKEN, "pollo"), ing(TOMATO, "jitomate"), ing(ONION, "cebolla"))
EGGS = recipe("Huevos a la mexicana", 10, ing(EGG, "huevo", "4"), ing(TOMATO, "jitomate", "0.2", "kg"), ing(SALT, "sal"))
ALL = [CHICKEN_SPINACH, CHICKEN_TINGA, EGGS]


def titles(plan: list[PlannedDay]) -> list[str | None]:
    return [p.recipe.title if p.recipe else None for p in plan]


def test_one_chicken_feeds_one_day_only():
    stock = [StockEntry(CHICKEN, MONDAY + timedelta(days=1)), StockEntry(SPINACH, MONDAY + timedelta(days=1))]
    plan = generate(ALL, stock, {SALT}, MONDAY, 3)

    assert titles(plan)[0] == "Pollo con espinacas"  # rescues chicken and spinach before they expire
    assert plan[0].rescues == ["pollo", "espinaca"]
    tinga_day = next(p for p in plan if p.recipe is CHICKEN_TINGA)
    # The chicken was used on Monday, so the tinga has to buy its own.
    assert "pollo" in [m.name for m in tinga_day.missing]


def test_food_is_planned_before_it_expires():
    stock = [StockEntry(EGG, MONDAY + timedelta(days=1)), StockEntry(TOMATO, MONDAY + timedelta(days=1))]
    plan = generate(ALL, stock, {SALT}, MONDAY, 3)
    eggs_day = next(p for p in plan if p.recipe is EGGS)
    assert eggs_day.day <= MONDAY + timedelta(days=1)
    assert eggs_day.rescues == ["huevo", "jitomate"]


def test_no_repeats_until_every_recipe_is_used_and_never_too_close():
    plan = generate(ALL, [], {SALT}, MONDAY, 7)
    first_three = titles(plan)[:3]
    assert sorted(first_three) == sorted(r.title for r in ALL)
    for i, planned in enumerate(plan):
        if planned.recipe is None:
            continue
        repeats = [p for p in plan[max(0, i - 2) : i] if p.recipe is planned.recipe]
        assert not repeats, f"{planned.recipe.title} repeated within 3 days"


def test_max_prep_minutes_and_empty_days():
    plan = generate(ALL, [], {SALT}, MONDAY, 2, max_prep_minutes=15)
    assert titles(plan) == ["Huevos a la mexicana", None]  # one quick recipe, and it cannot repeat the next day


def test_shopping_needs_add_up_by_unit():
    two_egg_days = [
        PlannedDay(MONDAY, EGGS, missing=[ing(EGG, "huevo", "4"), ing(TOMATO, "jitomate", "0.2", "kg")]),
        PlannedDay(MONDAY + timedelta(days=3), EGGS, missing=[ing(EGG, "huevo", "4")]),
    ]
    needs = {(n.name, n.unit): n.quantity for n in shopping_needs(two_egg_days)}
    assert needs == {("huevo", "pieza"): Decimal("8"), ("jitomate", "kg"): Decimal("0.2")}


def test_alternative_skips_the_current_and_planned_recipes():
    assignments = [(MONDAY, CHICKEN_SPINACH), (MONDAY + timedelta(days=1), EGGS)]
    assert alternative(ALL, [], {SALT}, assignments, MONDAY) is CHICKEN_TINGA
    assert alternative([CHICKEN_SPINACH, EGGS], [], {SALT}, assignments, MONDAY) is None


# ── API ──────────────────────────────────────────────────────────────


def _setup(client):
    ana = sign_up_headers(client, name="Ana")
    household = create_household(client, ana)
    chicken = client.get("/catalog/search", params={"q": "pechuga"}, headers=ana).json()[0]
    spinach = client.get("/catalog/search", params={"q": "espinaca"}, headers=ana).json()[0]
    today = date.fromisoformat(client.headers[LOCAL_DATE_HEADER])
    client.post(
        f"/households/{household}/pantry",
        json=[
            {"display_name": "pechuga", "catalog_item_id": chicken["id"], "quantity": 1, "unit": "kg",
             "location": "fridge", "expires_on": (today + timedelta(days=1)).isoformat()},
            {"display_name": "espinaca", "catalog_item_id": spinach["id"], "quantity": 1, "unit": "manojo",
             "location": "fridge", "expires_on": (today + timedelta(days=1)).isoformat()},
        ],
        headers=ana,
    )
    return household, ana, today


def test_plan_uses_what_expires_and_is_shared(client):
    household, ana, today = _setup(client)
    assert client.get(f"/households/{household}/meal-plan", headers=ana).status_code == 204

    created = client.post(f"/households/{household}/meal-plan", json={"days": 7}, headers=ana)
    assert created.status_code == 201, created.text
    plan = created.json()
    assert [d["day"] for d in plan["days"]] == [(today + timedelta(days=i)).isoformat() for i in range(7)]
    assert plan["created_by_name"] == "Ana"
    first_two = plan["days"][:2]
    assert any("pechuga de pollo" in d["rescues"] for d in first_two)
    titles_in_plan = [d["recipe"]["title"] for d in plan["days"] if d["recipe"]]
    assert len(titles_in_plan) == len(set(titles_in_plan)) == 7  # 17 recipes: no repeats needed

    beto = sign_up_headers(client, name="Beto")
    code = client.post(f"/households/{household}/invitations", headers=ana).json()["code"]
    client.post("/invitations/accept", json={"code": code}, headers=beto)
    assert client.get(f"/households/{household}/meal-plan", headers=beto).json() == plan
    assert client.get(f"/households/{household}/meal-plan", headers=sign_up_headers(client)).status_code == 404


def test_missing_ingredients_go_to_the_list_once(client):
    household, ana, _ = _setup(client)
    plan = client.post(f"/households/{household}/meal-plan", json={"days": 5}, headers=ana).json()
    assert plan["missing_count"] > 0

    added = client.post(f"/households/{household}/meal-plan/shopping-list", headers=ana)
    assert added.status_code == 201
    lines = added.json()
    assert len(lines) == plan["missing_count"]
    assert {line["origin"] for line in lines} == {"plan"}
    assert len({line["catalog_item_id"] for line in lines}) == len(lines)
    measured = {"g", "kg", "ml", "l"}
    assert all(float(line["quantity"]).is_integer() for line in lines if line["unit"] not in measured)
    # A second tap finds everything already on the list.
    assert client.post(f"/households/{household}/meal-plan/shopping-list", headers=ana).json() == []

    events = client.get(f"/households/{household}/activity", headers=ana).json()["events"]
    assert events[0]["kind"] == "shopping_added" and events[0]["detail"] == "plan" and events[0]["count"] == len(lines)
    assert events[1]["kind"] == "plan_created"


def test_swap_changes_one_day_and_delete_clears_it(client):
    household, ana, today = _setup(client)
    plan = client.post(f"/households/{household}/meal-plan", json={"days": 3}, headers=ana).json()
    day = plan["days"][1]["day"]
    swapped = client.post(f"/households/{household}/meal-plan/days/{day}/swap", headers=ana)
    assert swapped.status_code == 200, swapped.text
    after = swapped.json()["days"]
    assert after[1]["recipe"]["id"] != plan["days"][1]["recipe"]["id"]
    assert after[0]["recipe"] == plan["days"][0]["recipe"] and after[2]["recipe"] == plan["days"][2]["recipe"]
    assert after[1]["recipe"]["id"] not in {after[0]["recipe"]["id"], after[2]["recipe"]["id"]}

    outside = (today + timedelta(days=10)).isoformat()
    assert client.post(f"/households/{household}/meal-plan/days/{outside}/swap", headers=ana).status_code == 404

    assert client.delete(f"/households/{household}/meal-plan", headers=ana).status_code == 204
    assert client.get(f"/households/{household}/meal-plan", headers=ana).status_code == 204


def test_days_before_today_are_shown_as_past(client):
    household, ana, today = _setup(client)
    client.post(f"/households/{household}/meal-plan", json={"days": 3}, headers=ana)
    tomorrow = {LOCAL_DATE_HEADER: (today + timedelta(days=1)).isoformat()}
    days = client.get(f"/households/{household}/meal-plan", headers={**ana, **tomorrow}).json()["days"]
    assert [d["past"] for d in days] == [True, False, False]
    assert days[0]["rescues"] == days[0]["missing"] == []
    yesterday = days[0]["day"]
    response = client.post(f"/households/{household}/meal-plan/days/{yesterday}/swap", headers={**ana, **tomorrow})
    assert response.status_code == 409


def test_quantities_feed_several_days_when_units_convert():
    omelette = recipe("Omelette", 10, ing(EGG, "huevo", "3"))
    salsa = recipe("Salsa", 10, ing(TOMATO, "jitomate", "300", "g"))
    stock = [
        StockEntry(EGG, MONDAY + timedelta(days=20), Decimal("12"), "pieza"),
        StockEntry(TOMATO, MONDAY + timedelta(days=20), Decimal("0.5"), "kg"),
    ]
    plan = simulate(
        [(MONDAY, omelette), (MONDAY + timedelta(days=4), omelette), (MONDAY + timedelta(days=1), salsa),
         (MONDAY + timedelta(days=5), salsa), (MONDAY + timedelta(days=6), salsa)],
        stock,
        set(),
    )
    by_day = {p.day: [m.name for m in p.missing] for p in plan}
    assert by_day[MONDAY] == by_day[MONDAY + timedelta(days=4)] == []  # 3 + 3 of 12 eggs
    assert by_day[MONDAY + timedelta(days=1)] == []  # 300 g of 500 g
    # 200 g left: coarse quantities count it as "you have tomato", and it runs out; the third salsa needs more.
    assert by_day[MONDAY + timedelta(days=5)] == []
    assert by_day[MONDAY + timedelta(days=6)] == ["jitomate"]
