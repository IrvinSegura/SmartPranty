import pytest
from pydantic import ValidationError
from sqlalchemy.exc import OperationalError

from app.core.config import Settings
from app.core.database import get_db
from app.main import app

SAFE_URL = "postgresql+psycopg://pantry:s3cr3t-value@db:5432/smart_pantry"


def production(**overrides) -> Settings:
    values = {"environment": "production", "database_url": SAFE_URL, "cors_origins": []} | overrides
    return Settings(_env_file=None, **values)


def test_production_accepts_explicit_settings():
    settings = production(cors_origins=["https://pantry.example.com"])
    assert settings.is_production


@pytest.mark.parametrize(
    ("overrides", "message"),
    [
        ({"cors_origins": ["*"]}, "CORS_ORIGINS"),
        ({"database_url": "postgresql+psycopg://pantry:pantry@db:5432/smart_pantry"}, "development password"),
    ],
)
def test_production_refuses_development_defaults(overrides, message):
    with pytest.raises(ValidationError, match=message):
        production(**overrides)


def test_development_keeps_the_easy_defaults():
    settings = Settings(_env_file=None)
    assert not settings.is_production
    assert settings.cors_origins == ["*"]


def test_health_reports_the_database(client):
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "database": "ok"}


def test_health_fails_when_the_database_is_down(client):
    class DownSession:
        def execute(self, *_args, **_kwargs):
            raise OperationalError("SELECT 1", {}, Exception("connection refused"))

    app.dependency_overrides[get_db] = lambda: DownSession()
    response = client.get("/health")
    assert response.status_code == 503
    assert response.json()["database"] == "unreachable"
