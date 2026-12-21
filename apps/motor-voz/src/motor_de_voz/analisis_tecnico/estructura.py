"""Estructura del precio calculada con velas reales: fractales, swings,
tendencia y Fibonacci.

Prueba de la 0.7.2 en la PC (Sergio, 21/12/2026): el asistente no sabia que era
"el ultimo fractal alcista", marcaba mal el 50 % y no veia las tendencias.
Nada de eso se tiene que leer de una foto ni adivinar: sale de las velas.

Convenciones (las de Bill Williams y el indicador Fractals de MT5):

- Fractal alcista (superior): una vela cuyo maximo es mayor que el de las
  `n` velas de cada lado. Es la flecha de arriba en MT5.
- Fractal bajista (inferior): una vela cuyo minimo es menor que el de las `n`
  velas de cada lado. Es la flecha de abajo.
- Un fractal recien se confirma cuando cerraron las `n` velas de la derecha:
  las ultimas `n` velas nunca son fractal confirmado.

Si la persona llama "alcista" a otra cosa, manda lo que ella diga (memoria);
por eso cada fractal sale tambien como "superior" o "inferior".

Swings: los fractales alternados (un maximo, un minimo, un maximo...). Si hay
dos del mismo lado seguidos queda el mas extremo.

Tendencia: la de los dos ultimos maximos y los dos ultimos minimos de swing.
Maximos y minimos mas altos = alcista; mas bajos = bajista; otra cosa = lateral.

Fibonacci: el 0 % es el final del tramo y el 100 % el inicio (como lo dibuja
TradingView al tirarlo del minimo al maximo: el retroceso se mide desde el
maximo). El 50 % es siempre el punto medio.

No importa livekit: se prueba solo.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

NIVELES_RETROCESO = (0.0, 0.236, 0.382, 0.5, 0.618, 0.786, 1.0)
NIVELES_EXTENSION = (1.272, 1.618)


@dataclass(frozen=True)
class Punto:
    indice: int
    time: Any
    precio: float
    tipo: str  # "maximo" | "minimo"
    confirmado: bool = True


def _campo(vela: Any, nombre: str) -> Any:
    return vela[nombre] if isinstance(vela, dict) else getattr(vela, nombre)


def fractales(velas: Sequence[Any], n: int = 2) -> list[Punto]:
    """Todos los fractales confirmados, en orden. `n` velas de cada lado (MT5 usa 2)."""
    if n < 1:
        raise ValueError("n tiene que ser 1 o mas")
    altos = [float(_campo(v, "high")) for v in velas]
    bajos = [float(_campo(v, "low")) for v in velas]
    salida: list[Punto] = []
    for i in range(n, len(velas) - n):
        izq_h, der_h = altos[i - n : i], altos[i + 1 : i + n + 1]
        izq_l, der_l = bajos[i - n : i], bajos[i + 1 : i + n + 1]
        # Estricto a la derecha y >= a la izquierda: con dos maximos iguales
        # seguidos cuenta uno solo (el primero), como el indicador de MT5.
        if altos[i] > max(der_h) and altos[i] >= max(izq_h):
            salida.append(Punto(i, _campo(velas[i], "time"), altos[i], "maximo"))
        if bajos[i] < min(der_l) and bajos[i] <= min(izq_l):
            salida.append(Punto(i, _campo(velas[i], "time"), bajos[i], "minimo"))
    return salida


def swings(puntos: Sequence[Punto]) -> list[Punto]:
    """Maximos y minimos alternados; de dos seguidos del mismo lado, el mas extremo."""
    salida: list[Punto] = []
    for p in sorted(puntos, key=lambda x: (x.indice, x.tipo != "maximo")):
        if salida and salida[-1].tipo == p.tipo:
            previo = salida[-1]
            mas_extremo = p.precio > previo.precio if p.tipo == "maximo" else p.precio < previo.precio
            if mas_extremo:
                salida[-1] = p
            continue
        salida.append(p)
    return salida


def tendencia(puntos_swing: Sequence[Punto]) -> dict[str, Any]:
    maximos = [p for p in puntos_swing if p.tipo == "maximo"][-2:]
    minimos = [p for p in puntos_swing if p.tipo == "minimo"][-2:]
    if len(maximos) < 2 or len(minimos) < 2:
        return {"direccion": "sin_datos", "motivo": "hacen falta dos maximos y dos minimos de swing"}
    sube_max = maximos[1].precio > maximos[0].precio
    sube_min = minimos[1].precio > minimos[0].precio
    baja_max = maximos[1].precio < maximos[0].precio
    baja_min = minimos[1].precio < minimos[0].precio
    if sube_max and sube_min:
        direccion, motivo = "alcista", "maximos y minimos mas altos"
    elif baja_max and baja_min:
        direccion, motivo = "bajista", "maximos y minimos mas bajos"
    else:
        direccion, motivo = "lateral", "maximos y minimos sin la misma direccion"
    return {
        "direccion": direccion,
        "motivo": motivo,
        "maximos": [maximos[0].precio, maximos[1].precio],
        "minimos": [minimos[0].precio, minimos[1].precio],
    }


def fibonacci(inicio: float, fin: float, decimales: int = 5) -> dict[str, Any]:
    """Niveles de un tramo de `inicio` a `fin` (el retroceso se mide desde `fin`)."""
    inicio, fin = float(inicio), float(fin)
    if inicio == fin:
        raise ValueError("inicio y fin no pueden ser el mismo precio")
    rango = fin - inicio
    niveles = {
        f"{nivel * 100:g}%": round(fin - rango * nivel, decimales)
        for nivel in (*NIVELES_RETROCESO, *NIVELES_EXTENSION)
    }
    return {
        "inicio": inicio,
        "fin": fin,
        "sentido": "alcista" if rango > 0 else "bajista",
        "niveles": niveles,
        "50%": round((inicio + fin) / 2, decimales),
    }


def _decimales(velas: Sequence[Any]) -> int:
    muestra = [str(float(_campo(v, "close"))) for v in velas[-20:]]
    return max((len(s.split(".")[1].rstrip("0")) for s in muestra if "." in s), default=2)


def _punto(p: Punto | None, total: int) -> dict[str, Any] | None:
    if p is None:
        return None
    return {"precio": p.precio, "time": p.time, "velas_atras": total - 1 - p.indice}


def resumir(velas: Sequence[Any], n: int = 2, cantidad_swings: int = 6) -> dict[str, Any]:
    """Todo lo que el asistente necesita para hablar de la estructura, en poco texto."""
    if len(velas) < 2 * n + 3:
        raise ValueError(f"hacen falta al menos {2 * n + 3} velas")
    total = len(velas)
    todos = fractales(velas, n)
    ultimo_sup = next((p for p in reversed(todos) if p.tipo == "maximo"), None)
    ultimo_inf = next((p for p in reversed(todos) if p.tipo == "minimo"), None)
    puntos_swing = swings(todos)
    dec = _decimales(velas)
    resumen: dict[str, Any] = {
        "velas": total,
        "ultimo_cierre": float(_campo(velas[-1], "close")),
        "ultima_vela": _campo(velas[-1], "time"),
        "fractal_alcista": _punto(ultimo_sup, total),
        "fractal_bajista": _punto(ultimo_inf, total),
        "convencion_fractales": (
            f"Bill Williams/MT5 con {n} velas por lado: alcista = fractal superior (maximo), "
            f"bajista = fractal inferior (minimo). Las ultimas {n} velas todavia no confirman fractal."
        ),
        "swings": [
            {"tipo": p.tipo, "precio": p.precio, "time": p.time, "velas_atras": total - 1 - p.indice}
            for p in puntos_swing[-cantidad_swings:]
        ],
        "tendencia": tendencia(puntos_swing),
    }
    if len(puntos_swing) >= 2:
        a, b = puntos_swing[-2], puntos_swing[-1]
        tramo = fibonacci(a.precio, b.precio, dec)
        tramo["desde_time"], tramo["hasta_time"] = a.time, b.time
        resumen["fibonacci_ultimo_tramo"] = tramo
    return resumen
