import uuid
from datetime import date, timedelta

import pytest

from app.modules.recipes.matcher import IngredientRef, RecipeCandidate, StockEntry, ingredient_status, soonest_expiry, suggest

TODAY = date(2026, 11, 21)
CHICKEN, SPINACH, CREAM, SALT, BEEF, POTATO, CARROT = (uuid.uuid4() for _ in range(7))


def recipe(title, prep, *ings, tags=()):
    return RecipeCandidate(uuid.uuid4(), title, prep, tuple(tags), tuple(ings))


CHICKEN_SPINACH = recipe(
    "Pollo con espinacas",
    20,
    IngredientRef(CHICKEN, "pollo"),
    IngredientRef(SPINACH, "espinaca"),
    IngredientRef(CREAM, "crema"),
    IngredientRef(SALT, "sal"),
    tags=("rápido",),
)
PICADILLO = recipe(
    "Picadillo",
    30,
    IngredientRef(BEEF, "res"),
    IngredientRef(POTATO, "papa"),
    IngredientRef(CARROT, "zanahoria"),
)


def test_recipe_using_expiring_items_ranks_first_and_lists_missing():
    stock = [StockEntry(CHICKEN, TODAY + timedelta(days=1)), StockEntry(SPINACH, TODAY), StockEntry(BEEF, TODAY + timedelta(days=30))]
    result = suggest([PICADILLO, CHICKEN_SPINACH], stock, {SALT}, TODAY)

    assert [s.title for s in result] == ["Pollo con espinacas", "Picadillo"]
    top = result[0]
    assert set(top.rescues) == {"pollo", "espinaca"}
    assert top.missing == ["crema"]
    assert "sal" in top.have  # staples count as available


def test_recipes_missing_too_much_are_dropped():
    result = suggest([PICADILLO], [], set(), TODAY, max_missing=2)
    assert result == []


def test_expired_stock_is_not_used_and_filters_apply():
    stock = [StockEntry(CHICKEN, TODAY - timedelta(days=1)), StockEntry(SPINACH, TODAY), StockEntry(CREAM, TODAY)]
    result = suggest([CHICKEN_SPINACH], stock, {SALT}, TODAY)
    assert result[0].missing == ["pollo"]

    assert suggest([CHICKEN_SPINACH], stock, {SALT}, TODAY, max_prep_minutes=15) == []
    assert suggest([CHICKEN_SPINACH], stock, {SALT}, TODAY, required_tags={"vegetariano"}) == []


def test_soonest_expiry_takes_the_oldest_usable_lot_and_skips_expired_ones():
    stock = [
        StockEntry(CHICKEN, TODAY + timedelta(days=5)),
        StockEntry(CHICKEN, TODAY + timedelta(days=1)),
        StockEntry(SPINACH, TODAY - timedelta(days=1)),  # expired yesterday: as good as missing
        StockEntry(CREAM, TODAY),  # still usable today
    ]

    assert soonest_expiry(stock, TODAY) == {CHICKEN: TODAY + timedelta(days=1), CREAM: TODAY}


@pytest.mark.parametrize(
    ("days_left", "staple", "expected"),
    [
        (0, False, "rescue"),
        (3, False, "rescue"),
        (4, False, "have"),
        (None, True, "staple"),
        (None, False, "missing"),
        (10, True, "have"),  # a staple in the pantry is reported as stock
    ],
)
def test_ingredient_status(days_left, staple, expected):
    soonest = {} if days_left is None else {SALT: TODAY + timedelta(days=days_left)}
    assert ingredient_status(SALT, soonest, {SALT} if staple else set(), TODAY) == expected
