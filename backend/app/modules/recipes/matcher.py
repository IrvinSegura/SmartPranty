"""Ranking for "¿qué cocino hoy?". Pure functions over plain data so the scoring is easy to test and tune."""

import uuid
from dataclasses import dataclass, field
from datetime import date


@dataclass(frozen=True)
class StockEntry:
    catalog_item_id: uuid.UUID
    expires_on: date


@dataclass(frozen=True)
class IngredientRef:
    catalog_item_id: uuid.UUID
    name: str
    optional: bool = False


@dataclass(frozen=True)
class RecipeCandidate:
    recipe_id: uuid.UUID
    title: str
    prep_minutes: int
    tags: tuple[str, ...]
    ingredients: tuple[IngredientRef, ...]


@dataclass
class Suggestion:
    recipe_id: uuid.UUID
    title: str
    prep_minutes: int
    score: float
    have: list[str] = field(default_factory=list)
    missing: list[str] = field(default_factory=list)
    # Ingredients this recipe rescues: they expire within the rescue window.
    rescues: list[str] = field(default_factory=list)


# Weight per days-left: using something that expires today is worth the most.
RESCUE_WEIGHTS = {0: 3.0, 1: 2.0, 2: 1.5, 3: 1.0}


def _rescue_weight(days_left: int) -> float:
    if days_left < 0:
        return 0.0  # already expired: don't suggest cooking with it
    return RESCUE_WEIGHTS.get(days_left, 0.0)


def suggest(
    recipes: list[RecipeCandidate],
    stock: list[StockEntry],
    staple_ids: set[uuid.UUID],
    today: date,
    max_missing: int = 2,
    max_prep_minutes: int | None = None,
    required_tags: set[str] | None = None,
    limit: int = 10,
) -> list[Suggestion]:
    # Soonest expiry per ingredient: if there are two packs of chicken, the older one drives urgency.
    soonest: dict[uuid.UUID, date] = {}
    for entry in stock:
        current = soonest.get(entry.catalog_item_id)
        if entry.expires_on >= today and (current is None or entry.expires_on < current):
            soonest[entry.catalog_item_id] = entry.expires_on

    suggestions = []
    for recipe in recipes:
        if max_prep_minutes is not None and recipe.prep_minutes > max_prep_minutes:
            continue
        if required_tags and not required_tags.issubset(recipe.tags):
            continue

        s = Suggestion(recipe.recipe_id, recipe.title, recipe.prep_minutes, score=0.0)
        rescue_score = 0.0
        for ing in recipe.ingredients:
            if ing.catalog_item_id in soonest:
                s.have.append(ing.name)
                weight = _rescue_weight((soonest[ing.catalog_item_id] - today).days)
                if weight > 0:
                    s.rescues.append(ing.name)
                    rescue_score += weight
            elif ing.catalog_item_id in staple_ids:
                s.have.append(ing.name)
            elif not ing.optional:
                s.missing.append(ing.name)

        if len(s.missing) > max_missing:
            continue
        # Rescue dominates, then fewer missing items, then quicker recipes.
        s.score = rescue_score * 10 - len(s.missing) * 4 + len(s.have) - recipe.prep_minutes / 15
        suggestions.append(s)

    suggestions.sort(key=lambda s: (-s.score, s.prep_minutes, s.title))
    return suggestions[:limit]
