import unicodedata

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.catalog.models import CatalogItem


def normalize(text: str) -> str:
    """Lowercase and strip accents so "Jitomate" and "jitomáte" compare equal."""
    decomposed = unicodedata.normalize("NFKD", text.strip().lower())
    return "".join(ch for ch in decomposed if not unicodedata.combining(ch))


def find_match(name: str, catalog: list[CatalogItem]) -> CatalogItem | None:
    """Exact match on the canonical name or any synonym."""
    wanted = normalize(name)
    for item in catalog:
        if normalize(item.name) == wanted or any(normalize(s) == wanted for s in item.synonyms):
            return item
    return None


def match_product_name(product_name: str, catalog: list[CatalogItem]) -> CatalogItem | None:
    """Catalog item a packaged product's name starts with ("Leche entera Lala 1 L" -> leche).

    Only the start counts, so "Sopa de pollo" does not become chicken breast. The longest name or synonym wins.
    """
    words = normalize(product_name).split()
    best: tuple[int, CatalogItem] | None = None
    for item in catalog:
        for candidate in (item.name, *item.synonyms):
            candidate_words = normalize(candidate).split()
            if candidate_words and words[: len(candidate_words)] == candidate_words:
                if best is None or len(candidate_words) > best[0]:
                    best = (len(candidate_words), item)
    return best[1] if best else None


def search(db: Session, query: str, limit: int = 10) -> list[CatalogItem]:
    """Prefix/substring search for autocomplete. Fine for a few thousand rows; move to pg_trgm later."""
    wanted = normalize(query)
    if not wanted:
        return []
    items = db.scalars(select(CatalogItem)).all()
    hits = [
        item
        for item in items
        if wanted in normalize(item.name) or any(wanted in normalize(s) for s in item.synonyms)
    ]
    hits.sort(key=lambda item: (not normalize(item.name).startswith(wanted), item.name))
    return hits[:limit]
