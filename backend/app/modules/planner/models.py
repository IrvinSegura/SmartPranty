import uuid
from datetime import date, datetime

from sqlalchemy import Date, DateTime, ForeignKey, String, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base
from app.modules.recipes.models import Recipe


class MealPlan(Base):
    """The household's current menu. One per household: making a new one replaces it."""

    __tablename__ = "meal_plans"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    household_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("households.id", ondelete="CASCADE"), unique=True)
    start_on: Mapped[date] = mapped_column(Date)
    created_by_name: Mapped[str] = mapped_column(String(80))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    days: Mapped[list["MealPlanDay"]] = relationship(
        back_populates="plan", cascade="all, delete-orphan", lazy="selectin", order_by="MealPlanDay.day"
    )


class MealPlanDay(Base):
    __tablename__ = "meal_plan_days"
    __table_args__ = (UniqueConstraint("plan_id", "day", name="uq_meal_plan_days_plan_day"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    plan_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("meal_plans.id", ondelete="CASCADE"), index=True)
    day: Mapped[date] = mapped_column(Date)
    # Null when no recipe fit that day, or the recipe was removed from the catalog.
    recipe_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("recipes.id", ondelete="SET NULL"))

    plan: Mapped[MealPlan] = relationship(back_populates="days")
    recipe: Mapped[Recipe | None] = relationship(lazy="joined")
