"""Cuando se cierra una operacion, el agente pregunta lo minimo para la bitacora.

La app mira MT5 y, si se cerro una operacion que nadie anoto, se la cuenta al
agente por RPC (`quantum.agente.cierre`). La bitacora ya tiene los numeros
(precios, SL, TP, resultado) porque los copia de MT5; lo que MT5 no sabe es el
setup y como se sintio la persona. Eso es lo que se pregunta, en una frase.

No importa livekit: arma la instruccion a partir del JSON y nada mas.
"""

from __future__ import annotations

import json
from typing import Any

LADO = {"compra": "compra", "venta": "venta"}


def _resultado(profit: float) -> str:
    redondo = round(abs(profit))
    if redondo == 0:
        return "cerró sin ganancia ni pérdida"
    return f"{'ganó' if profit > 0 else 'perdió'} unos {redondo} dólares"


def _una(c: dict[str, Any]) -> str:
    simbolo = str(c.get("simbolo", "")).replace(".cash", "")
    lado = LADO.get(str(c.get("lado", "")), "operación")
    motivo = str(c.get("motivoCierre") or "").strip()
    texto = f"{lado} de {simbolo}, {_resultado(float(c.get('profit') or 0))}"
    if motivo:
        texto += f" (cierre por {motivo})"
    return texto


def instrucciones(payload: str) -> str | None:
    """La instruccion para `generate_reply`, o None si el aviso no sirve."""
    try:
        datos = json.loads(payload)
    except json.JSONDecodeError:
        return None
    cierres = [c for c in (datos.get("cierres") or []) if isinstance(c, dict) and c.get("positionId")]
    if not cierres:
        return None
    detalle = "; ".join(_una(c) for c in cierres)
    ids = ", ".join(str(c["positionId"]) for c in cierres)
    cuantas = "una operación" if len(cierres) == 1 else f"{len(cierres)} operaciones"
    return (
        f"Se acaba de cerrar {cuantas} en MT5: {detalle}. "
        "Contáselo al usuario en pocas palabras y preguntale, en UNA sola frase corta, "
        "qué setup fue y cómo se sintió. No leas precios ni ids. "
        f"Cuando conteste, guardalo con trader_bitacora_anotar (positionId {ids}). "
        "Si no quiere contestar, no insistas."
    )
