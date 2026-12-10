"""Idempotent seed: `python -m app.seed.load`. Safe to run after every migration."""

import json
from decimal import Decimal
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

import app.models  # noqa: F401
from app.core.database import SessionLocal
from app.modules.catalog.models import CatalogItem, StorageLocation
from app.modules.recipes.models import Recipe, RecipeIngredient

SEED_DIR = Path(__file__).parent


def load_catalog(db: Session) -> dict[str, CatalogItem]:
    existing = {c.name: c for c in db.scalars(select(CatalogItem))}
    for row in json.loads((SEED_DIR / "catalog.json").read_text(encoding="utf-8")):
        item = existing.get(row["name"]) or CatalogItem(name=row["name"])
        item.synonyms = row["synonyms"]
        item.category = row["category"]
        item.default_unit = row["default_unit"]
        item.default_location = StorageLocation(row["default_location"])
        item.shelf_life_fridge_days = row["fridge"]
        item.shelf_life_freezer_days = row["freezer"]
        item.shelf_life_pantry_days = row["pantry"]
        item.is_staple = row.get("staple", False)
        item.reference_price = row.get("price")
        db.add(item)
        existing[item.name] = item
    db.flush()
    return existing


def load_recipes(db: Session, catalog: dict[str, CatalogItem]) -> None:
    existing = {r.title: r for r in db.scalars(select(Recipe))}
    for row in json.loads((SEED_DIR / "recipes.json").read_text(encoding="utf-8")):
        recipe = existing.get(row["title"]) or Recipe(title=row["title"])
        recipe.prep_minutes = row["prep_minutes"]
        recipe.servings = row["servings"]
        recipe.tags = row["tags"]
        recipe.steps = row["steps"]
        recipe.ingredients = [
            RecipeIngredient(
                catalog_item=catalog[name],
                quantity=Decimal(str(qty)),  # JSON gives floats; str() keeps 0.1 exact
                unit=unit,
                optional=bool(rest and rest[0]),
            )
            for name, qty, unit, *rest in row["ingredients"]
        ]
        db.add(recipe)


def run(db: Session) -> None:
    catalog = load_catalog(db)
    load_recipes(db, catalog)
    db.commit()


if __name__ == "__main__":
    with SessionLocal() as session:
        run(session)
    print("Seed loaded.")
