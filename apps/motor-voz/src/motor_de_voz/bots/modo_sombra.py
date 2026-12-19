"""Modo sombra: el circuito entero, pero sin mandar ordenes.

Una estrategia en sombra pasa por todo lo mismo que una real (contrato,
vencimiento, libro) y queda registrada con lo que HABRIA hecho: hora, precio
de referencia y motivo. Sirve para juntar dias de senales antes de la demo y
de la cuenta real, como recomiendan los foros (contrato, repeticion, sombra,
demo y recien despues real chico).

La sombra es por estrategia y viene apagada: una estrategia que nunca se puso
en sombra opera como siempre. Este modulo no decide si una orden se permite:
eso es de los limites de riesgo. Solo registra y, si no esta en sombra, llama
a la funcion que envia.

Orden en el camino real, para no duplicar nada:
1. la senal se marca ENVIADA en el libro (se guarda en disco);
2. recien ahi se llama a `enviar`;
3. con respuesta: EJECUTADA o FALLIDA. Sin respuesta o con error: INCIERTA,
   y no se reintenta sola: primero se concilia contra las posiciones de MT5.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Awaitable, Callable
from datetime import datetime
from typing import Any

from motor_de_voz.bots.libro_senales import (
    EJECUTADA,
    ENVIADA,
    FALLIDA,
    INCIERTA,
    SOMBRA,
    VALIDADA,
    VENCIDA,
    LibroSenales,
    ahora_utc,
)

# Recibe la senal normalizada; contesta {"ok": bool, "ticket": ..., "mensaje": ...}.
Enviar = Callable[[dict[str, Any]], Awaitable[dict[str, Any]]]


async def procesar(
    libro: LibroSenales,
    id_: str,
    enviar: Enviar,
    *,
    precio_referencia: float | None = None,
    ahora: datetime | None = None,
) -> dict[str, Any]:
    """Lleva una senal VALIDADA a su destino: sombra o envio real."""
    momento = ahora or ahora_utc()
    fila = libro.ver(id_)
    if fila is None:
        return {"ok": False, "estado": None, "mensaje": "no hay senal con ese id"}
    if fila["estado"] != VALIDADA:
        # Repetida o ya procesada: nunca se vuelve a mandar.
        return {
            "ok": False,
            "estado": fila["estado"],
            "mensaje": "la senal ya fue procesada",
        }

    senal = fila["datos"]
    if datetime.fromisoformat(senal["vence_utc"]) <= momento:
        libro.marcar(id_, VENCIDA, "vencio antes de enviarse", ahora=momento)
        return {"ok": False, "estado": VENCIDA, "mensaje": "vencio antes de enviarse"}

    if libro.en_sombra(senal["estrategia"]):
        detalle = {
            "habria_hecho": f"{senal['lado']} {senal['tipo']} en {senal['simbolo']}",
            "precio_referencia": precio_referencia,
            "precio": senal.get("precio"),
            "stop": senal.get("stop"),
            "tp": senal.get("tp"),
            "motivo_senal": senal.get("motivo", ""),
        }
        libro.marcar(
            id_,
            SOMBRA,
            "estrategia en sombra: no se envio",
            detalle=detalle,
            ahora=momento,
        )
        return {"ok": True, "estado": SOMBRA, "enviada": False, "detalle": detalle}

    libro.marcar(id_, ENVIADA, "", ahora=momento)
    try:
        respuesta = await enviar(senal)
    except Exception as error:  # noqa: BLE001 - cualquier falla deja la orden en duda
        libro.marcar(id_, INCIERTA, f"sin respuesta clara al enviar: {error}"[:500])
        return {
            "ok": False,
            "estado": INCIERTA,
            "enviada": True,
            "mensaje": "conciliar con MT5 antes de reintentar",
        }

    if isinstance(respuesta, dict) and respuesta.get("ok"):
        libro.marcar(
            id_,
            EJECUTADA,
            str(respuesta.get("mensaje", ""))[:500],
            ticket=respuesta.get("ticket"),
        )
        return {
            "ok": True,
            "estado": EJECUTADA,
            "enviada": True,
            "ticket": respuesta.get("ticket"),
        }
    if isinstance(respuesta, dict) and "ok" in respuesta:
        libro.marcar(
            id_, FALLIDA, str(respuesta.get("mensaje", "rechazada por MT5"))[:500]
        )
        return {
            "ok": False,
            "estado": FALLIDA,
            "enviada": True,
            "mensaje": respuesta.get("mensaje"),
        }
    libro.marcar(id_, INCIERTA, "respuesta sin formato al enviar")
    return {
        "ok": False,
        "estado": INCIERTA,
        "enviada": True,
        "mensaje": "conciliar con MT5 antes de reintentar",
    }


def conciliar(
    libro: LibroSenales, id_: str, ticket_encontrado: str | int | None
) -> dict[str, Any]:
    """Cierra una INCIERTA mirando MT5: con ticket, se ejecuto; sin ticket, no."""
    if ticket_encontrado is not None:
        return libro.marcar(
            id_,
            EJECUTADA,
            "conciliada: la posicion existe en MT5",
            ticket=ticket_encontrado,
        )
    return libro.marcar(id_, FALLIDA, "conciliada: no hay posicion en MT5")


def resumen_sombra(
    libro: LibroSenales, desde: datetime | None = None
) -> dict[str, Any]:
    """Que habria hecho cada estrategia en sombra, para revisarlo antes de pasarla a real."""
    filas = libro.listar(SOMBRA, desde=desde, limite=10_000)
    por_estrategia = Counter(f["estrategia"] for f in filas)
    return {
        "total": len(filas),
        "por_estrategia": dict(por_estrategia),
        "senales": [
            {
                "id": f["id"],
                "estrategia": f["estrategia"],
                "simbolo": f["simbolo"],
                "cuando": f["actualizada_utc"],
                **(f["historial"][-1].get("detalle") or {}),
            }
            for f in filas
        ],
    }
