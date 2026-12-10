"""Household history: who did what, what the others have not seen, and replays that must not double-count."""

import uuid

from tests.helpers import create_household, sign_up_headers


def _family(client):
    ana = sign_up_headers(client, name="Ana")
    beto = sign_up_headers(client, name="Beto")
    household = create_household(client, ana)
    code = client.post(f"/households/{household}/invitations", headers=ana).json()["code"]
    assert client.post("/invitations/accept", json={"code": code}, headers=beto).status_code == 200
    return household, ana, beto


def _page(client, household, headers, **params):
    response = client.get(f"/households/{household}/activity", params=params, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


def _kinds(page) -> list[tuple[str, str, bool]]:
    return [(e["kind"], e["actor_name"], e["is_mine"]) for e in page["events"]]


def test_members_see_each_others_actions_newest_first(client):
    household, ana, beto = _family(client)
    item = client.post(f"/households/{household}/shopping-list", json={"display_name": "leche"}, headers=beto).json()
    client.patch(f"/shopping-list/{item['id']}", json={"checked": True}, headers=beto)

    page = _page(client, household, ana)
    assert _kinds(page) == [
        ("shopping_checked", "Beto", False),
        ("shopping_added", "Beto", False),
        ("member_joined", "Beto", False),
    ]
    assert page["events"][0]["subject"] == "leche"
    assert page["unread_count"] == 3
    # Beto's own actions are never unread for him.
    assert _page(client, household, beto)["unread_count"] == 0


def test_marking_seen_clears_unread_until_someone_else_acts(client):
    household, ana, beto = _family(client)
    assert client.post(f"/households/{household}/activity/seen", headers=ana).status_code == 204
    assert _page(client, household, ana)["unread_count"] == 0

    client.post(f"/households/{household}/shopping-list", json={"display_name": "tortillas"}, headers=ana)
    assert _page(client, household, ana)["unread_count"] == 0
    client.post(f"/households/{household}/shopping-list", json={"display_name": "huevo"}, headers=beto)
    assert _page(client, household, ana)["unread_count"] == 1


def test_after_and_before_cursors(client):
    household, ana, beto = _family(client)
    for name in ("a", "b", "c"):
        client.post(f"/households/{household}/shopping-list", json={"display_name": name}, headers=beto)

    newest = _page(client, household, ana)["events"]
    assert [e["subject"] for e in newest[:3]] == ["c", "b", "a"]

    assert _page(client, household, ana, after=newest[0]["created_at"])["events"] == []
    since_a = _page(client, household, ana, after=newest[2]["created_at"])["events"]
    assert [e["subject"] for e in since_a] == ["c", "b"]

    first = _page(client, household, ana, limit=2)["events"]
    rest = _page(client, household, ana, limit=2, before=first[-1]["created_at"])["events"]
    assert [e["subject"] for e in first + rest] == ["c", "b", "a", None]  # None: Beto joining


def test_repeated_requests_are_recorded_once(client):
    household, ana, _ = _family(client)
    client_id = str(uuid.uuid4())
    body = {"id": client_id, "display_name": "cebolla"}
    first = client.post(f"/households/{household}/shopping-list", json=body, headers=ana)
    again = client.post(f"/households/{household}/shopping-list", json=body, headers=ana)
    assert first.json()["id"] == again.json()["id"] == client_id
    assert len(client.get(f"/households/{household}/shopping-list", headers=ana).json()) == 1

    for _ in range(2):
        client.patch(f"/shopping-list/{client_id}", json={"checked": True}, headers=ana)

    chicken = client.get("/catalog/search", params={"q": "pechuga"}, headers=ana).json()[0]
    pantry = client.post(
        f"/households/{household}/pantry",
        json=[{"display_name": "pechuga", "catalog_item_id": chicken["id"], "quantity": 1, "unit": "kg", "location": "fridge"}],
        headers=ana,
    ).json()[0]
    assert client.post(f"/pantry/{pantry['id']}/consume", json={"kind": "used"}, headers=ana).status_code == 200
    assert client.post(f"/pantry/{pantry['id']}/consume", json={"kind": "used"}, headers=ana).status_code == 409

    kinds = [e["kind"] for e in _page(client, household, ana)["events"]]
    assert kinds.count("shopping_added") == 1
    assert kinds.count("shopping_checked") == 1
    assert kinds.count("pantry_used") == 1


def test_client_ids_of_another_household_are_refused(client):
    household, ana, _ = _family(client)
    client_id = str(uuid.uuid4())
    client.post(f"/households/{household}/shopping-list", json={"id": client_id, "display_name": "sal"}, headers=ana)
    carla = sign_up_headers(client, name="Carla")
    own = create_household(client, carla)
    response = client.post(f"/households/{own}/shopping-list", json={"id": client_id, "display_name": "sal"}, headers=carla)
    assert response.status_code == 409
    # Ana's item is untouched and Carla's list is still empty.
    assert client.get(f"/households/{own}/shopping-list", headers=carla).json() == []


def test_bulk_actions_and_membership_changes(client):
    household, ana, beto = _family(client)
    recipes = client.get(f"/households/{household}/recipes/suggestions", params={"max_missing": 5}, headers=ana).json()
    target = next(r for r in recipes if r["missing"])
    added = client.post(f"/households/{household}/shopping-list/from-recipe/{target['recipe_id']}", headers=ana).json()
    for line in added:
        client.patch(f"/shopping-list/{line['id']}", json={"checked": True}, headers=ana)
    client.post(f"/households/{household}/shopping-list/checkout", headers=ana)
    beto_member = next(
        m for m in client.get(f"/households/{household}/members", headers=ana).json() if m["display_name"] == "Beto"
    )
    client.delete(f"/households/{household}/members/{beto_member['id']}", headers=ana)

    events = _page(client, household, ana)["events"]
    assert events[0]["kind"] == "member_removed" and events[0]["subject"] == "Beto"
    assert events[1]["kind"] == "shopping_checkout" and events[1]["count"] == len(added)
    bulk = next(e for e in events if e["detail"] == "recipe")
    assert bulk["subject"] == target["title"] and bulk["count"] == len(added)
    # Beto is out: the history is no longer his to read.
    assert client.get(f"/households/{household}/activity", headers=beto).status_code == 404
