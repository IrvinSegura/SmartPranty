"""Product names for barcodes from Open Food Facts (free, community-run, good coverage in Mexico).

Only the barcode leaves the server. Answers are kept in memory, so scanning the same product again
does not hit the network.
"""

import logging
import re
from collections import OrderedDict
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from threading import Lock
from typing import Protocol

import httpx

logger = logging.getLogger(__name__)

FIELDS = "product_name_es,product_name,generic_name_es,generic_name,product_quantity,product_quantity_unit"
CACHE_SIZE = 2000
NAME_KEYS = ("product_name_es", "product_name", "generic_name_es", "generic_name")


@dataclass(frozen=True)
class ProductInfo:
    name: str
    # Package size, when the database knows it, in g, kg, ml or l.
    quantity: Decimal | None = None
    unit: str | None = None


class ProductLookupError(Exception):
    """The product database could not be reached; unlike "unknown code", this is not cached."""


class ProductSource(Protocol):
    def find(self, code: str) -> ProductInfo | None: ...


class NoProductSource:
    """Used when OPEN_FOOD_FACTS_URL is empty: every code is unknown until the household names it."""

    def find(self, code: str) -> ProductInfo | None:
        return None


def parse_product(payload: dict) -> ProductInfo | None:
    """Pure mapping of an Open Food Facts v2 response, so it is unit tested without the network."""
    product = payload.get("product")
    if payload.get("status") != 1 or not isinstance(product, dict):
        return None
    names = [product.get(key) for key in NAME_KEYS]
    name = next((re.sub(r"\s+", " ", n).strip() for n in names if isinstance(n, str) and n.strip()), None)
    if name is None:
        return None
    unit = str(product.get("product_quantity_unit") or "").strip().lower()
    try:
        quantity: Decimal | None = Decimal(str(product.get("product_quantity")))
    except InvalidOperation:
        quantity = None
    if quantity is None or not quantity.is_finite() or quantity <= 0 or unit not in ("g", "kg", "ml", "l"):
        return ProductInfo(name=name[:120])
    return ProductInfo(name=name[:120], quantity=quantity, unit=unit)


class OpenFoodFacts:
    def __init__(self, base_url: str, user_agent: str, timeout_seconds: float = 4.0) -> None:
        self._client = httpx.Client(
            base_url=base_url.rstrip("/"),
            headers={"User-Agent": user_agent},
            timeout=timeout_seconds,
        )
        self._cache: OrderedDict[str, ProductInfo | None] = OrderedDict()
        self._lock = Lock()

    def find(self, code: str) -> ProductInfo | None:
        with self._lock:
            if code in self._cache:
                self._cache.move_to_end(code)
                return self._cache[code]
        try:
            response = self._client.get(f"/api/v2/product/{code}.json", params={"fields": FIELDS})
        except httpx.HTTPError as exc:
            logger.warning("Open Food Facts unreachable for %s: %s", code, exc)
            raise ProductLookupError from exc
        # Unknown codes answer 404 with a JSON body; anything else that is not 200 is an outage.
        if response.status_code not in (200, 404):
            logger.warning("Open Food Facts answered %s for %s", response.status_code, code)
            raise ProductLookupError
        try:
            info = parse_product(response.json())
        except ValueError as exc:
            raise ProductLookupError from exc
        with self._lock:
            self._cache[code] = info
            if len(self._cache) > CACHE_SIZE:
                self._cache.popitem(last=False)
        return info
