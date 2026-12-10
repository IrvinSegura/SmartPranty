from collections.abc import Iterator
from datetime import date
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.database import Base, get_db
from app.core.dates import LOCAL_DATE_HEADER
from app.main import app
from app.modules.barcodes.open_food_facts import ProductInfo, ProductLookupError
from app.modules.barcodes.router import get_product_source
from app.modules.capture import parser as capture_parser
from app.modules.capture.parser import CaptureParser
from app.modules.capture.router import get_parser
from app.modules.capture.schemas import Extraction
from app.seed.load import run as seed


class FakeMessages:
    """Stands in for client.beta.messages so tests never call the real API."""

    def __init__(self) -> None:
        self.next_output: Extraction | None = None
        self.calls: list[dict] = []

    def parse(self, **kwargs):
        self.calls.append(kwargs)
        return SimpleNamespace(stop_reason="end_turn", parsed_output=self.next_output)


class FakeProductSource:
    """Stands in for Open Food Facts: known codes in `products`, everything else unknown, or an outage."""

    def __init__(self) -> None:
        self.products: dict[str, ProductInfo] = {}
        self.down = False
        self.calls: list[str] = []

    def find(self, code: str) -> ProductInfo | None:
        self.calls.append(code)
        if self.down:
            raise ProductLookupError
        return self.products.get(code)


@pytest.fixture
def session_factory() -> Iterator[sessionmaker]:
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    factory = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
    with factory() as db:
        seed(db)
    yield factory
    engine.dispose()


@pytest.fixture
def db(session_factory) -> Iterator[Session]:
    with session_factory() as session:
        yield session


@pytest.fixture(autouse=True)
def no_retry_delay(monkeypatch) -> None:
    """The capture retry waits a couple of seconds in production; tests do not."""
    monkeypatch.setattr(capture_parser, "RETRY_DELAY_SECONDS", 0)


@pytest.fixture
def fake_messages() -> FakeMessages:
    return FakeMessages()


@pytest.fixture
def fake_products() -> FakeProductSource:
    return FakeProductSource()


@pytest.fixture
def client(session_factory, fake_messages, fake_products) -> Iterator[TestClient]:
    def override_db():
        with session_factory() as session:
            yield session

    fake_client = SimpleNamespace(beta=SimpleNamespace(messages=fake_messages))
    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_parser] = lambda: CaptureParser(fake_client, "test-model")
    app.dependency_overrides[get_product_source] = lambda: fake_products
    with TestClient(app) as test_client:
        # Like the app: today's date is the caller's, not the server's.
        test_client.headers[LOCAL_DATE_HEADER] = date.today().isoformat()
        yield test_client
    app.dependency_overrides.clear()
