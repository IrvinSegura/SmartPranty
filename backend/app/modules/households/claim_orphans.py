"""Gives an account ownership of every household with no members.

Households created before sign-in existed (MVP) have no members, so nobody can open them.
Run once after creating your account to recover that data:

    python -m app.modules.households.claim_orphans you@example.com
"""

import argparse
import sys

from sqlalchemy import exists, select
from sqlalchemy.orm import Session

from app.core.database import SessionLocal
from app.modules.auth.models import User
from app.modules.households.models import Household, HouseholdMember, MemberRole


def claim_orphans(db: Session, email: str) -> list[Household]:
    user = db.scalar(select(User).where(User.email == email.strip().lower()))
    if user is None:
        raise LookupError(f"No account with email {email!r}. Sign up in the app first.")
    orphans = list(
        db.scalars(
            select(Household)
            .where(~exists().where(HouseholdMember.household_id == Household.id))
            .order_by(Household.created_at)
        )
    )
    for household in orphans:
        db.add(HouseholdMember(household_id=household.id, user_id=user.id, role=MemberRole.OWNER))
    db.commit()
    return orphans


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("email", help="email of the account that becomes owner")
    args = parser.parse_args()
    with SessionLocal() as db:
        try:
            claimed = claim_orphans(db, args.email)
        except LookupError as exc:
            print(exc, file=sys.stderr)
            return 1
    if claimed:
        print(f"Claimed {len(claimed)} household(s): {', '.join(h.name for h in claimed)}")
    else:
        print("No orphan households.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
