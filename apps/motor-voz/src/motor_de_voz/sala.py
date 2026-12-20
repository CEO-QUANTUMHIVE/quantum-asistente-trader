"""Esperar a la persona en la sala sin romper si la sala se cierra antes.

Si la persona cierra la app (o se corta la red) mientras el motor la espera,
LiveKit tira RuntimeError("room disconnected while waiting for participant") y
cualquier espera siguiente da "room is not connected". No es una falla del
motor: es una sesión que no llegó a empezar. Se anota en una línea y se sale.
"""

from __future__ import annotations

import logging
from typing import Any

logger = logging.getLogger("motor_de_voz.sala")

_SALA_CERRADA = ("disconnected", "not connected")


def es_sala_cerrada(error: BaseException) -> bool:
    return isinstance(error, RuntimeError) and any(t in str(error).lower() for t in _SALA_CERRADA)


async def esperar_participante(ctx: Any) -> Any | None:
    """La persona que entró, o None si la sala se cerró antes."""
    try:
        return await ctx.wait_for_participant()
    except RuntimeError as error:
        if not es_sala_cerrada(error):
            raise
        logger.info("la sala %s se cerró antes de que entrara la persona; sesión terminada", getattr(ctx.room, "name", "?"))
        return None
