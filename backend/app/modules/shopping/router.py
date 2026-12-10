import uuid
from datetime import UTC, date, datetime
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.dates import local_today
from app.modules.activity import service as activity
from app.modules.activity.models import ActivityKind
from app.modules.auth.dependencies import get_current_user
from app.modules.auth.models import User
from app.modules.catalog.models import CatalogItem
from app.modules.catalog.service import find_match
from app.modules.households.access import current_membership, require_member_of
from app.modules.households.models import HouseholdMember
from app.modules.pantry import service as pantry_service
from app.modules.pantry.models import CaptureSource
from app.modules.pantry.schemas import PantryItemCreate, PantryItemRead
from app.modules.recipes.models import Recipe
from app.modules.shopping.models import ShoppingListItem, ShoppingOrigin

router = APIRouter(tags=["shopping-list"])

LIST_ITEM_NOT_FOUND = "Ese artículo ya no está en la lista."


class ShoppingItemCreate(BaseModel):
    # Chosen by the phone when the item is added offline, so sending it again after a lost answer is harmless.
    id: uuid.UUID | None = None
    display_name: str = Field(min_length=1, max_length=120)
    catalog_item_id: uuid.UUID | None = None
    quantity: Decimal = Field(default=Decimal(1), gt=0, le=Decimal("9999999"))
    unit: str = Field(default="pieza", min_length=1, max_length=20)
    origin: ShoppingOrigin = ShoppingOrigin.MANUAL


class ShoppingItemUpdate(BaseModel):
    checked: bool


class ShoppingItemRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    catalog_item_id: uuid.UUID | None
    display_name: str
    quantity: Decimal
    unit: str
    origin: ShoppingOrigin
    recipe_id: uuid.UUID | None
    checked: bool


def _open_items(db: Session, household_id: uuid.UUID) -> list[ShoppingListItem]:
    return list(
        db.scalars(
            select(ShoppingListItem)
            .where(ShoppingListItem.household_id == household_id, ShoppingListItem.purchased_at.is_(None))
            .order_by(ShoppingListItem.checked, ShoppingListItem.created_at)
        )
    )


@router.get(
    "/households/{household_id}/shopping-list",
    response_model=list[ShoppingItemRead],
    dependencies=[Depends(current_membership)],
)
def list_items(household_id: uuid.UUID, db: Session = Depends(get_db)):
    return _open_items(db, household_id)


@router.post("/households/{household_id}/shopping-list", response_model=ShoppingItemRead, status_code=201)
def add_item(
    household_id: uuid.UUID,
    payload: ShoppingItemCreate,
    membership: HouseholdMember = Depends(current_membership),
    db: Session = Depends(get_db),
):
    if payload.id is not None and (existing := db.get(ShoppingListItem, payload.id)) is not None:
        if existing.household_id != household_id:
            raise HTTPException(status_code=409, detail="Ese artículo ya existe.")
        return existing  # the same add sent twice
    if payload.catalog_item_id is not None and db.get(CatalogItem, payload.catalog_item_id) is None:
        raise HTTPException(status_code=422, detail="Ese producto no está en el catálogo.")
    item = ShoppingListItem(household_id=household_id, **payload.model_dump(exclude_none=True))
    if item.catalog_item_id is None:
        # A typed "leche" must land in the fridge with milk's shelf life after checkout, and count as on the list.
        # Only an exact name or synonym: "leche de almendra" is not milk.
        match = find_match(item.display_name, list(db.scalars(select(CatalogItem))))
        item.catalog_item_id = match.id if match else None
    db.add(item)
    activity.record(db, household_id, membership.user, ActivityKind.SHOPPING_ADDED, item.display_name)
    db.commit()
    return item


@router.post(
    "/households/{household_id}/shopping-list/from-recipe/{recipe_id}",
    response_model=list[ShoppingItemRead],
    status_code=201,
)
def add_missing_from_recipe(
    household_id: uuid.UUID,
    recipe_id: uuid.UUID,
    membership: HouseholdMember = Depends(current_membership),
    today: date = Depends(local_today),
    db: Session = Depends(get_db),
):
    """One tap from a recipe card: add what is missing, skipping stock, staples and duplicates."""
    recipe = db.get(Recipe, recipe_id)
    if recipe is None:
        raise HTTPException(status_code=404, detail="No encontramos esa receta.")

    # Expired food counts as missing, exactly as the recipe card shows it (recipes/matcher.py).
    in_stock = {
        i.catalog_item_id for i in pantry_service.list_active(db, household_id, today) if i.expires_on >= today
    }
    on_list = {i.catalog_item_id for i in _open_items(db, household_id)}
    added = []
    for ing in recipe.ingredients:
        if ing.optional or ing.catalog_item.is_staple or ing.catalog_item_id in in_stock | on_list:
            continue
        item = ShoppingListItem(
            household_id=household_id,
            catalog_item_id=ing.catalog_item_id,
            display_name=ing.catalog_item.name,
            quantity=ing.quantity,
            unit=ing.unit,
            origin=ShoppingOrigin.RECIPE,
            recipe_id=recipe.id,
        )
        db.add(item)
        added.append(item)
    if added:
        activity.record(
            db, household_id, membership.user, ActivityKind.SHOPPING_ADDED, recipe.title, detail="recipe", count=len(added)
        )
    db.commit()
    return added


@router.patch("/shopping-list/{item_id}", response_model=ShoppingItemRead)
def update_item(
    item_id: uuid.UUID,
    payload: ShoppingItemUpdate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    item = db.get(ShoppingListItem, item_id)
    if item is None:
        raise HTTPException(status_code=404, detail=LIST_ITEM_NOT_FOUND)
    require_member_of(db, item.household_id, user, not_found=LIST_ITEM_NOT_FOUND)
    if payload.checked and not item.checked:
        activity.record(db, item.household_id, user, ActivityKind.SHOPPING_CHECKED, item.display_name)
    item.checked = payload.checked
    db.commit()
    return item


@router.post("/households/{household_id}/shopping-list/checkout", response_model=list[PantryItemRead])
def checkout(
    household_id: uuid.UUID,
    membership: HouseholdMember = Depends(current_membership),
    today: date = Depends(local_today),
    db: Session = Depends(get_db),
):
    """After shopping: move every checked item into the pantry without re-typing it.

    The items are claimed with one conditional UPDATE, so two members (or two phones replaying their outbox)
    checking out at the same time cannot both move the same item: the second one gets only what is left.
    """
    claimed = db.scalars(
        update(ShoppingListItem)
        .where(
            ShoppingListItem.household_id == household_id,
            ShoppingListItem.checked.is_(True),
            ShoppingListItem.purchased_at.is_(None),
        )
        .values(purchased_at=datetime.now(UTC))
        .returning(ShoppingListItem),
        execution_options={"synchronize_session": False},
    ).all()
    checked = sorted(claimed, key=lambda i: i.created_at)
    catalog = list(db.scalars(select(CatalogItem))) if checked else []
    lines = []
    for item in checked:
        if item.catalog_item_id is not None:
            catalog_item = next((c for c in catalog if c.id == item.catalog_item_id), None)
        else:
            # Items added before names were matched on the way in.
            catalog_item = find_match(item.display_name, catalog)
        lines.append(
            PantryItemCreate(
                display_name=item.display_name,
                catalog_item_id=catalog_item.id if catalog_item else None,
                quantity=item.quantity,
                unit=item.unit,
                location=catalog_item.default_location if catalog_item else "pantry",
                source=CaptureSource.SHOPPING_LIST,
            )
        )
    if checked:
        activity.record(
            db, household_id, membership.user, ActivityKind.SHOPPING_CHECKOUT, checked[0].display_name, count=len(checked)
        )
    created = pantry_service.add_items(db, household_id, lines, today)
    return [pantry_service.to_read(i, today) for i in created]
