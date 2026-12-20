"""Índices sintéticos (Deriv en MT5): cómo reconocerlos.

Operan 24/7, sin cierre de fin de semana ni corte diario. El nombre en MT5 es
largo y con espacios ("Volatility 75 Index", "Volatility 100 (1s) Index",
"Boom 1000 Index", "Step Index", "Jump 50 Index", "Range Break 100 Index").
El punto, el lote mínimo y la distancia mínima del stop cambian por símbolo:
no se suponen, se leen del bróker (el EA ya los chequea al arrancar).

Otros nombres (otro bróker de sintéticos) se suman con QH_SIMBOLOS_24_7,
separados por coma: cada uno es el principio del nombre ("Volatility,Crash").
"""

from __future__ import annotations

import os
import re

_DERIV = re.compile(
    r"^(volatility|boom|crash|jump|step|range break|dex|drift switch|trek|hybrid|vol over|"
    r"daily reset|spot volatility|bull market|bear market|multi step|skew step|gainx|painx|"
    r"swing|r_\d+$|1hz\d+v$)",
    re.IGNORECASE,
)


def es_sintetico(simbolo: str, extra: str | None = None) -> bool:
    nombre = " ".join(str(simbolo or "").split())
    if not nombre:
        return False
    if _DERIV.match(nombre):
        return True
    prefijos = extra if extra is not None else os.environ.get("QH_SIMBOLOS_24_7", "")
    return any(nombre.lower().startswith(p.strip().lower()) for p in prefijos.split(",") if p.strip())


def nombre_de_archivo(simbolo: str) -> str:
    """Para nombres de archivo: "Volatility 75 (1s) Index" -> "Volatility_75_1s_Index"."""
    return re.sub(r"_+", "_", re.sub(r"[^A-Za-z0-9._-]", "_", simbolo.strip())).strip("_")
