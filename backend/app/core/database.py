import enum
from collections.abc import Iterator

from sqlalchemy import Enum, create_engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.core.config import settings


class Base(DeclarativeBase):
    pass


def str_enum(enum_cls: type[enum.Enum]) -> Enum:
    """Store enums as their lowercase values in a VARCHAR, so adding a member needs no DB enum migration."""
    return Enum(
        enum_cls,
        native_enum=False,
        length=32,
        values_callable=lambda members: [m.value for m in members],
    )


engine = create_engine(settings.database_url, pool_pre_ping=True)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def get_db() -> Iterator[Session]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def release_connection(db: Session) -> None:
    """Gives the pooled connection back before a slow call to an outside service (Claude, Open Food Facts).

    Loaded rows are detached with their columns, so they stay readable; without this the request would sit
    "idle in transaction" on a pooled connection for as long as the other service takes.
    """
    db.expunge_all()
    db.rollback()
