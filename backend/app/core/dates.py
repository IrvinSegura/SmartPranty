"""Date helpers shared by every module."""

from datetime import UTC, date, datetime

from fastapi import Header

# The app sends the phone's calendar date, so "expires today" matches the user's day, not the server's (often UTC).
LOCAL_DATE_HEADER = "X-Local-Date"


def utc_now() -> datetime:
    return datetime.now(UTC)


def as_utc(value: datetime) -> datetime:
    """SQLite drops time zones; treat naive datetimes read back from it as UTC."""
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def local_today(x_local_date: str | None = Header(default=None, alias=LOCAL_DATE_HEADER)) -> date:
    """The caller's "today". Any time zone on Earth is within one day of UTC, so anything further off is ignored."""
    utc_today = utc_now().date()
    if x_local_date:
        try:
            claimed = date.fromisoformat(x_local_date)
        except ValueError:
            return utc_today
        if abs((claimed - utc_today).days) <= 1:
            return claimed
    return utc_today
