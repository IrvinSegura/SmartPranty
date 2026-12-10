"""Regressions found in the full-app review: concurrency guards, input limits, throttles and planner fallbacks."""

import threading
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from types import SimpleNamespace

import anthropic
import httpx
import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine, func, select, text
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import sessionmaker

from app.core.config import settings
from app.core.database import release_connection
from app.modules.activity.models import ActivityEvent
from app.modules.catalog.models import CatalogItem
from app.modules.auth.models import AttemptKind, AuthAttempt
from app.modules.auth import rate_limit
from app.modules.auth.rate_limit import CAPTURE_RUNNING_MAX_AGE, client_ip, finish_capture, start_capture
from app.modules.capture import parser as parser_module
from app.modules.capture.router import MAX_IMAGE_BYTES
from app.modules.capture.schemas import Extraction, ExtractedItem
from app.modules.pantry.models import ConsumptionEvent, PantryItem
from app.modules.planner.engine import generate
from tests.helpers import create_household, sign_up_headers
from tests.test_planner import CHICKEN, CREAM, MONDAY, SALT, SPINACH, ing, recipe, titles


def _household(client):
    headers = sign_up_headers(client)
    return headers, create_household(client, headers)


def _add(client, headers, household, **line):
    body = {"display_name": "leche", "quantity": 1, "unit": "l", "location": "fridge", **line}
    response = client.post(f"/households/{household}/pantry", json=[body], headers=headers)
    assert response.status_code == 201, response.text
    return response.json()[0]


def test_checkout_twice_moves_each_item_once(client, db):
    headers, household = _household(client)
    item = client.post(
        f"/households/{household}/shopping-list", json={"display_name": "leche", "unit": "l"}, headers=headers
    ).json()
    client.patch(f"/shopping-list/{item['id']}", json={"checked": True}, headers=headers)

    first = client.post(f"/households/{household}/shopping-list/checkout", headers=headers).json()
    replay = client.post(f"/households/{household}/shopping-list/checkout", headers=headers).json()

    assert [i["display_name"] for i in first] == ["leche"]
    assert replay == []
    count = db.scalar(select(func.count()).select_from(PantryItem).where(PantryItem.household_id == uuid.UUID(household)))
    assert count == 1


def test_consuming_twice_records_one_event_and_one_history_entry(client, db):
    headers, household = _household(client)
    item = _add(client, headers, household)

    assert client.post(f"/pantry/{item['id']}/consume", json={"kind": "used"}, headers=headers).status_code == 200
    assert client.post(f"/pantry/{item['id']}/consume", json={"kind": "discarded"}, headers=headers).status_code == 409

    events = db.scalar(select(func.count()).select_from(ConsumptionEvent).where(ConsumptionEvent.pantry_item_id == uuid.UUID(item["id"])))
    history = db.scalar(
        select(func.count())
        .select_from(ActivityEvent)
        .where(ActivityEvent.household_id == uuid.UUID(household), ActivityEvent.subject == "leche")
    )
    assert events == 1
    assert history == 2  # added + used, not a second "discarded"


@pytest.mark.parametrize("field", ["quantity", "location", "expires_on"])
def test_patch_with_explicit_null_is_a_client_error(client, field):
    headers, household = _household(client)
    item = _add(client, headers, household)
    response = client.patch(f"/pantry/{item['id']}", json={field: None}, headers=headers)
    assert response.status_code == 422


def test_unknown_catalog_item_and_oversized_values_are_rejected(client):
    headers, household = _household(client)
    unknown = str(uuid.uuid4())
    pantry = f"/households/{household}/pantry"
    line = {"display_name": "x", "quantity": 1, "unit": "l", "location": "fridge"}

    assert client.post(pantry, json=[{**line, "catalog_item_id": unknown}], headers=headers).status_code == 422
    assert client.post(pantry, json=[{**line, "unit": "u" * 21}], headers=headers).status_code == 422
    assert client.post(pantry, json=[{**line, "quantity": 10**8}], headers=headers).status_code == 422
    assert client.post(pantry, json=[line] * 201, headers=headers).status_code == 422
    shopping = client.post(
        f"/households/{household}/shopping-list",
        json={"display_name": "x", "catalog_item_id": unknown},
        headers=headers,
    )
    assert shopping.status_code == 422


def test_invitation_codes_are_throttled(client, monkeypatch):
    monkeypatch.setattr(settings, "invitation_max_attempts_per_user", 3)
    headers = sign_up_headers(client)
    statuses = [
        client.post("/invitations/accept", json={"code": "AAAA-AAAA"}, headers=headers).status_code for _ in range(4)
    ]
    assert statuses[-1] == 429
    assert 429 not in statuses[:3]


def test_ai_captures_have_a_daily_quota(client, fake_messages, monkeypatch):
    monkeypatch.setattr(settings, "capture_max_per_user_per_day", 2)
    fake_messages.next_output = Extraction(items=[ExtractedItem(name="leche", quantity=0, unit="l", location="fridge")])
    headers, household = _household(client)
    url = f"/households/{household}/capture/text"

    first = client.post(url, json={"text": "leche"}, headers=headers)
    assert first.status_code == 200
    assert first.json()["items"][0]["quantity"] == 1  # a "0 l" line becomes 1 so saving does not fail
    assert client.post(url, json={"text": "leche"}, headers=headers).status_code == 200
    assert client.post(url, json={"text": "leche"}, headers=headers).status_code == 429


_API_REQUEST = httpx.Request("POST", "https://api.anthropic.com/v1/messages")


def _status(error_cls, status: int, retry_after: str | None = None):
    headers = {"retry-after": retry_after} if retry_after is not None else {}
    response = httpx.Response(status, request=_API_REQUEST, headers=headers)
    return lambda: error_cls("error", response=response, body=None)


@pytest.mark.parametrize(
    ("make_error", "billed", "attempts"),
    [
        # The API answered with an error before generating anything: free, and worth one more try.
        (_status(anthropic.InternalServerError, 529), False, 2),
        (_status(anthropic.InternalServerError, 500), False, 2),
        (_status(anthropic.APIStatusError, 408), False, 2),
        (_status(anthropic.ConflictError, 409), False, 2),
        # A 429 is retried only when the API says it can be soon (the tests wait 0 s, see conftest.py).
        (_status(anthropic.RateLimitError, 429, retry_after="0"), False, 2),
        (_status(anthropic.RateLimitError, 429, retry_after="30"), False, 1),
        (_status(anthropic.RateLimitError, 429), False, 1),
        # A request the API rejects (e.g. an image over its size limit) is free, but trying again will not help.
        (_status(anthropic.BadRequestError, 400), False, 1),
        # The answer may have been generated (and billed) before the connection failed: counted, never retried.
        (lambda: anthropic.APITimeoutError(request=_API_REQUEST), True, 1),
        (lambda: anthropic.APIConnectionError(request=_API_REQUEST), True, 1),
        # Claude answered, but nothing usable came back.
        (None, True, 1),
    ],
)
def test_only_ai_calls_that_cost_nothing_give_the_quota_back(client, fake_messages, monkeypatch, make_error, billed, attempts):
    monkeypatch.setattr(settings, "capture_max_per_user_per_day", 1)
    headers, household = _household(client)
    url = f"/households/{household}/capture/text"
    reachable = fake_messages.parse
    calls = []

    def failing(**kwargs):
        calls.append(kwargs)
        if make_error is None:
            return reachable(**kwargs)  # next_output is None: an answer with nothing usable in it
        raise make_error()

    monkeypatch.setattr(fake_messages, "parse", failing)
    assert client.post(url, json={"text": "leche"}, headers=headers).status_code == 502
    assert len(calls) == attempts

    monkeypatch.setattr(fake_messages, "parse", reachable)
    fake_messages.next_output = Extraction(items=[ExtractedItem(name="leche", quantity=1, unit="l", location="fridge")])
    assert client.post(url, json={"text": "leche"}, headers=headers).status_code == (429 if billed else 200)


def test_a_retry_that_succeeds_counts_once(client, fake_messages, monkeypatch):
    monkeypatch.setattr(settings, "capture_max_per_user_per_day", 1)
    headers, household = _household(client)
    url = f"/households/{household}/capture/text"
    fake_messages.next_output = Extraction(items=[ExtractedItem(name="leche", quantity=1, unit="l", location="fridge")])
    reachable = fake_messages.parse
    overloaded = _status(anthropic.InternalServerError, 529)
    calls = []

    def overloaded_once(**kwargs):
        calls.append(kwargs)
        if len(calls) == 1:
            raise overloaded()
        return reachable(**kwargs)

    monkeypatch.setattr(fake_messages, "parse", overloaded_once)
    assert client.post(url, json={"text": "leche"}, headers=headers).status_code == 200
    assert len(calls) == 2
    assert client.post(url, json={"text": "leche"}, headers=headers).status_code == 429


def test_an_error_then_a_timeout_on_the_retry_counts(client, fake_messages, monkeypatch):
    monkeypatch.setattr(settings, "capture_max_per_user_per_day", 1)
    headers, household = _household(client)
    url = f"/households/{household}/capture/text"
    errors = iter([_status(anthropic.InternalServerError, 529)(), anthropic.APITimeoutError(request=_API_REQUEST)])

    def failing(**kwargs):
        raise next(errors)

    reachable = fake_messages.parse
    monkeypatch.setattr(fake_messages, "parse", failing)
    assert client.post(url, json={"text": "leche"}, headers=headers).status_code == 502
    monkeypatch.setattr(fake_messages, "parse", reachable)
    assert client.post(url, json={"text": "leche"}, headers=headers).status_code == 429


def test_a_slow_error_is_not_retried(client, fake_messages, monkeypatch):
    monkeypatch.setattr(parser_module, "RETRY_MAX_ELAPSED_SECONDS", -1)  # every call counts as slow
    headers, household = _household(client)
    calls = []

    def overloaded(**kwargs):
        calls.append(kwargs)
        raise _status(anthropic.InternalServerError, 529)()

    monkeypatch.setattr(fake_messages, "parse", overloaded)
    assert client.post(f"/households/{household}/capture/text", json={"text": "leche"}, headers=headers).status_code == 502
    assert len(calls) == 1


def test_captures_running_at_once_are_capped_across_processes(monkeypatch, session_factory):
    monkeypatch.setattr(settings, "capture_max_in_flight", 2)
    monkeypatch.setattr(settings, "capture_max_in_flight_per_user", 1)
    monkeypatch.setattr(settings, "capture_max_in_flight_per_ip", 1)
    # Two sessions stand in for two API processes: they only share the database.
    first, second = session_factory(), session_factory()
    ana, beto, carla = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()

    def refused(db, user, ip) -> int:
        with pytest.raises(HTTPException) as error:
            start_capture(db, user, ip)
        return error.value.status_code

    ana_running = start_capture(first, ana, "10.0.0.1")
    assert refused(second, ana, "10.0.0.2") == 429  # the same user, on another process
    assert refused(second, beto, "10.0.0.1") == 429  # another account from the same address
    beto_running = start_capture(second, beto, "10.0.0.2")
    assert refused(first, carla, "10.0.0.3") == 503  # the whole service is full
    assert _running_rows(first) == 2  # a refused request never holds a slot, not even for a moment
    finish_capture(first, ana_running)
    finish_capture(second, beto_running)
    carla_running = start_capture(first, carla, "10.0.0.3")  # every slot was given back
    finish_capture(first, carla_running)
    first.close()
    second.close()


def _running_rows(db) -> int:
    return db.scalar(select(func.count()).select_from(AuthAttempt).where(AuthAttempt.kind == AttemptKind.CAPTURE_RUNNING))


def test_the_capture_endpoint_refuses_while_the_user_has_one_running(client, fake_messages, monkeypatch, session_factory):
    monkeypatch.setattr(settings, "capture_max_in_flight_per_user", 1)
    fake_messages.next_output = Extraction(items=[ExtractedItem(name="leche", quantity=1, unit="l", location="fridge")])
    headers, household = _household(client)
    user_id = client.get("/auth/me", headers=headers).json()["id"]
    with session_factory() as other_process:
        running = start_capture(other_process, uuid.UUID(user_id), "10.9.9.9")

        response = client.post(f"/households/{household}/capture/text", json={"text": "leche"}, headers=headers)

        assert response.status_code == 429
        assert response.json()["detail"] == "Ya tienes una captura en curso. Espera a que termine."
        finish_capture(other_process, running)
    assert client.post(f"/households/{household}/capture/text", json={"text": "leche"}, headers=headers).status_code == 200


def test_a_capture_left_running_by_a_dead_process_stops_counting(monkeypatch, db):
    monkeypatch.setattr(settings, "capture_max_in_flight_per_user", 1)
    ana = uuid.uuid4()
    abandoned = start_capture(db, ana, "10.0.0.1")
    with pytest.raises(HTTPException):
        start_capture(db, ana, "10.0.0.1")
    row = db.get(AuthAttempt, abandoned)
    row.created_at -= CAPTURE_RUNNING_MAX_AGE + timedelta(seconds=1)
    db.commit()
    finish_capture(db, start_capture(db, ana, "10.0.0.1"))


def test_a_capture_frees_its_slot_when_it_fails(client, fake_messages, monkeypatch, db):
    headers, household = _household(client)

    def failing(**kwargs):
        raise anthropic.APIConnectionError(request=httpx.Request("POST", "https://api.anthropic.com"))

    monkeypatch.setattr(fake_messages, "parse", failing)
    assert client.post(f"/households/{household}/capture/text", json={"text": "leche"}, headers=headers).status_code == 502
    assert _running_rows(db) == 0


@pytest.mark.parametrize(
    ("status", "retry_after", "elapsed", "retryable"),
    [
        (529, None, 1, True),
        (529, None, 11, False),  # slow: a retry would hold the worker for a second timeout
        (400, None, 1, False),
        (429, None, 1, False),  # the API did not say when: back off
        (429, "1", 1, True),
        (429, "30", 1, False),
        (503, "Wed, 09 Dec 2026 12:00:00 GMT", 1, False),  # an HTTP date: a long wait
    ],
)
def test_which_errors_are_retried(monkeypatch, status, retry_after, elapsed, retryable):
    monkeypatch.setattr(parser_module, "RETRY_DELAY_SECONDS", 2.0)  # the real wait, not the tests' 0
    error = _status(anthropic.APIStatusError, status, retry_after)()
    assert parser_module._is_retryable(error, elapsed) is retryable


def test_requests_refused_before_the_ai_call_do_not_use_the_quota(client, fake_messages, monkeypatch):
    monkeypatch.setattr(settings, "capture_max_per_user_per_day", 1)
    headers, household = _household(client)
    receipt = f"/households/{household}/capture/receipt"

    def post_image(name: str, data: bytes, content_type: str):
        return client.post(receipt, files={"image": (name, data, content_type)}, headers=headers)

    assert post_image("t.gif", b"GIF89a", "image/gif").status_code == 415
    assert post_image("t.jpg", b"0" * (MAX_IMAGE_BYTES + 1), "image/jpeg").status_code == 413
    assert client.post(receipt, headers=headers).status_code == 422  # no image at all
    assert client.post(f"/households/{household}/capture/text", json={"text": ""}, headers=headers).status_code == 422
    assert fake_messages.calls == []

    fake_messages.next_output = Extraction(items=[ExtractedItem(name="leche", quantity=1, unit="l", location="fridge")])
    assert post_image("t.jpg", b"jpeg bytes", "image/jpeg").status_code == 200


@pytest.mark.parametrize(
    ("host", "expected"),
    [
        ("203.0.113.7", "203.0.113.7"),
        ("2001:db8:1:2:aaaa::1", "2001:db8:1:2::/64"),
        ("2001:db8:1:2:ffff::9", "2001:db8:1:2::/64"),
        ("::ffff:203.0.113.7", "203.0.113.7"),
        ("testclient", "testclient"),
    ],
)
def test_client_ip_groups_ipv6_by_64(host, expected):
    assert client_ip(SimpleNamespace(client=SimpleNamespace(host=host))) == expected


def test_a_day_repeats_a_recipe_when_no_new_one_fits():
    # Fits: needs only chicken. The other recipe always misses 4 ingredients, so it never fits.
    simple = recipe("Pollo asado", 30, ing(CHICKEN, "pollo"))
    hopeless = recipe(
        "Imposible", 30, *(ing(uuid.uuid4(), f"raro {n}") for n in range(4)), ing(SPINACH, "espinaca"), ing(CREAM, "crema")
    )
    plan = generate([simple, hopeless], [], {SALT}, MONDAY, 4)
    # Day 1 cooks it, days 2-3 are too close to repeat, day 4 repeats it instead of staying empty.
    assert titles(plan) == ["Pollo asado", None, None, "Pollo asado"]
    assert plan[3].day == MONDAY + timedelta(days=3)


def test_released_rows_stay_readable_without_holding_a_connection(db):
    item = db.scalars(select(CatalogItem).where(CatalogItem.name == "leche")).one()

    release_connection(db)

    assert not db.in_transaction()
    assert item.name == "leche" and "leche entera" in item.synonyms


_SLOT_TEST_SCHEMA = "capture_slot_test"


@pytest.fixture
def postgres_sessions():
    """Sessions on the real PostgreSQL of DATABASE_URL (CI has one), in a throwaway schema. Skipped without one."""
    if not settings.database_url.startswith("postgresql"):
        pytest.skip("DATABASE_URL is not PostgreSQL")
    engine = create_engine(
        settings.database_url, connect_args={"connect_timeout": 3, "options": f"-csearch_path={_SLOT_TEST_SCHEMA}"}
    )
    try:
        with engine.begin() as connection:
            connection.execute(text(f"CREATE SCHEMA IF NOT EXISTS {_SLOT_TEST_SCHEMA}"))
    except OperationalError:
        engine.dispose()
        pytest.skip("PostgreSQL is not reachable")
    AuthAttempt.__table__.create(engine, checkfirst=True)
    yield sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
    with engine.begin() as connection:
        connection.execute(text(f"DROP SCHEMA {_SLOT_TEST_SCHEMA} CASCADE"))
    engine.dispose()


def test_a_burst_of_captures_gets_exactly_the_free_slots(monkeypatch, postgres_sessions):
    """Many processes at once (one connection each): the advisory lock admits exactly `limit`, never fewer."""
    monkeypatch.setattr(settings, "capture_max_in_flight_per_user", 2)
    ana = uuid.uuid4()
    burst = 6
    barrier = threading.Barrier(burst)

    def attempt(index: int) -> int:
        with postgres_sessions() as db:
            barrier.wait()
            try:
                start_capture(db, ana, f"10.0.0.{index}")
            except HTTPException as error:
                return error.status_code
            return 200

    with ThreadPoolExecutor(burst) as pool:
        results = list(pool.map(attempt, range(burst)))

    assert sorted(results) == [200, 200, 429, 429, 429, 429]
    with postgres_sessions() as db:
        assert _running_rows(db) == 2


def test_a_process_with_a_slow_clock_still_counts(monkeypatch, postgres_sessions):
    """Rows are dated by the database: a process running 10 minutes behind does not write rows others ignore."""
    monkeypatch.setattr(settings, "capture_max_in_flight_per_user", 1)
    ana = uuid.uuid4()
    real_now = rate_limit.utc_now
    lag = {"minutes": 10}
    monkeypatch.setattr(rate_limit, "utc_now", lambda: real_now() - timedelta(**lag))
    with postgres_sessions() as slow_process, postgres_sessions() as other_process:
        start_capture(slow_process, ana, "10.0.0.1")
        lag["minutes"] = 0
        with pytest.raises(HTTPException) as error:
            start_capture(other_process, ana, "10.0.0.2")
    assert error.value.status_code == 429


def test_a_request_that_waits_too_long_for_the_lock_is_told_the_service_is_busy(monkeypatch, postgres_sessions):
    monkeypatch.setattr(rate_limit, "CAPTURE_SLOT_LOCK_WAIT", "200ms")
    with postgres_sessions() as holder, postgres_sessions() as waiter:
        holder.execute(select(func.pg_advisory_xact_lock(rate_limit._CAPTURE_SLOT_LOCK)))  # a turn that never ends
        with pytest.raises(HTTPException) as error:
            start_capture(waiter, uuid.uuid4(), "10.0.0.1")
        holder.rollback()
        assert error.value.status_code == 503
        assert error.value.headers == {"Retry-After": str(rate_limit.BUSY_RETRY_AFTER_SECONDS)}
        assert _running_rows(waiter) == 0
        finish_capture(waiter, start_capture(waiter, uuid.uuid4(), "10.0.0.1"))  # the lock is free again
