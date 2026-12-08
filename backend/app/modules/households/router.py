import uuid

from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.modules.auth.dependencies import get_current_user
from app.modules.auth.models import User
from app.modules.auth.rate_limit import claim_invitation_attempt, client_ip
from app.modules.households import service
from app.modules.households.access import current_household, current_membership
from app.modules.households.models import Household, HouseholdMember
from app.modules.households.schemas import (
    AcceptInvitationRequest,
    HouseholdCreate,
    HouseholdRead,
    InvitationRead,
    MemberRead,
    MembershipRead,
)

router = APIRouter(tags=["households"])


@router.get("/households", response_model=list[MembershipRead])
def list_my_households(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """The signed-in user's households, oldest membership first."""
    return [
        MembershipRead(household_id=m.household_id, household_name=m.household.name, role=m.role)
        for m in service.list_memberships(db, user.id)
    ]


@router.post("/households", response_model=HouseholdRead, status_code=201)
def create_household(
    payload: HouseholdCreate, user: User = Depends(get_current_user), db: Session = Depends(get_db)
) -> Household:
    return service.create_household(db, user, payload.name)


@router.get("/households/{household_id}", response_model=HouseholdRead)
def get_household(household: Household = Depends(current_household)) -> Household:
    return household


@router.get("/households/{household_id}/members", response_model=list[MemberRead])
def list_members(household: Household = Depends(current_household), db: Session = Depends(get_db)):
    return [
        MemberRead(id=m.id, user_id=m.user_id, display_name=m.user.display_name, role=m.role, joined_at=m.created_at)
        for m in service.list_members(db, household.id)
    ]


@router.delete("/households/{household_id}/members/{member_id}", status_code=204)
def remove_member(
    member_id: uuid.UUID,
    membership: HouseholdMember = Depends(current_membership),
    db: Session = Depends(get_db),
) -> Response:
    service.remove_member(db, membership, member_id)
    return Response(status_code=204)


@router.post("/households/{household_id}/invitations", response_model=InvitationRead, status_code=201)
def create_invitation(
    membership: HouseholdMember = Depends(current_membership), db: Session = Depends(get_db)
) -> InvitationRead:
    return service.create_invitation(db, membership)


@router.post("/invitations/accept", response_model=HouseholdRead)
def accept_invitation(
    payload: AcceptInvitationRequest,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Household:
    claim_invitation_attempt(db, user.id, client_ip(request))
    return service.accept_invitation(db, user, payload.code)
