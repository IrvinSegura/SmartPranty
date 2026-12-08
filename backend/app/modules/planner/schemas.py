import uuid
from datetime import date

from pydantic import BaseModel, Field


class MealPlanCreate(BaseModel):
    days: int = Field(7, ge=1, le=14)
    max_prep_minutes: int | None = Field(None, gt=0)


class PlannedRecipeRead(BaseModel):
    id: uuid.UUID
    title: str
    prep_minutes: int


class MealPlanDayRead(BaseModel):
    day: date
    recipe: PlannedRecipeRead | None
    # Ingredients this day uses before they expire, with today's pantry.
    rescues: list[str]
    # What still has to be bought for this day.
    missing: list[str]
    # Days before today are shown, but no longer planned against the pantry.
    past: bool


class MealPlanRead(BaseModel):
    start_on: date
    created_by_name: str
    days: list[MealPlanDayRead]
    # Distinct ingredients to buy for the days still ahead: what "agregar a la lista" would add at most.
    missing_count: int
