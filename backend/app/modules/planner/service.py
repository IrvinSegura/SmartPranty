"""The household's weekly menu: build it from the pantry, swap a day, and send what is missing to the list."""

import math
import uuid
from datetime import date
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.activity import service as activity
from app.modules.activity.models import ActivityKind
from app.modules.auth.models import User
from app.modules.catalog.models import CatalogItem
from app.modules.catalog.units import is_measured
from app.modules.households.models import Household
from app.modules.pantry import service as pantry_service
from app.modules.planner import engine
from app.modules.planner.models import MealPlan, MealPlanDay
from app.modules.planner.schemas import MealPlanCreate, MealPlanDayRead, MealPlanRead, PlannedRecipeRead
from app.modules.recipes.models import Recipe
from app.modules.shopping.models import ShoppingListItem, ShoppingOrigin


def _recipes(db: Session) -> dict[uuid.UUID, engine.PlanRecipe]:
    return {
        r.id: engine.PlanRecipe(
            recipe_id=r.id,
            title=r.title,
            prep_minutes=r.prep_minutes,
            ingredients=tuple(
                engine.PlanIngredient(i.catalog_item_id, i.catalog_item.name, i.quantity, i.unit, i.optional)
                for i in r.ingredients
            ),
        )
        for r in db.scalars(select(Recipe).order_by(Recipe.title))
    }


def _stock(db: Session, household_id: uuid.UUID, today: date) -> list[engine.StockEntry]:
    return [
        engine.StockEntry(i.catalog_item_id, i.expires_on, i.quantity, i.unit)
        for i in pantry_service.list_active(db, household_id, today)
        if i.catalog_item_id is not None
    ]


def _staples(db: Session) -> set[uuid.UUID]:
    return set(db.scalars(select(CatalogItem.id).where(CatalogItem.is_staple)))


def get_plan(db: Session, household_id: uuid.UUID) -> MealPlan | None:
    return db.scalar(select(MealPlan).where(MealPlan.household_id == household_id))


def _upcoming(db: Session, plan: MealPlan, today: date) -> list[engine.PlannedDay]:
    recipes = _recipes(db)
    assignments = [(d.day, recipes.get(d.recipe_id) if d.recipe_id else None) for d in plan.days if d.day >= today]
    return engine.simulate(assignments, _stock(db, plan.household_id, today), _staples(db))


def to_read(db: Session, plan: MealPlan, today: date) -> MealPlanRead:
    upcoming = {p.day: p for p in _upcoming(db, plan, today)}
    days = []
    for saved in plan.days:
        planned = upcoming.get(saved.day)
        recipe = saved.recipe
        days.append(
            MealPlanDayRead(
                day=saved.day,
                recipe=PlannedRecipeRead(id=recipe.id, title=recipe.title, prep_minutes=recipe.prep_minutes)
                if recipe
                else None,
                rescues=planned.rescues if planned else [],
                missing=[i.name for i in planned.missing] if planned else [],
                past=planned is None,
            )
        )
    return MealPlanRead(
        start_on=plan.start_on,
        created_by_name=plan.created_by_name,
        days=days,
        missing_count=len(engine.shopping_needs(list(upcoming.values()))),
    )


def create_plan(db: Session, household_id: uuid.UUID, actor: User, payload: MealPlanCreate, today: date) -> MealPlan:
    """Replaces the household's menu with a new one starting today."""
    # Two members pressing "armar menú" at once would otherwise both delete and both insert (unique violation).
    db.execute(select(Household.id).where(Household.id == household_id).with_for_update())
    previous = get_plan(db, household_id)
    if previous is not None:
        db.delete(previous)  # through the ORM, so its days go too even where the DB does not cascade
        db.flush()
    planned = engine.generate(
        list(_recipes(db).values()),
        _stock(db, household_id, today),
        _staples(db),
        today,
        payload.days,
        payload.max_prep_minutes,
    )
    plan = MealPlan(
        household_id=household_id,
        start_on=today,
        created_by_name=actor.display_name,
        days=[MealPlanDay(day=p.day, recipe_id=p.recipe.recipe_id if p.recipe else None) for p in planned],
    )
    db.add(plan)
    activity.record(db, household_id, actor, ActivityKind.PLAN_CREATED, count=payload.days)
    db.commit()
    return plan


def swap_day(db: Session, plan: MealPlan, day: date, today: date) -> MealPlan:
    saved = next((d for d in plan.days if d.day == day), None)
    if saved is None:
        raise HTTPException(status_code=404, detail="Ese día no está en el menú.")
    if day < today:
        raise HTTPException(status_code=409, detail="Ese día ya pasó.")
    recipes = _recipes(db)
    assignments = [(d.day, recipes.get(d.recipe_id) if d.recipe_id else None) for d in plan.days if d.day >= today]
    choice = engine.alternative(
        list(recipes.values()), _stock(db, plan.household_id, today), _staples(db), assignments, day
    )
    if choice is None:
        raise HTTPException(status_code=409, detail="No hay otra receta que encaje ese día.")
    saved.recipe_id = choice.recipe_id
    db.commit()
    db.refresh(saved)
    return plan


def add_needs_to_shopping_list(
    db: Session, household_id: uuid.UUID, actor: User, plan: MealPlan, today: date
) -> list[ShoppingListItem]:
    """One line per missing ingredient of the days ahead, skipping what is already on the list."""
    on_list = set(
        db.scalars(
            select(ShoppingListItem.catalog_item_id).where(
                ShoppingListItem.household_id == household_id, ShoppingListItem.purchased_at.is_(None)
            )
        )
    )
    added = []
    for need in engine.shopping_needs(_upcoming(db, plan, today)):
        if need.catalog_item_id in on_list:
            continue
        item = ShoppingListItem(
            household_id=household_id,
            catalog_item_id=need.catalog_item_id,
            display_name=need.name,
            # Half an onion on Monday and a quarter on Friday is still one onion to buy.
            quantity=need.quantity if is_measured(need.unit) else Decimal(math.ceil(need.quantity)),
            unit=need.unit,
            origin=ShoppingOrigin.PLAN,
        )
        db.add(item)
        added.append(item)
        on_list.add(need.catalog_item_id)  # the same ingredient in two units: one line is enough
    if added:
        activity.record(db, household_id, actor, ActivityKind.SHOPPING_ADDED, detail="plan", count=len(added))
    db.commit()
    return added
