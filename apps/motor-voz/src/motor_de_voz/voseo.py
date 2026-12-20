"""Español rioplatense antes del TTS: voseo y cómo se dicen los símbolos de trading.

Pedido de Sergio (20/12/2026): "que el voseo lo escriba en el texto y que la
voz sea argentina". El prompt pide voseo; esto es la red por si el modelo se
escapa al tuteo ("tienes", "puedes", "fíjate"), y para que los símbolos no
se lean en inglés ni letra por letra ("US30" -> "iu es treinta").

Solo formas sin ambigüedad: "tienes" siempre es tuteo; "mira" no (puede ser
"él mira"), así que no se toca. Texto puro: no sabe de la voz ni de LiveKit.
"""

from __future__ import annotations

import json
import os
import pathlib
import re

# tú -> vos. Presente del indicativo y algunos imperativos con pronombre.
_TUTEO: dict[str, str] = {
    "tú": "vos", "contigo": "con vos",
    "eres": "sos", "tienes": "tenés", "puedes": "podés", "quieres": "querés", "sabes": "sabés",
    "haces": "hacés", "dices": "decís", "vienes": "venís", "pones": "ponés",
    "necesitas": "necesitás", "prefieres": "preferís", "piensas": "pensás", "crees": "creés",
    "entiendes": "entendés", "sientes": "sentís", "operas": "operás",
    "usas": "usás", "buscas": "buscás", "pierdes": "perdés", "cierras": "cerrás",
    "abres": "abrís", "entras": "entrás", "esperas": "esperás", "consideras": "considerás",
    "recuerdas": "te acordás", "debes": "debés", "sueles": "solés", "tiendes": "tendés",
    "fíjate": "fijate", "dime": "decime", "cuéntame": "contame", "explícame": "explicame",
    "avísame": "avisame", "acuérdate": "acordate", "tranquilízate": "tranquilizate",
    "siéntate": "sentate", "mírame": "mirame", "escúchame": "escuchame", "dímelo": "decímelo",
    "hazlo": "hacelo", "haz": "hacé", "ten en cuenta": "tené en cuenta", "sé paciente": "tené paciencia",
}
_TI = re.compile(r"\b(para|a|de|con|en|por|sin|sobre|entre|hacia|según) ti\b", re.IGNORECASE)

# Cómo lo dice un trader argentino. Antes de los números, para que "US30" no
# termine en "us treinta" leído en inglés. Las variantes del bróker
# (US30.cash, US30m, US30Cash) se dicen igual.
PRONUNCIACION: dict[str, str] = {
    "US30": "iu es treinta", "US100": "iu es cien", "US500": "iu es quinientos",
    "NAS100": "Nasdaq", "SPX500": "es en pe quinientos", "GER40": "el DAX", "DE40": "el DAX",
    "XAUUSD": "oro", "XAGUSD": "plata", "EURUSD": "euro dólar", "GBPUSD": "libra dólar",
    "USDJPY": "dólar yen", "USDCAD": "dólar canadiense", "AUDUSD": "dólar australiano",
    "BTCUSD": "bitcoin", "ETHUSD": "ether", "MT5": "MetaTrader cinco", "MT4": "MetaTrader cuatro",
    "SL": "stop loss", "TP": "take profit", "R:R": "riesgo beneficio", "PnL": "resultado",
}
_SUFIJOS_BROKER = r"(?:\.cash|\.pro|\.raw|cash|m|\.a)?"


def _con_mayuscula(original: str, nuevo: str) -> str:
    return nuevo[:1].upper() + nuevo[1:] if original[:1].isupper() else nuevo


def _cargar_extra() -> dict[str, str]:
    """PRONUNCIACION_ARCHIVO: un JSON {"SIMBOLO": "como se dice"} que agrega o pisa."""
    ruta = (os.environ.get("PRONUNCIACION_ARCHIVO") or "").strip()
    if not ruta:
        return {}
    try:
        datos = json.loads(pathlib.Path(ruta).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return {str(k): str(v) for k, v in datos.items()} if isinstance(datos, dict) else {}


def _patrones() -> list[tuple[re.Pattern[str], str]]:
    tabla = {**PRONUNCIACION, **_cargar_extra()}
    salida = []
    for simbolo in sorted(tabla, key=len, reverse=True):
        cuerpo = re.escape(simbolo)
        sufijo = _SUFIJOS_BROKER if simbolo[-1].isdigit() or simbolo.isupper() and len(simbolo) >= 6 else ""
        salida.append((re.compile(rf"(?<![\w.]){cuerpo}{sufijo}(?![\w])", re.IGNORECASE if len(simbolo) > 3 else 0),
                       tabla[simbolo]))
    return salida


_PATRONES = _patrones()
_TUTEO_RE = re.compile(
    r"\b(" + "|".join(sorted((re.escape(k) for k in _TUTEO), key=len, reverse=True)) + r")\b", re.IGNORECASE
)


def a_voseo(texto: str) -> str:
    texto = _TI.sub(lambda m: f"{m.group(1)} vos", texto)
    return _TUTEO_RE.sub(lambda m: _con_mayuscula(m.group(0), _TUTEO[m.group(0).lower()]), texto)


def pronunciar(texto: str) -> str:
    for patron, dicho in _PATRONES:
        texto = patron.sub(dicho, texto)
    return texto


def rioplatense(texto: str) -> str:
    """Voseo y símbolos. Va antes de `normalizar` (números y signos)."""
    return pronunciar(a_voseo(texto))
