import uuid
from datetime import date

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


class RecipeRead(BaseModel):
    id: uuid.UUID
    title: str
    prep_minutes: int
    servings: int
    tags: list[str]
    steps: list[str]
    ingredients: list[str]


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
    stock = [
        matcher.StockEntry(i.catalog_item_id, i.expires_on)
        for i in pantry_service.list_active(db, household_id, today)
        if i.catalog_item_id is not None
    ]
    staple_ids = set(db.scalars(select(CatalogItem.id).where(CatalogItem.is_staple)))
    recipes = list(db.scalars(select(Recipe)))
    return matcher.suggest(
        _candidates(recipes),
        stock,
        staple_ids,
        today,
        max_missing=max_missing,
        max_prep_minutes=max_prep_minutes,
        required_tags=set(tag) or None,
    )


@router.get("/recipes/{recipe_id}", response_model=RecipeRead)
def get_recipe(recipe_id: uuid.UUID, db: Session = Depends(get_db)):
    recipe = db.get(Recipe, recipe_id)
    if recipe is None:
        raise HTTPException(status_code=404, detail="Recipe not found")
    return RecipeRead(
        id=recipe.id,
        title=recipe.title,
        prep_minutes=recipe.prep_minutes,
        servings=recipe.servings,
        tags=recipe.tags,
        steps=recipe.steps,
        ingredients=[f"{i.quantity:g} {i.unit} {i.catalog_item.name}" for i in recipe.ingredients],
    )
