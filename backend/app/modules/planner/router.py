from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.dates import local_today
from app.modules.households.access import current_membership
from app.modules.households.models import HouseholdMember
from app.modules.planner import service
from app.modules.planner.models import MealPlan
from app.modules.planner.schemas import MealPlanCreate, MealPlanRead
from app.modules.shopping.router import ShoppingItemRead

router = APIRouter(prefix="/households/{household_id}/meal-plan", tags=["meal-plan"])


def _existing(db: Session, membership: HouseholdMember) -> MealPlan:
    plan = service.get_plan(db, membership.household_id)
    if plan is None:
        raise HTTPException(status_code=404, detail="Todavía no hay menú. Arma uno primero.")
    return plan


@router.get("", response_model=MealPlanRead | None)
def get_meal_plan(
    membership: HouseholdMember = Depends(current_membership),
    today: date = Depends(local_today),
    db: Session = Depends(get_db),
):
    """The household's menu, checked against today's pantry. 204 when there is none yet."""
    plan = service.get_plan(db, membership.household_id)
    return service.to_read(db, plan, today) if plan else Response(status_code=204)


@router.post("", response_model=MealPlanRead, status_code=201)
def create_meal_plan(
    payload: MealPlanCreate,
    membership: HouseholdMember = Depends(current_membership),
    today: date = Depends(local_today),
    db: Session = Depends(get_db),
):
    """A new menu from today that uses first what is about to expire. Replaces the previous one."""
    plan = service.create_plan(db, membership.household_id, membership.user, payload, today)
    return service.to_read(db, plan, today)


@router.delete("", status_code=204)
def delete_meal_plan(membership: HouseholdMember = Depends(current_membership), db: Session = Depends(get_db)):
    plan = service.get_plan(db, membership.household_id)
    if plan is not None:
        db.delete(plan)
        db.commit()
    return Response(status_code=204)


@router.post("/days/{day}/swap", response_model=MealPlanRead)
def swap_meal_plan_day(
    day: date,
    membership: HouseholdMember = Depends(current_membership),
    today: date = Depends(local_today),
    db: Session = Depends(get_db),
):
    """Another recipe for one day, keeping the rest of the week."""
    plan = service.swap_day(db, _existing(db, membership), day, today)
    return service.to_read(db, plan, today)


@router.post("/shopping-list", response_model=list[ShoppingItemRead], status_code=201)
def add_meal_plan_needs_to_list(
    membership: HouseholdMember = Depends(current_membership),
    today: date = Depends(local_today),
    db: Session = Depends(get_db),
):
    """Everything the days ahead are missing, in one shopping list (quantities added up)."""
    return service.add_needs_to_shopping_list(
        db, membership.household_id, membership.user, _existing(db, membership), today
    )
