"""Household membership rules: who belongs, who administers, and how people join and leave."""

import re
import secrets
import uuid
from datetime import timedelta

from fastapi import HTTPException
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.dates import as_utc, utc_now
from app.modules.activity import service as activity
from app.modules.activity.models import ActivityKind
from app.modules.auth.models import User
from app.modules.households.models import Household, HouseholdInvitation, HouseholdMember, MemberRole
from app.modules.households.schemas import InvitationRead

# No 0/O or 1/I/L, so a code read aloud or typed from a chat message is not misread.
CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
CODE_LENGTH = 8


def format_code(code: str) -> str:
    return f"{code[:4]}-{code[4:]}"


def normalize_code(raw: str) -> str:
    """Accepts "k7pq-9xma", "K7PQ 9XMA" or "K7PQ9XMA"."""
    return re.sub(r"[^A-Z0-9]", "", raw.upper())


def list_memberships(db: Session, user_id: uuid.UUID) -> list[HouseholdMember]:
    return list(
        db.scalars(
            select(HouseholdMember).where(HouseholdMember.user_id == user_id).order_by(HouseholdMember.created_at)
        )
    )


def create_household(db: Session, user: User, name: str) -> Household:
    household = Household(name=name)
    db.add(household)
    db.flush()
    db.add(HouseholdMember(household_id=household.id, user_id=user.id, role=MemberRole.OWNER))
    db.commit()
    return household


def list_members(db: Session, household_id: uuid.UUID) -> list[HouseholdMember]:
    return list(
        db.scalars(
            select(HouseholdMember)
            .where(HouseholdMember.household_id == household_id)
            .order_by(HouseholdMember.created_at, HouseholdMember.id)
        )
    )


def remove_member(db: Session, me: HouseholdMember, member_id: uuid.UUID) -> None:
    """Anyone can leave; only the owner removes others. The last member cannot leave (it would orphan the data)."""
    # Serialize every leave/remove of this household: two at once could otherwise each see the other one
    # still there and leave the household with no members, or promote someone who is leaving too.
    db.execute(select(Household.id).where(Household.id == me.household_id).with_for_update())
    members = list(
        db.scalars(
            select(HouseholdMember)
            .where(HouseholdMember.household_id == me.household_id)
            .order_by(HouseholdMember.created_at, HouseholdMember.id)
            .execution_options(populate_existing=True)  # re-read: rows may have changed while we waited
        )
    )
    current = next((m for m in members if m.id == me.id), None)
    target = next((m for m in members if m.id == member_id), None)
    if current is None or target is None:
        raise HTTPException(status_code=404, detail="Esa persona ya no es miembro del hogar.")
    removing_someone_else = target.id != current.id
    if removing_someone_else and current.role != MemberRole.OWNER:
        raise HTTPException(status_code=403, detail="Solo quien administra el hogar puede quitar miembros.")

    others = [m for m in members if m.id != target.id]
    if not others:
        raise HTTPException(status_code=409, detail="Eres el único miembro: invita a alguien antes de salir.")
    if target.role == MemberRole.OWNER and not any(m.role == MemberRole.OWNER for m in others):
        others[0].role = MemberRole.OWNER  # the longest-standing member takes over
    if removing_someone_else:
        # Otherwise the removed person could rejoin at once with the code they used to get in.
        db.execute(delete(HouseholdInvitation).where(HouseholdInvitation.household_id == me.household_id))
        activity.record(db, me.household_id, current.user, ActivityKind.MEMBER_REMOVED, target.user.display_name)
    else:
        activity.record(db, me.household_id, current.user, ActivityKind.MEMBER_LEFT)
    db.delete(target)
    db.commit()


def create_invitation(db: Session, me: HouseholdMember) -> InvitationRead:
    """One active code per household: a new code replaces the previous ones (and drops expired ones)."""
    expires_at = utc_now() + timedelta(hours=settings.invitation_ttl_hours)
    db.execute(delete(HouseholdInvitation).where(HouseholdInvitation.household_id == me.household_id))
    for _ in range(5):  # a collision in 31^8 codes is very unlikely; retry instead of failing
        code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(CODE_LENGTH))
        try:
            with db.begin_nested():  # flushed on exit; a duplicate code rolls back only this savepoint
                db.add(
                    HouseholdInvitation(
                        household_id=me.household_id, created_by_user_id=me.user_id, code=code, expires_at=expires_at
                    )
                )
        except IntegrityError:
            continue
        db.commit()
        return InvitationRead(code=format_code(code), expires_at=expires_at, household_name=me.household.name)
    db.rollback()
    raise HTTPException(status_code=503, detail="No se pudo generar el código. Intenta de nuevo.")


def accept_invitation(db: Session, user: User, raw_code: str) -> Household:
    invitation = db.scalar(select(HouseholdInvitation).where(HouseholdInvitation.code == normalize_code(raw_code)))
    if invitation is None or as_utc(invitation.expires_at) <= utc_now():
        raise HTTPException(status_code=404, detail="El código no es válido o ya venció. Pide uno nuevo.")
    household = invitation.household
    already = db.scalar(
        select(HouseholdMember.id).where(
            HouseholdMember.household_id == household.id, HouseholdMember.user_id == user.id
        )
    )
    if already is None:  # joining twice is a no-op
        db.add(HouseholdMember(household_id=household.id, user_id=user.id, role=MemberRole.MEMBER))
        activity.record(db, household.id, user, ActivityKind.MEMBER_JOINED)
        try:
            db.commit()
        except IntegrityError:  # the same person accepted twice at once: already a member
            db.rollback()
    return household
