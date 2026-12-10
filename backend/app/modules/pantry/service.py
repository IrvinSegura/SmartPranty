import uuid
from datetime import date
from decimal import Decimal

from fastapi import HTTPException
from sqlalchemy import select, update
from sqlalchemy.orm import Session, selectinload

from app.core.config import settings
from app.modules.barcodes import service as barcodes
from app.modules.catalog.models import CatalogItem, StorageLocation
from app.modules.catalog.units import convert_quantity
from app.modules.pantry.expiry import Urgency, estimate_expiry, shelf_life_days_for, urgency
from app.modules.pantry.models import ConsumptionEvent, ConsumptionKind, ItemStatus, PantryItem, StockLevel
from app.modules.pantry.schemas import (
    DigestRead,
    PantryItemCreate,
    PantryItemRead,
    PantryItemUpdate,
    PantryStatsRead,
)

ITEM_NOT_FOUND = "Ese producto ya no está en la despensa."
# Used up or thrown away, maybe by another member or by a change replayed from the offline queue.
ITEM_NOT_ACTIVE = "Ese producto ya se usó o se tiró."


def to_read(item: PantryItem, today: date) -> PantryItemRead:
    return PantryItemRead.model_validate(
        {
            **{c: getattr(item, c) for c in PantryItemRead.model_fields if hasattr(item, c)},
            "urgency": urgency(item.expires_on, today, settings.soon_threshold_days),
            "days_left": (item.expires_on - today).days,
            "soon_threshold_days": settings.soon_threshold_days,
            "shelf_life_days": {loc: shelf_life_days_for(item.catalog_item, loc) for loc in StorageLocation},
        }
    )


def list_active(
    db: Session,
    household_id: uuid.UUID,
    today: date,
    location: StorageLocation | None = None,
    *,
    with_catalog: bool = False,
) -> list[PantryItem]:
    """Active items, soonest to expire first: that ordering is the main screen."""
    stmt = select(PantryItem).where(
        PantryItem.household_id == household_id, PantryItem.status == ItemStatus.ACTIVE
    )
    if location is not None:
        stmt = stmt.where(PantryItem.location == location)
    if with_catalog:
        # The catalog rows in one extra query, for each item's shelf life in to_read().
        stmt = stmt.options(selectinload(PantryItem.catalog_item))
    return list(db.scalars(stmt.order_by(PantryItem.expires_on, PantryItem.display_name)))


def add_items(
    db: Session, household_id: uuid.UUID, payload: list[PantryItemCreate], today: date
) -> list[PantryItem]:
    created = []
    # Every catalog row the lines point to, in one query instead of one per line (a receipt has dozens).
    catalog_ids = {line.catalog_item_id for line in payload if line.catalog_item_id}
    catalog = {c.id: c for c in db.scalars(select(CatalogItem).where(CatalogItem.id.in_(catalog_ids)))} if catalog_ids else {}
    for line in payload:
        catalog_item = catalog.get(line.catalog_item_id) if line.catalog_item_id else None
        if line.catalog_item_id and catalog_item is None:
            db.rollback()
            raise HTTPException(status_code=422, detail=f"{line.display_name}: no está en el catálogo.")
        item = PantryItem(
            household_id=household_id,
            catalog_item_id=line.catalog_item_id,
            catalog_item=catalog_item,
            display_name=line.display_name,
            quantity=line.quantity,
            unit=line.unit,
            level=line.level,
            location=line.location,
            expires_on=line.expires_on or estimate_expiry(catalog_item, line.location, today),
            source=line.source,
        )
        db.add(item)
        created.append(item)
    # One row per code even if the same product was scanned twice; the last line wins.
    for code, line in {line.barcode: line for line in payload if line.barcode}.items():
        barcodes.remember(db, household_id, code, line)
    db.commit()
    return created


def get_item(db: Session, item_id: uuid.UUID, *, for_update: bool = False) -> PantryItem:
    """`for_update` locks the row until commit, so an edit and a consume by another member never interleave."""
    item = db.get(PantryItem, item_id, with_for_update=for_update)
    if item is None:
        raise HTTPException(status_code=404, detail=ITEM_NOT_FOUND)
    return item


_NON_NULLABLE_FIELDS = ("display_name", "quantity", "unit", "location", "expires_on")


def update_item(db: Session, item: PantryItem, changes: PantryItemUpdate, today: date) -> PantryItem:
    data = changes.model_dump(exclude_unset=True)
    if item.status != ItemStatus.ACTIVE:
        # Used or thrown away (maybe by another member, maybe from a replayed offline change): nothing to edit.
        raise HTTPException(status_code=409, detail=ITEM_NOT_ACTIVE)
    # `level` may be cleared; the others are NOT NULL, so an explicit null is a client error, not a 500.
    if nulls := [f for f in _NON_NULLABLE_FIELDS if f in data and data[f] is None]:
        raise HTTPException(status_code=422, detail=f"Estos campos no pueden ir vacíos: {', '.join(nulls)}.")
    moved = "location" in data and data["location"] != item.location
    for field, value in data.items():
        setattr(item, field, value)
    # Moving chicken to the freezer should extend its life without the user editing the date.
    if moved and "expires_on" not in data:
        item.expires_on = estimate_expiry(item.catalog_item, item.location, today)
    db.commit()
    return item


def claim_consumption(db: Session, item: PantryItem, kind: ConsumptionKind) -> None:
    """Marks the item used/discarded only if it is still active, in one conditional UPDATE.

    Two members (or two replayed outboxes) consuming the same item at once: exactly one wins and the other gets
    409, so the history and the monthly stats never count it twice. Not committed here: the caller records the
    activity and the consumption event in the same transaction.
    """
    status = ItemStatus.USED if kind == ConsumptionKind.USED else ItemStatus.DISCARDED
    result = db.execute(
        update(PantryItem)
        .where(PantryItem.id == item.id, PantryItem.status == ItemStatus.ACTIVE)
        .values(status=status)
        .execution_options(synchronize_session=False)
    )
    if result.rowcount == 0:
        db.rollback()
        raise HTTPException(status_code=409, detail=ITEM_NOT_ACTIVE)
    item.status = status


def consume_item(db: Session, item: PantryItem, kind: ConsumptionKind, today: date) -> PantryItem:
    """Saves the consumption of an item already claimed with claim_consumption()."""
    db.add(ConsumptionEvent(pantry_item_id=item.id, kind=kind, consumed_on=today))
    db.commit()
    return item


# What is left of an item tracked by level rather than by quantity.
_LEVEL_SHARE = {StockLevel.FULL: Decimal(1), StockLevel.HALF: Decimal("0.5"), StockLevel.LOW: Decimal("0.25")}


def estimated_value(item: PantryItem, catalog_item: CatalogItem | None) -> Decimal | None:
    """Rough price of the item from the catalog's reference price, or None when it cannot be priced."""
    if catalog_item is None or catalog_item.reference_price is None:
        return None
    quantity = convert_quantity(Decimal(item.quantity), item.unit, catalog_item.default_unit)
    if quantity is None:
        return None
    share = _LEVEL_SHARE.get(item.level, Decimal(1))
    return quantity * Decimal(catalog_item.reference_price) * share


def next_month(month_start: date) -> date:
    return date(month_start.year + month_start.month // 12, month_start.month % 12 + 1, 1)


def month_stats(db: Session, household_id: uuid.UUID, month_start: date, soon_threshold_days: int) -> PantryStatsRead:
    rows = db.execute(
        select(ConsumptionEvent, PantryItem, CatalogItem)
        .join(PantryItem, ConsumptionEvent.pantry_item_id == PantryItem.id)
        .outerjoin(CatalogItem, PantryItem.catalog_item_id == CatalogItem.id)
        .where(
            PantryItem.household_id == household_id,
            ConsumptionEvent.consumed_on >= month_start,
            ConsumptionEvent.consumed_on < next_month(month_start),
        )
    ).all()
    used = rescued = discarded = unpriced = 0
    rescued_value = discarded_value = Decimal(0)
    for event, item, catalog_item in rows:
        if event.kind == ConsumptionKind.USED:
            used += 1
            if (item.expires_on - event.consumed_on).days > soon_threshold_days:
                continue
            rescued += 1
        else:
            discarded += 1
        value = estimated_value(item, catalog_item)
        if value is None:
            unpriced += 1
        elif event.kind == ConsumptionKind.USED:
            rescued_value += value
        else:
            discarded_value += value
    cents = Decimal("0.01")
    return PantryStatsRead(
        month=month_start.strftime("%Y-%m"),
        used_count=used,
        rescued_count=rescued,
        rescued_value=rescued_value.quantize(cents),
        discarded_count=discarded,
        discarded_value=discarded_value.quantize(cents),
        unpriced_count=unpriced,
    )


def build_digest(items: list[PantryItem], today: date, soon_threshold_days: int) -> DigestRead | None:
    """One daily message instead of one notification per item, to avoid notification fatigue."""
    urgent = [
        item
        for item in items
        if urgency(item.expires_on, today, soon_threshold_days) in (Urgency.TODAY, Urgency.SOON)
    ]
    if not urgent:
        return None
    urgent.sort(key=lambda item: item.expires_on)
    names = [item.display_name for item in urgent]
    shown = ", ".join(names[:3]) + (f" y {len(names) - 3} más" if len(names) > 3 else "")
    return DigestRead(
        title="Aprovecha antes de que caduque",
        body=f"Pronto caducan: {shown}. Toca para ver qué cocinar.",
        item_ids=[item.id for item in urgent],
    )
