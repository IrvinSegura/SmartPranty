"""Unit conversion between the units the app uses (kg, g, l, ml; pieces and packages do not convert)."""

from decimal import Decimal

# Units that convert into each other, as (base unit, size of one unit in the base).
_UNIT_BASE = {
    "g": ("kg", Decimal("0.001")),
    "kg": ("kg", Decimal(1)),
    "ml": ("l", Decimal("0.001")),
    "l": ("l", Decimal(1)),
}


def convert_quantity(quantity: Decimal, unit: str, target_unit: str) -> Decimal | None:
    """500 g in kg is 0.5; units that do not convert (pieza -> kg) give None."""
    if unit == target_unit:
        return quantity
    source, target = _UNIT_BASE.get(unit), _UNIT_BASE.get(target_unit)
    if source is None or target is None or source[0] != target[0]:
        return None
    return quantity * source[1] / target[1]


def is_measured(unit: str) -> bool:
    """kg, g, l and ml can be bought in any amount; pieces, packages and bunches are bought whole."""
    return unit in _UNIT_BASE
