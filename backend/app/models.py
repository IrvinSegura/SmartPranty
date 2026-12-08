"""Imports every module's models so Base.metadata is complete (used by Alembic and tests)."""

from app.core.database import Base
from app.modules.activity.models import ActivityEvent
from app.modules.auth.models import AuthAttempt, AuthSession, User
from app.modules.barcodes.models import BarcodeProduct
from app.modules.catalog.models import CatalogItem
from app.modules.households.models import Household, HouseholdInvitation, HouseholdMember
from app.modules.pantry.models import ConsumptionEvent, PantryItem
from app.modules.planner.models import MealPlan, MealPlanDay
from app.modules.recipes.models import Recipe, RecipeIngredient
from app.modules.shopping.models import ShoppingListItem

__all__ = [
    "ActivityEvent",
    "AuthAttempt",
    "AuthSession",
    "BarcodeProduct",
    "Base",
    "CatalogItem",
    "ConsumptionEvent",
    "Household",
    "HouseholdInvitation",
    "HouseholdMember",
    "MealPlan",
    "MealPlanDay",
    "PantryItem",
    "Recipe",
    "RecipeIngredient",
    "ShoppingListItem",
    "User",
]
