"""Accounts, device sessions and sign-in / sign-up throttling."""

import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select, update

from app.core.config import settings
from app.modules.auth import service as auth_service
from app.modules.auth.models import AttemptKind, AuthAttempt, AuthSession
from app.modules.auth.security import hash_password, verify_password
from tests.helpers import create_household, sign_up_headers


def _login(client, email: str, password: str):
    return client.post("/auth/login", json={"email": email, "password": password})


def test_password_hash_round_trip():
    stored = hash_password("secret-123")
    assert stored.startswith("scrypt$")
    assert verify_password("secret-123", stored)
    assert not verify_password("secret-124", stored)
    assert not verify_password("secret-123", "garbage")


def test_register_login_logout(client):
    created = client.post(
        "/auth/register", json={"email": " Ana@Example.com ", "password": "secret-123", "display_name": " Ana "}
    )
    assert created.status_code == 201
    assert created.json()["user"] == {"id": created.json()["user"]["id"], "email": "ana@example.com", "display_name": "Ana"}

    duplicate = client.post(
        "/auth/register", json={"email": "ANA@example.com", "password": "other-pass-1", "display_name": "Ana"}
    )
    assert duplicate.status_code == 409

    assert _login(client, "ana@example.com", "wrong-password").status_code == 401
    assert _login(client, "nobody@example.com", "x").status_code == 401

    login = _login(client, "ana@example.com", "secret-123")
    assert login.status_code == 200
    headers = {"Authorization": f"Bearer {login.json()['token']}"}
    assert client.get("/auth/me", headers=headers).json()["email"] == "ana@example.com"

    assert client.post("/auth/logout", headers=headers).status_code == 204
    assert client.get("/auth/me", headers=headers).status_code == 401
    assert client.post("/auth/logout").status_code == 401


def test_short_password_is_rejected(client):
    response = client.post("/auth/register", json={"email": "a@example.com", "password": "short", "display_name": "A"})
    assert response.status_code == 422


def test_routes_require_a_session(client):
    household = create_household(client, sign_up_headers(client))

    assert client.get("/households").status_code == 401
    assert client.post("/households", json={"name": "Home"}).status_code == 401
    assert client.get(f"/households/{household}/pantry").status_code == 401
    assert client.get("/catalog/search", params={"q": "leche"}).status_code == 401
    assert client.get(f"/households/{household}/recipes/{uuid.uuid4()}").status_code == 401
    bad = {"Authorization": "Bearer not-a-real-token"}
    assert client.get(f"/households/{household}/pantry", headers=bad).status_code == 401


def test_expired_session_is_rejected(client, db):
    headers = sign_up_headers(client)
    db.execute(update(AuthSession).values(expires_at=datetime.now(UTC) - timedelta(minutes=1)))
    db.commit()
    assert client.get("/auth/me", headers=headers).status_code == 401


def test_new_session_prunes_the_users_expired_ones(client, db):
    sign_up_headers(client, email="ana@example.com", password="secret-123")
    db.execute(update(AuthSession).values(expires_at=datetime.now(UTC) - timedelta(days=1)))
    db.commit()

    assert _login(client, "ana@example.com", "secret-123").status_code == 200

    assert db.scalar(select(func.count()).select_from(AuthSession)) == 1


def test_login_locks_after_repeated_failures(client, db):
    sign_up_headers(client, email="ana@example.com", password="secret-123")
    for _ in range(5):
        assert _login(client, "ana@example.com", "wrong-password").status_code == 401

    # Locked: even the right password is refused until the window passes.
    locked = _login(client, "ANA@example.com", "secret-123")
    assert locked.status_code == 429
    assert 0 < int(locked.headers["Retry-After"]) <= 15 * 60

    db.execute(update(AuthAttempt).values(created_at=datetime.now(UTC) - timedelta(minutes=16)))
    db.commit()
    assert _login(client, "ana@example.com", "secret-123").status_code == 200


def test_successful_login_resets_the_counter(client):
    sign_up_headers(client, email="ana@example.com", password="secret-123")
    for _ in range(4):
        _login(client, "ana@example.com", "wrong-password")
    assert _login(client, "ana@example.com", "secret-123").status_code == 200
    for _ in range(4):
        assert _login(client, "ana@example.com", "wrong-password").status_code == 401
    assert _login(client, "ana@example.com", "secret-123").status_code == 200


def test_one_ip_cannot_sweep_many_accounts(client, monkeypatch):
    monkeypatch.setattr(settings, "login_max_failures_per_ip", 3)
    sign_up_headers(client, email="ana@example.com", password="secret-123")
    for i in range(3):
        assert _login(client, f"nobody{i}@example.com", "x").status_code == 401
    assert _login(client, "ana@example.com", "secret-123").status_code == 429


def test_attempt_is_saved_before_the_password_is_checked(client, session_factory, monkeypatch):
    """Parallel requests must see each other's attempts, so the row has to be committed before the slow hash."""
    sign_up_headers(client, email="ana@example.com", password="secret-123")
    seen: list[int] = []

    def spy_verify(password: str, stored: str) -> bool:
        with session_factory() as other_connection:
            seen.append(
                other_connection.scalar(
                    select(func.count()).select_from(AuthAttempt).where(AuthAttempt.kind == AttemptKind.LOGIN)
                )
            )
        return False

    monkeypatch.setattr(auth_service, "verify_password", spy_verify)
    _login(client, "ana@example.com", "anything")
    assert seen == [1]


def test_sign_ups_per_ip_are_limited(client, monkeypatch):
    monkeypatch.setattr(settings, "register_max_per_ip", 2)
    sign_up_headers(client)
    sign_up_headers(client)
    third = client.post("/auth/register", json={"email": "c@example.com", "password": "secret-123", "display_name": "C"})
    assert third.status_code == 429
    assert "Retry-After" in third.headers
