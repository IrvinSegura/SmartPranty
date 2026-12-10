"""Authorization: a user can only see and change data of households they belong to."""

import uuid

from fastapi import Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.modules.auth.dependencies import get_current_user
from app.modules.auth.models import User
from app.modules.households.models import Household, HouseholdMember


def find_membership(db: Session, household_id: uuid.UUID, user_id: uuid.UUID) -> HouseholdMember | None:
    return db.scalar(
        select(HouseholdMember).where(HouseholdMember.household_id == household_id, HouseholdMember.user_id == user_id)
    )


def require_membership(db: Session, household_id: uuid.UUID, user: User) -> HouseholdMember:
    """404 (not 403) for someone else's household, so ids of other households cannot be probed."""
    membership = find_membership(db, household_id, user.id)
    if membership is None:
        raise HTTPException(status_code=404, detail="No encontramos ese hogar o ya no eres miembro.")
    return membership


def require_member_of(db: Session, household_id: uuid.UUID, user: User, not_found: str) -> None:
    """For routes addressed by item id: hide items of other households behind the item's own 404."""
    if find_membership(db, household_id, user.id) is None:
        raise HTTPException(status_code=404, detail=not_found)


def current_membership(
    household_id: uuid.UUID, user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> HouseholdMember:
    """Dependency for every /households/{household_id}/... route."""
    return require_membership(db, household_id, user)


def current_household(membership: HouseholdMember = Depends(current_membership)) -> Household:
    return membership.household
