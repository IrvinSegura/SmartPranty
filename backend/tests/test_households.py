"""Household sharing, and the rule that nobody can touch another household's data."""

import uuid
from datetime import UTC, date, datetime, timedelta

from sqlalchemy import update

from app.core.dates import LOCAL_DATE_HEADER
from app.modules.households.claim_orphans import claim_orphans
from app.modules.households.models import Household, HouseholdInvitation
from tests.helpers import create_household, sign_up_headers


def _members(client, household: str, headers) -> list[tuple[str, str]]:
    return [(m["display_name"], m["role"]) for m in client.get(f"/households/{household}/members", headers=headers).json()]


def _invite(client, household: str, headers) -> str:
    response = client.post(f"/households/{household}/invitations", headers=headers)
    assert response.status_code == 201, response.text
    return response.json()["code"]


def _join(client, code: str, headers):
    return client.post("/invitations/accept", json={"code": code}, headers=headers)


def test_creator_is_owner_and_listed(client):
    headers = sign_up_headers(client, name="Ana")
    household = create_household(client, headers, name="Ana's home")

    assert client.get("/households", headers=headers).json() == [
        {"household_id": household, "household_name": "Ana's home", "role": "owner"}
    ]
    assert _members(client, household, headers) == [("Ana", "owner")]


def test_other_households_are_invisible(client):
    ana = sign_up_headers(client, name="Ana")
    beto = sign_up_headers(client, name="Beto")
    household = create_household(client, ana)
    own = create_household(client, beto)
    chicken = client.get("/catalog/search", params={"q": "pechuga"}, headers=ana).json()[0]
    item = client.post(
        f"/households/{household}/pantry",
        json=[{"display_name": "pechuga", "catalog_item_id": chicken["id"], "quantity": 1, "unit": "kg", "location": "fridge"}],
        headers=ana,
    ).json()[0]
    shopping = client.post(f"/households/{household}/shopping-list", json={"display_name": "leche"}, headers=ana).json()
    ana_member = client.get(f"/households/{household}/members", headers=ana).json()[0]["id"]

    # Every route scoped to Ana's household answers 404 to Beto, as if it did not exist.
    for method, path in [
        ("get", f"/households/{household}"),
        ("get", f"/households/{household}/members"),
        ("get", f"/households/{household}/pantry"),
        ("get", f"/households/{household}/pantry/digest"),
        ("get", f"/households/{household}/pantry/digests"),
        ("get", f"/households/{household}/recipes/suggestions"),
        ("get", f"/households/{household}/recipes/{uuid.uuid4()}"),
        ("get", f"/households/{household}/shopping-list"),
        ("post", f"/households/{household}/shopping-list/checkout"),
        ("post", f"/households/{household}/invitations"),
        ("delete", f"/households/{household}/members/{ana_member}"),
    ]:
        assert getattr(client, method)(path, headers=beto).status_code == 404, path
    assert client.post(f"/households/{household}/capture/text", json={"text": "leche"}, headers=beto).status_code == 404
    assert client.post(f"/households/{household}/pantry", json=[], headers=beto).status_code == 404
    # A member id from another household, addressed through Beto's own household.
    assert client.delete(f"/households/{own}/members/{ana_member}", headers=beto).status_code == 404

    # Items addressed by their own id are protected too.
    assert client.patch(f"/pantry/{item['id']}", json={"location": "freezer"}, headers=beto).status_code == 404
    assert client.post(f"/pantry/{item['id']}/consume", json={"kind": "used"}, headers=beto).status_code == 404
    assert client.patch(f"/shopping-list/{shopping['id']}", json={"checked": True}, headers=beto).status_code == 404

    # Nothing changed for Ana.
    after = client.get(f"/households/{household}/pantry", headers=ana).json()
    assert [(i["id"], i["location"], i["status"]) for i in after] == [(item["id"], "fridge", "active")]


def test_invitation_lets_a_second_person_share_the_pantry(client):
    ana = sign_up_headers(client, name="Ana")
    beto = sign_up_headers(client, name="Beto")
    household = create_household(client, ana, name="Home")
    client.post(f"/households/{household}/shopping-list", json={"display_name": "tortillas"}, headers=ana)

    invitation = client.post(f"/households/{household}/invitations", headers=ana).json()
    code = invitation["code"]
    assert len(code) == 9 and code[4] == "-"
    assert invitation["household_name"] == "Home"

    # Typed in lowercase and without the dash, as people do.
    joined = _join(client, code.replace("-", "").lower(), beto)
    assert joined.status_code == 200
    assert joined.json()["id"] == household
    assert _join(client, code, beto).status_code == 200  # accepting again does not duplicate the membership

    assert [i["display_name"] for i in client.get(f"/households/{household}/shopping-list", headers=beto).json()] == [
        "tortillas"
    ]
    assert _members(client, household, ana) == [("Ana", "owner"), ("Beto", "member")]
    assert client.get("/households", headers=beto).json()[0]["role"] == "member"


def test_unknown_or_expired_invitation(client, db):
    ana = sign_up_headers(client)
    beto = sign_up_headers(client)
    household = create_household(client, ana)
    code = _invite(client, household, ana)

    assert _join(client, "ZZZZ-ZZZZ", beto).status_code == 404

    db.execute(update(HouseholdInvitation).values(expires_at=datetime.now(UTC) - timedelta(minutes=1)))
    db.commit()
    assert _join(client, code, beto).status_code == 404
    assert client.get(f"/households/{household}", headers=beto).status_code == 404


def test_a_new_code_replaces_the_previous_one(client):
    ana = sign_up_headers(client)
    beto = sign_up_headers(client)
    household = create_household(client, ana)
    old = _invite(client, household, ana)
    new = _invite(client, household, ana)

    assert _join(client, old, beto).status_code == 404
    assert _join(client, new, beto).status_code == 200


def test_a_removed_member_cannot_rejoin_with_the_old_code(client):
    ana = sign_up_headers(client, name="Ana")
    beto = sign_up_headers(client, name="Beto")
    household = create_household(client, ana)
    code = _invite(client, household, ana)
    _join(client, code, beto)
    beto_member = client.get(f"/households/{household}/members", headers=ana).json()[1]["id"]

    assert client.delete(f"/households/{household}/members/{beto_member}", headers=ana).status_code == 204

    assert _join(client, code, beto).status_code == 404
    assert client.get(f"/households/{household}", headers=beto).status_code == 404


def test_leaving_and_removing_members(client):
    ana = sign_up_headers(client, name="Ana")
    beto = sign_up_headers(client, name="Beto")
    caro = sign_up_headers(client, name="Caro")
    dani = sign_up_headers(client, name="Dani")
    household = create_household(client, ana)
    code = _invite(client, household, ana)
    for headers in (beto, caro, dani):
        _join(client, code, headers)
    members = {m["display_name"]: m["id"] for m in client.get(f"/households/{household}/members", headers=ana).json()}

    # A regular member cannot remove someone else.
    assert client.delete(f"/households/{household}/members/{members['Caro']}", headers=beto).status_code == 403
    # The owner can.
    assert client.delete(f"/households/{household}/members/{members['Caro']}", headers=ana).status_code == 204
    assert client.get(f"/households/{household}", headers=caro).status_code == 404

    # When the owner leaves, the longest-standing remaining member (Beto, not Dani) takes over.
    assert client.delete(f"/households/{household}/members/{members['Ana']}", headers=ana).status_code == 204
    assert _members(client, household, beto) == [("Beto", "owner"), ("Dani", "member")]

    # A member can leave on their own.
    assert client.delete(f"/households/{household}/members/{members['Dani']}", headers=dani).status_code == 204
    # The last member cannot leave: that would orphan the pantry.
    assert client.delete(f"/households/{household}/members/{members['Beto']}", headers=beto).status_code == 409


def test_claim_orphan_households(client, db):
    ana = sign_up_headers(client, email="ana@example.com")
    create_household(client, ana, name="Already owned")
    db.add(Household(name="MVP home"))
    db.commit()

    claimed = claim_orphans(db, "ANA@example.com")

    assert [h.name for h in claimed] == ["MVP home"]
    assert sorted(h["household_name"] for h in client.get("/households", headers=ana).json()) == [
        "Already owned",
        "MVP home",
    ]
    assert claim_orphans(db, "ana@example.com") == []  # nothing left to claim


def test_dates_follow_the_phone_not_the_server(client):
    """Late evening in Mexico is already tomorrow in UTC: "expires today" must use the phone's date."""
    headers = sign_up_headers(client)
    household = create_household(client, headers)
    tomorrow = date.today() + timedelta(days=1)
    client.post(
        f"/households/{household}/pantry",
        json=[{"display_name": "leche", "quantity": 1, "unit": "l", "location": "fridge", "expires_on": str(tomorrow)}],
        headers=headers,
    )

    as_of_tomorrow = {**headers, LOCAL_DATE_HEADER: tomorrow.isoformat()}
    item = client.get(f"/households/{household}/pantry", headers=as_of_tomorrow).json()[0]
    assert (item["urgency"], item["days_left"]) == ("today", 0)
    assert client.get(f"/households/{household}/pantry/digests", headers=as_of_tomorrow).json()[0]["day"] == str(tomorrow)

    # A date more than a day away from UTC cannot be a real phone's "today"; it is ignored.
    far = {**headers, LOCAL_DATE_HEADER: (date.today() + timedelta(days=10)).isoformat()}
    assert client.get(f"/households/{household}/pantry", headers=far).json()[0]["days_left"] in (0, 1, 2)
