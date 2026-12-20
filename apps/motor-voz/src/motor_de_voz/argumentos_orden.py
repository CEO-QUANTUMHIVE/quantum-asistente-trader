"""Los argumentos de una orden, tal como los escribe el modelo.

Qwen manda `tipo: "market"`, `stop_loss: ""` o el numero entre comillas. Con el
esquema cerrado, Groq rechaza la llamada entera y la orden se pierde. Aca se
aceptan esas formas y se traducen. Lo que no se entiende no se adivina: es un
error que el modelo lee, nunca una orden distinta de la pedida.
"""

from __future__ import annotations

import math

LADOS = {"compra": "compra", "comprar": "compra", "buy": "compra", "long": "compra",
         "venta": "venta", "vender": "venta", "sell": "venta", "short": "venta"}
TIPOS = {"mercado": "mercado", "a mercado": "mercado", "market": "mercado",
         "limite": "limite", "límite": "limite", "limit": "limite",
         "stop": "stop"}
VACIOS = {"", "null", "none", "ninguno"}


def _buscar(valor: str, opciones: dict[str, str]) -> str | None:
    """La opcion exacta, o la unica que empieza asi: Qwen corta palabras ("merc")."""
    texto = valor.strip().lower()
    if texto in opciones:
        return opciones[texto]
    posibles = {v for k, v in opciones.items() if len(texto) >= 3 and k.startswith(texto)}
    return posibles.pop() if len(posibles) == 1 else None


def lado(valor: str) -> str:
    encontrado = _buscar(valor, LADOS)
    if encontrado is None:
        raise ValueError(f"lado tiene que ser compra o venta, no {valor!r}.")
    return encontrado


def tipo(valor: str) -> str:
    encontrado = _buscar(valor, TIPOS)
    if encontrado is None:
        raise ValueError(f"tipo tiene que ser mercado, limite o stop, no {valor!r}.")
    return encontrado


def numero(nombre: str, valor: float | str | None) -> float | None:
    """None si no vino. Un texto que no es un numero es un error, no "sin stop"."""
    if valor is None or (isinstance(valor, str) and valor.strip().lower() in VACIOS):
        return None
    try:
        n = float(valor)
    except ValueError:
        n = math.nan
    if not math.isfinite(n):
        raise ValueError(f"{nombre} tiene que ser un numero con punto decimal, no {valor!r}.")
    return n
