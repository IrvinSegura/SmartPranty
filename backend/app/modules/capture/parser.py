"""Turns free text, dictation or a receipt photo into structured pantry lines using Claude."""

import base64
import time
from datetime import date

import anthropic

from app.modules.capture.schemas import DraftItem, Extraction
from app.modules.catalog.models import CatalogItem, StorageLocation
from app.modules.catalog.service import find_match
from app.modules.pantry.expiry import estimate_expiry
from app.modules.pantry.models import CaptureSource

# Statuses the API answers before generating anything (saturated, overloaded, down): free to try once more.
RETRYABLE_STATUSES = {408, 409, 429}
RETRY_DELAY_SECONDS = 2.0
# Only a quick error is retried: one capture then holds a worker for one timeout plus a few seconds, not two.
RETRY_MAX_ELAPSED_SECONDS = 10.0

SYSTEM_PROMPT = """Eres el asistente de captura de una app de despensa para hogares en México.
Recibes lo que una persona compró (texto dictado o la foto de un ticket de supermercado) y devuelves
la lista de alimentos para guardar en su despensa.

Reglas:
- Solo alimentos y bebidas. Ignora bolsas, descuentos, subtotales, IVA, formas de pago y artículos de limpieza.
- Si el nombre corresponde a un ingrediente del catálogo (por nombre o sinónimo), usa exactamente el nombre del catálogo.
  Si no corresponde, escribe un nombre corto y claro en español de México (ej. "yogur natural").
- Los tickets abrevian: "PECH POLLO" es pechuga de pollo, "JIT SALADET" es jitomate. Interprétalos.
- Convierte cantidades habladas: "medio kilo" = 0.5 kg, "un cuarto" = 0.25 kg, "una docena" = 12 pieza.
- Un cartón de huevos son 30 pieza, salvo que se diga otra cantidad.
- Si el ticket trae un peso (0.985 KG), usa ese peso. Si no hay cantidad, usa 1 con la unidad más natural.
- location: dónde se guarda normalmente en casa (fridge, freezer o pantry). Usa freezer solo si es congelado
  o si la persona lo dice.

Catálogo (nombre: sinónimos):
{catalog}"""


class CaptureError(Exception):
    def __init__(self, message: str, *, billed: bool, retryable: bool = False) -> None:
        super().__init__(message)
        # False only when the API answered with an error status: that call cost nothing. A timeout or a dropped
        # connection may come after the tokens were generated (and billed), so it counts.
        self.billed = billed
        # Worth one more try right away (see _is_retryable).
        self.retryable = retryable


class CaptureParser:
    def __init__(self, client: anthropic.Anthropic, model: str) -> None:
        self._client = client
        self._model = model

    def parse_text(
        self, text: str, catalog: list[CatalogItem], source: CaptureSource, today: date
    ) -> list[DraftItem]:
        extraction = self._extract(
            [{"type": "text", "text": f"Esto es lo que compré:\n{text}"}], catalog
        )
        return build_drafts(extraction, catalog, source, today)

    def parse_receipt(
        self, image: bytes, media_type: str, catalog: list[CatalogItem], today: date
    ) -> list[DraftItem]:
        content = [
            {
                "type": "image",
                "source": {
                    "type": "base64",
                    "media_type": media_type,
                    "data": base64.standard_b64encode(image).decode("ascii"),
                },
            },
            {"type": "text", "text": "Este es el ticket de mi compra. Extrae los alimentos."},
        ]
        extraction = self._extract(content, catalog)
        return build_drafts(extraction, catalog, CaptureSource.RECEIPT, today)

    def _extract(self, content: list[dict], catalog: list[CatalogItem]) -> Extraction:
        """One retry for a quick error status, none for a timeout (it may already be billed; SDK retries are off)."""
        try:
            return self._extract_once(content, catalog)
        except CaptureError as exc:
            if not exc.retryable:
                raise
        time.sleep(RETRY_DELAY_SECONDS)
        return self._extract_once(content, catalog)

    def _extract_once(self, content: list[dict], catalog: list[CatalogItem]) -> Extraction:
        catalog_text = "\n".join(f"- {c.name}: {', '.join(c.synonyms)}" for c in catalog)
        started = time.monotonic()
        try:
            response = self._client.beta.messages.parse(
                model=self._model,
                # A long receipt is ~60 lines of JSON; the cap bounds the cost of a single (possibly abusive) call.
                max_tokens=8000,
                # Extraction is a simple task: low effort keeps it fast and cheap.
                output_config={"effort": "low"},
                # If the request is declined by a safety classifier, the API retries on a fallback model.
                betas=["server-side-fallback-2026-07-01"],
                fallbacks="default",
                system=SYSTEM_PROMPT.format(catalog=catalog_text),
                messages=[{"role": "user", "content": content}],
                output_format=Extraction,
            )
        except anthropic.APIStatusError as exc:
            message = (
                "El servicio está saturado, intenta de nuevo en un momento."
                if isinstance(exc, anthropic.RateLimitError)
                else f"Error del servicio de IA ({exc.status_code})."
            )
            retryable = _is_retryable(exc, time.monotonic() - started)
            raise CaptureError(message, billed=False, retryable=retryable) from exc
        except anthropic.APIConnectionError as exc:
            raise CaptureError("No se pudo conectar con el servicio de IA.", billed=True) from exc
        except anthropic.APIResponseValidationError as exc:
            # An answer came back (billed) in a shape the SDK did not expect.
            raise CaptureError("Respuesta inesperada del servicio de IA.", billed=True) from exc

        if response.stop_reason == "refusal" or response.parsed_output is None:
            raise CaptureError("No se pudo interpretar la captura. Intenta con otra foto o con texto.", billed=True)
        return response.parsed_output


def _is_retryable(exc: anthropic.APIStatusError, elapsed: float) -> bool:
    """A quick, temporary error whose retry-after, if any, is within our own short wait.

    A 429 is shared by every household on the account, so it is retried only when the API says it can be soon.
    """
    status = exc.status_code
    if elapsed > RETRY_MAX_ELAPSED_SECONDS or not (status in RETRYABLE_STATUSES or status >= 500):
        return False
    retry_after = exc.response.headers.get("retry-after")
    if retry_after is None:
        return status != 429
    try:
        return float(retry_after) <= RETRY_DELAY_SECONDS
    except ValueError:
        return False  # an HTTP date: a long wait


def build_drafts(
    extraction: Extraction, catalog: list[CatalogItem], source: CaptureSource, today: date
) -> list[DraftItem]:
    """Map Claude's lines onto the catalog and estimate expiry. Pure, so it is unit tested directly."""
    drafts = []
    for line in extraction.items:
        match = find_match(line.name, catalog)
        location = StorageLocation(line.location)
        drafts.append(
            DraftItem(
                display_name=match.name if match else line.name,
                catalog_item_id=match.id if match else None,
                matched=match is not None,
                # Saving needs quantity > 0; one bad line ("0 kg") must not block the whole purchase.
                quantity=line.quantity if line.quantity > 0 else 1,
                unit=line.unit,
                location=location,
                expires_on=estimate_expiry(match, location, today),
                source=source,
            )
        )
    return drafts
