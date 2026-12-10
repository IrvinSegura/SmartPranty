import uuid
from datetime import date
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.dates import local_today
from app.modules.catalog.models import CatalogItem
from app.modules.households.access import current_membership
from app.modules.pantry import service as pantry_service
from app.modules.recipes import matcher
from app.modules.recipes.models import Recipe

router = APIRouter(tags=["recipes"])


class SuggestionRead(BaseModel):
    recipe_id: uuid.UUID
    title: str
    prep_minutes: int
    score: float
    have: list[str]
    missing: list[str]
    rescues: list[str]


class RecipeIngredientRead(BaseModel):
    catalog_item_id: uuid.UUID
    name: str
    quantity: Decimal
    unit: str
    optional: bool
    # For this household today: in the pantry (about to expire or not), an always-at-home staple, or missing.
    status: matcher.IngredientStatus


class RecipeRead(BaseModel):
    id: uuid.UUID
    title: str
    prep_minutes: int
    servings: int
    tags: list[str]
    steps: list[str]
    ingredients: list[RecipeIngredientRead]


def _trim_trailing_zeros(quantity: Decimal) -> Decimal:
    """ "0.500" -> "0.5" and "200.000" -> "200": the column keeps three decimals, and normalize() alone gives "2E+2"."""
    return Decimal(f"{quantity.normalize():f}")


def _staple_ids(db: Session) -> set[uuid.UUID]:
    """Salt, oil, garlic: every kitchen has them, so they never count as missing."""
    return set(db.scalars(select(CatalogItem.id).where(CatalogItem.is_staple)))


def _load_stock(db: Session, household_id: uuid.UUID, today: date) -> list[matcher.StockEntry]:
    return [
        matcher.StockEntry(i.catalog_item_id, i.expires_on)
        for i in pantry_service.list_active(db, household_id, today)
        if i.catalog_item_id is not None
    ]


def _candidates(recipes: list[Recipe]) -> list[matcher.RecipeCandidate]:
    return [
        matcher.RecipeCandidate(
            recipe_id=r.id,
            title=r.title,
            prep_minutes=r.prep_minutes,
            tags=tuple(r.tags),
            ingredients=tuple(
                matcher.IngredientRef(i.catalog_item_id, i.catalog_item.name, i.optional) for i in r.ingredients
            ),
        )
        for r in recipes
    ]


@router.get(
    "/households/{household_id}/recipes/suggestions",
    response_model=list[SuggestionRead],
    dependencies=[Depends(current_membership)],
)
def suggestions(
    household_id: uuid.UUID,
    max_missing: int = Query(2, ge=0, le=5),
    max_prep_minutes: int | None = Query(None, gt=0),
    tag: list[str] = Query(default_factory=list),
    today: date = Depends(local_today),
    db: Session = Depends(get_db),
):
    staple_ids = _staple_ids(db)
    recipes = list(db.scalars(select(Recipe)))
    return matcher.suggest(
        _candidates(recipes),
        _load_stock(db, household_id, today),
        staple_ids,
        today,
        max_missing=max_missing,
        max_prep_minutes=max_prep_minutes,
        required_tags=set(tag) or None,
    )


@router.get(
    "/households/{household_id}/recipes/{recipe_id}",
    response_model=RecipeRead,
    dependencies=[Depends(current_membership)],
)
def get_recipe(
    household_id: uuid.UUID,
    recipe_id: uuid.UUID,
    today: date = Depends(local_today),
    db: Session = Depends(get_db),
):
    """The whole recipe, with what this household already has for it."""
    recipe = db.get(Recipe, recipe_id)
    if recipe is None:
        raise HTTPException(status_code=404, detail="No encontramos esa receta.")
    soonest = matcher.soonest_expiry(_load_stock(db, household_id, today), today)
    staple_ids = _staple_ids(db)
    return RecipeRead(
        id=recipe.id,
        title=recipe.title,
        prep_minutes=recipe.prep_minutes,
        servings=recipe.servings,
        tags=recipe.tags,
        steps=recipe.steps,
        ingredients=[
            RecipeIngredientRead(
                catalog_item_id=i.catalog_item_id,
                name=i.catalog_item.name,
                quantity=_trim_trailing_zeros(i.quantity),
                unit=i.unit,
                optional=i.optional,
                status=matcher.ingredient_status(i.catalog_item_id, soonest, staple_ids, today),
            )
            # Required first, then optional; by name, since the rows keep no order of their own.
            for i in sorted(recipe.ingredients, key=lambda i: (i.optional, i.catalog_item.name))
        ],
    )
