"""Weekly menu planning. Pure functions over plain data, like recipes/matcher.py, so the rules are easy to test.

The plan walks the days in order and simulates the pantry: a recipe planned for Monday uses up the chicken,
so Wednesday cannot count on it too. Quantities are subtracted when the units convert (12 eggs feed several
breakfasts, 1 kg of tomato several salsas); otherwise an item feeds one recipe. Each day gets the recipe that best uses what expires around that day,
with few missing ingredients, without repeating a recipe in the week while there are others to choose from.
"""

import uuid
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import Decimal

from app.modules.catalog.units import convert_quantity

# Weight per days left on the planned day, as in "¿qué cocino hoy?": cooking it on its last day is worth the most.
RESCUE_WEIGHTS = {0: 3.0, 1: 2.0, 2: 1.5, 3: 1.0}
# A plan includes a shopping trip, so it tolerates more missing ingredients than the "today" suggestions.
MAX_MISSING = 3
# A recipe may come back only after this many days, and only once every other recipe is in the plan.
REPEAT_GAP_DAYS = 3


@dataclass(frozen=True)
class PlanIngredient:
    catalog_item_id: uuid.UUID
    name: str
    quantity: Decimal
    unit: str
    optional: bool = False


@dataclass(frozen=True)
class PlanRecipe:
    recipe_id: uuid.UUID
    title: str
    prep_minutes: int
    ingredients: tuple[PlanIngredient, ...]


@dataclass(frozen=True)
class StockEntry:
    """One pantry item. Without a quantity in a convertible unit, it feeds one planned recipe."""

    catalog_item_id: uuid.UUID
    expires_on: date
    quantity: Decimal | None = None
    unit: str | None = None


@dataclass
class PlannedDay:
    day: date
    recipe: PlanRecipe | None
    rescues: list[str] = field(default_factory=list)
    missing: list[PlanIngredient] = field(default_factory=list)


@dataclass
class _Lot:
    """What is left of one pantry item during the simulation; `quantity` None means "use it whole"."""

    expires_on: date
    quantity: Decimal | None
    unit: str | None


@dataclass
class _Fit:
    score: float
    rescues: list[str]
    missing: list[PlanIngredient]
    # Each lot the recipe takes from, and how much (None: the whole lot).
    uses: list[tuple[uuid.UUID, _Lot, Decimal | None]]


class _Pantry:
    """The simulated pantry: what is left, by ingredient, as the plan uses things up day by day."""

    def __init__(self, stock: Iterable[StockEntry], staple_ids: set[uuid.UUID]) -> None:
        self.staple_ids = staple_ids
        self.left: dict[uuid.UUID, list[_Lot]] = {}
        for entry in stock:
            quantity = entry.quantity if entry.quantity is not None and entry.unit else None
            self.left.setdefault(entry.catalog_item_id, []).append(_Lot(entry.expires_on, quantity, entry.unit))
        for lots in self.left.values():
            lots.sort(key=lambda lot: lot.expires_on)

    def fit(self, recipe: PlanRecipe, day: date) -> _Fit:
        rescues, missing, uses = [], [], []
        rescue_score = 0.0
        have = 0
        for ing in recipe.ingredients:
            # The soonest item still good on that day: older packs get used first.
            lot = next((lot for lot in self.left.get(ing.catalog_item_id, []) if lot.expires_on >= day), None)
            if lot is not None:
                usable = lot.expires_on
                have += 1
                amount = convert_quantity(ing.quantity, ing.unit, lot.unit) if lot.quantity is not None else None
                uses.append((ing.catalog_item_id, lot, amount))
                weight = RESCUE_WEIGHTS.get((usable - day).days, 0.0)
                if weight:
                    rescues.append(ing.name)
                    rescue_score += weight
            elif ing.catalog_item_id in self.staple_ids:
                have += 1
            elif not ing.optional:
                missing.append(ing)
        score = rescue_score * 10 + have - len(missing) * 3 - recipe.prep_minutes / 15
        return _Fit(score, rescues, missing, uses)

    def use(self, fit: _Fit) -> None:
        for catalog_item_id, lot, amount in fit.uses:
            if amount is not None and lot.quantity is not None and lot.quantity > amount:
                lot.quantity -= amount  # some is left for another day
            else:
                self.left[catalog_item_id] = [other for other in self.left[catalog_item_id] if other is not lot]


def _pick(
    recipes: list[PlanRecipe],
    pantry: _Pantry,
    day: date,
    planned: list[PlannedDay],
    exclude: set[uuid.UUID],
    max_prep_minutes: int | None,
) -> tuple[PlanRecipe, _Fit] | None:
    eligible = [
        r
        for r in recipes
        if r.recipe_id not in exclude and (max_prep_minutes is None or r.prep_minutes <= max_prep_minutes)
    ]
    in_plan = {p.recipe.recipe_id for p in planned if p.recipe}
    # abs(): a swap can pick a day before days already planned, and those count as "close" too.
    recent = {p.recipe.recipe_id for p in planned if p.recipe and abs((day - p.day).days) < REPEAT_GAP_DAYS}
    fresh = [r for r in eligible if r.recipe_id not in in_plan]
    repeats = [r for r in eligible if r.recipe_id in in_plan and r.recipe_id not in recent]
    # Prefer a recipe not in the plan yet; repeat one (never too close to the last time) only when none fits.
    return _best(fresh, pantry, day) or _best(repeats, pantry, day)


def _best(pool: list[PlanRecipe], pantry: _Pantry, day: date) -> tuple[PlanRecipe, _Fit] | None:
    best = None
    for recipe in pool:
        fit = pantry.fit(recipe, day)
        if len(fit.missing) > MAX_MISSING:
            continue
        key = (fit.score, -recipe.prep_minutes, recipe.title)
        if best is None or key > best[0]:
            best = (key, recipe, fit)
    return (best[1], best[2]) if best else None


def generate(
    recipes: list[PlanRecipe],
    stock: list[StockEntry],
    staple_ids: set[uuid.UUID],
    start: date,
    days: int,
    max_prep_minutes: int | None = None,
) -> list[PlannedDay]:
    """A menu for `days` days from `start`. A day is left empty only if no recipe fits at all."""
    pantry = _Pantry(stock, staple_ids)
    planned: list[PlannedDay] = []
    for offset in range(days):
        day = start + timedelta(days=offset)
        choice = _pick(recipes, pantry, day, planned, set(), max_prep_minutes)
        if choice is None:
            planned.append(PlannedDay(day, None))
            continue
        recipe, fit = choice
        pantry.use(fit)
        planned.append(PlannedDay(day, recipe, fit.rescues, fit.missing))
    return planned


def simulate(
    assignments: list[tuple[date, PlanRecipe | None]], stock: list[StockEntry], staple_ids: set[uuid.UUID]
) -> list[PlannedDay]:
    """Annotates a saved plan against today's pantry: what each day rescues and what it still needs."""
    pantry = _Pantry(stock, staple_ids)
    result = []
    for day, recipe in sorted(assignments, key=lambda a: a[0]):
        if recipe is None:
            result.append(PlannedDay(day, None))
            continue
        fit = pantry.fit(recipe, day)
        pantry.use(fit)
        result.append(PlannedDay(day, recipe, fit.rescues, fit.missing))
    return result


def alternative(
    recipes: list[PlanRecipe],
    stock: list[StockEntry],
    staple_ids: set[uuid.UUID],
    assignments: list[tuple[date, PlanRecipe | None]],
    day: date,
) -> PlanRecipe | None:
    """The best other recipe for one day, given what the earlier days use up. None if nothing else fits."""
    ordered = sorted(assignments, key=lambda a: a[0])
    pantry = _Pantry(stock, staple_ids)
    for earlier_day, recipe in ordered:
        if earlier_day < day and recipe is not None:
            pantry.use(pantry.fit(recipe, earlier_day))
    others = [PlannedDay(d, r) for d, r in ordered if d != day]
    exclude = {r.recipe_id for d, r in ordered if r is not None and d == day}
    choice = _pick(recipes, pantry, day, others, exclude, None)
    return choice[0] if choice else None


def shopping_needs(plan: list[PlannedDay]) -> list[PlanIngredient]:
    """Everything the plan is missing, once per ingredient and unit, with quantities added up."""
    totals: dict[tuple[uuid.UUID, str], PlanIngredient] = {}
    for planned in plan:
        for ing in planned.missing:
            key = (ing.catalog_item_id, ing.unit)
            current = totals.get(key)
            totals[key] = (
                ing
                if current is None
                else PlanIngredient(ing.catalog_item_id, ing.name, current.quantity + ing.quantity, ing.unit)
            )
    return sorted(totals.values(), key=lambda i: i.name)
