from typing import Literal, Self

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

DEV_DATABASE_URL = "postgresql+psycopg://pantry:pantry@127.0.0.1:5433/smart_pantry"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # "production" turns on the checks below and hides the interactive docs.
    environment: Literal["development", "production"] = "development"
    database_url: str = DEV_DATABASE_URL
    # Read here (not only by the SDK) so a key set in .env works without exporting it to the shell.
    anthropic_api_key: str = ""
    claude_model: str = "claude-opus-5-5"
    # Only browsers need this (the web app); the phone apps are not subject to CORS.
    cors_origins: list[str] = ["*"]
    # Days before expiry that count as "soon" for alerts and recipe priority.
    soon_threshold_days: int = 3
    # A signed-in device stays signed in this long without asking for the password again.
    session_ttl_days: int = 60
    # How long a household invitation code can be used.
    invitation_ttl_hours: int = 72
    # Failed sign-ins allowed per email + IP, and per IP across all emails, inside the window below.
    login_max_failures_per_email_ip: int = 5
    login_max_failures_per_ip: int = 20
    # Failed sign-ins for one email from any IP: caps password guessing spread over many addresses.
    login_max_failures_per_email: int = 50
    login_failure_window_minutes: int = 15
    # Invitation codes tried per user and per IP inside the window below (guessing codes would join other homes).
    invitation_max_attempts_per_user: int = 10
    invitation_max_attempts_per_ip: int = 30
    invitation_window_minutes: int = 15
    # AI captures (text or receipt) per user and per household per day: each one is a paid Claude call.
    capture_max_per_user_per_day: int = 40
    capture_max_per_household_per_day: int = 100
    # AI captures running at once in the whole service (all workers), and per user: each holds a thread while Claude works.
    # Twice the per-address limit, so one address (several accounts on one network) never takes more than half.
    capture_max_in_flight: int = 12
    capture_max_in_flight_per_user: int = 2
    # Per address too: several accounts from one place cannot take every slot. Shared wifi counts as one, and so do
    # strangers behind a mobile carrier's shared address (CGNAT): high enough that they rarely meet it, half the total.
    capture_max_in_flight_per_ip: int = 6
    # New accounts allowed per IP inside the window below.
    register_max_per_ip: int = 10
    register_window_minutes: int = 60
    # Password hashes computed at once (scrypt uses ~16 MiB and a full core each); others wait their turn.
    max_concurrent_password_hashes: int = 4
    # Barcode names come from Open Food Facts; leave the URL empty to only use what each household saved.
    open_food_facts_url: str = "https://world.openfoodfacts.org"
    # Open Food Facts asks every client to identify itself.
    open_food_facts_user_agent: str = "SmartPantry/0.4 (self-hosted)"


    @property
    def is_production(self) -> bool:
        return self.environment == "production"

    @model_validator(mode="after")
    def _safe_for_production(self) -> Self:
        """Refuse to start a production server with the development defaults."""
        if not self.is_production:
            return self
        problems = []
        if "*" in self.cors_origins:
            problems.append('CORS_ORIGINS must list the web app origins (or be []), not "*"')
        if self.database_url == DEV_DATABASE_URL or ":pantry@" in self.database_url:
            problems.append("DATABASE_URL still uses the development password")
        if problems:
            raise ValueError("Unsafe production settings: " + "; ".join(problems))
        return self


settings = Settings()
