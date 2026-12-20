"""Cuando el proveedor rechaza una llamada a una herramienta, no seguir como si nada.

Groq valida los argumentos contra el esquema y, si no cierran (`stop_loss: ""`,
`tipo: "market"`), corta la respuesta con "tool call validation failed". Para
entonces ya salio "te la dejo armada": la herramienta nunca corrio, el modelo no
se entera y en el turno siguiente inventa que paso. El 2026-12-20 dijo que los
limites habian frenado una orden que jamas se llego a preparar.

Aca el modelo recibe el motivo y corrige una vez. Si vuelve a fallar, se dice
que no se hizo nada.
"""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator, Callable
from typing import Any

logger = logging.getLogger("motor-de-voz")

# Los dos textos con que Groq corta: argumentos fuera del esquema, y llamada ilegible.
RECHAZOS = ("tool call validation failed", "Failed to call a function")

# Quien quiera enterarse de cada rechazo (la auditoria de la charla, 20/12/2026:
# un nombre de herramienta inventado no quedaba en el archivo).
OYENTES: list[Callable[[int, str], None]] = []

NO_SE_HIZO = (
    " Perdón, no pude completar ese paso: la llamada salió mal armada y no se "
    "ejecutó nada. Pedímelo de nuevo."
)


def motivo(error: BaseException) -> str | None:
    """El detalle si el proveedor rechazo los argumentos; None si fue otra cosa."""
    visto: BaseException | None = error
    while visto is not None:
        texto = str(visto)
        for marca in RECHAZOS:
            if marca in texto:
                return texto[texto.index(marca) :][:500]
        visto = visto.__cause__
    return None


def _con_llamada(chunk: Any) -> bool:
    return bool(getattr(getattr(chunk, "delta", None), "tool_calls", None))


async def corregir(generar: Callable[[Any], AsyncIterator[Any]], chat_ctx: Any) -> AsyncIterator[Any]:
    """Lo que da `generar(chat_ctx)`, con un reintento si rechazan la llamada."""
    ctx = chat_ctx
    for intento in (1, 2):
        ya_llamo = False
        try:
            async for chunk in generar(ctx):
                ya_llamo = ya_llamo or _con_llamada(chunk)
                yield chunk
            return
        except Exception as error:
            detalle = motivo(error)
            if detalle is None:
                raise
            logger.warning("llamada rechazada por el proveedor (intento %d): %s", intento, detalle)
            for oyente in list(OYENTES):
                try:
                    oyente(intento, detalle)
                except Exception:  # noqa: BLE001 - un oyente roto no frena la charla
                    logger.exception("un oyente de rechazos fallo")
            # Con otra llamada ya emitida, reintentar podria ejecutarla dos veces.
            # Y con tool_choice none (tope de pasos) no hay nada que corregir.
            if intento == 2 or ya_llamo or "tool_choice is 'none'" in detalle:
                yield NO_SE_HIZO
                return
            ctx = chat_ctx.copy()
            ctx.add_message(
                role="user",
                content=(
                    "[Aviso de la app, no lo escribió la persona] Tu llamada a la herramienta fue "
                    f"rechazada y NO se ejecutó: {detalle}. Hacé la llamada de nuevo ya, corregida: "
                    "no mandes los parámetros opcionales que no tengas (ni vacíos ni como texto) y usá "
                    "los valores exactos del esquema. No anuncies nada hasta tener el resultado."
                ),
            )
