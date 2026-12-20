"""Velas historicas para la fabrica: del CSV que exporta MT5 o del MCP de MT5.

Lo mejor es el CSV del script `eas/fabrica/QH_ExportarVelas.mq5` (lo corre la
PC en el MetaTrader del broker, por ejemplo Exness): trae cada vela con el
SPREAD real que tuvo ese minuto, en puntos, y SYMBOL_POINT en la cabecera.
Con eso los costos del backtest salen del broker y no de una suposicion:
`spread_de` toma el percentil 75 del spread en el horario de la estrategia
(conservador: en la apertura de NY el spread se abre).

El deslizamiento NO esta en el historial de ningun broker: se mide con las
operaciones de la demo (`deslizamiento_medido`) y mientras tanto va un valor
prudente que pone quien corre la fabrica.

Tambien lee el export manual de MT5 (Simbolos > Barras > Exportar, separado
por tabulaciones con <DATE> <TIME> ... <SPREAD>) y un CSV generico con
time,open,high,low,close[,spread].
"""

from __future__ import annotations

import csv
import io
import pathlib
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from motor_de_voz.bots.backtest import velas_desde
from motor_de_voz.bots.especificacion import Especificacion
from motor_de_voz.bots.senales import Vela, hora_de


class DatosInvalidos(ValueError):
    pass


@dataclass
class Historial:
    simbolo: str
    temporalidad: str
    punto: float | None
    velas: list[Vela]
    spreads: list[float]  # en puntos, uno por vela (vacio si el archivo no lo trae)
    fuente: str


def _normal(nombre: str) -> str:
    return nombre.strip().strip("<>").lower()


def leer_csv(ruta: str | pathlib.Path) -> Historial:
    camino = pathlib.Path(ruta).expanduser()
    if not camino.is_file():
        raise DatosInvalidos(f"no existe {camino}")
    crudo = camino.read_bytes()
    texto = crudo.decode("utf-16") if crudo[:2] in (b"\xff\xfe", b"\xfe\xff") else crudo.decode("utf-8-sig")
    return leer_texto(texto, fuente=str(camino))


def leer_texto(texto: str, fuente: str = "") -> Historial:
    meta: dict[str, str] = {}
    lineas = []
    for linea in texto.splitlines():
        if linea.startswith("#"):
            clave, _, valor = linea[1:].partition("=")
            meta[clave.strip().lower()] = valor.strip()
        elif linea.strip():
            lineas.append(linea)
    if not lineas:
        raise DatosInvalidos("el archivo no tiene velas")
    separador = "\t" if "\t" in lineas[0] else (";" if lineas[0].count(";") > lineas[0].count(",") else ",")
    lector = csv.reader(io.StringIO("\n".join(lineas)), delimiter=separador)
    cabecera = [_normal(c) for c in next(lector)]
    pos = {c: i for i, c in enumerate(cabecera)}
    for falta in ("open", "high", "low", "close"):
        if falta not in pos:
            raise DatosInvalidos(f"falta la columna {falta}; columnas: {', '.join(cabecera)}")
    if "time" not in pos and "date" not in pos:
        raise DatosInvalidos("falta la columna time (o date y time)")
    crudas, spreads = [], []
    for fila in lector:
        if not fila:
            continue
        if "date" in pos:
            tiempo = fila[pos["date"]] + (" " + fila[pos["time"]] if "time" in pos else "")
        else:
            tiempo = fila[pos["time"]]
        tiempo = tiempo.strip()
        crudas.append({"time": int(tiempo) if tiempo.isdigit() else tiempo,
                       **{k: fila[pos[k]] for k in ("open", "high", "low", "close")}})
        if "spread" in pos:
            spreads.append(float(fila[pos["spread"]] or 0))
    velas = velas_desde(crudas)
    punto = float(meta["point"]) if meta.get("point") else None
    return Historial(meta.get("symbol", ""), meta.get("timeframe", ""), punto, velas, spreads, fuente)


def velas_de_mcp(respuesta: Any) -> list[Vela]:
    """Velas de `get_chart_history` del MCP de MT5 (por `trader_mt5`).

    SIN PROBAR con una respuesta real: se acepta lista de objetos con
    time/open/high/low/close (o t/o/h/l/c), bajo la clave history o adentro
    de "resultado"/"result"/"data". Si no se entiende, el error lo dice.
    """
    datos = respuesta
    for _ in range(4):
        if isinstance(datos, dict):
            for clave in ("history", "resultado", "result", "data", "content", "raw"):
                if clave in datos:
                    datos = datos[clave]
                    break
            else:
                break
        if isinstance(datos, str):
            import json

            try:
                datos = json.loads(datos)
            except ValueError:
                break
    if not isinstance(datos, list) or not datos:
        raise DatosInvalidos("el MCP no devolvio una lista de velas en history")
    alias = {"t": "time", "o": "open", "h": "high", "l": "low", "c": "close"}
    crudas = []
    for v in datos:
        if not isinstance(v, dict):
            raise DatosInvalidos("cada vela tiene que ser un objeto con time, open, high, low y close")
        crudas.append({alias.get(k.lower(), k.lower()): x for k, x in v.items()})
    return velas_desde(crudas)


def spread_de(h: Historial, e: Especificacion, percentil: float = 0.75) -> float | None:
    """El spread (puntos) que pago el broker en el horario de la estrategia."""
    if not h.spreads:
        return None
    valores = sorted(
        s for v, s in zip(h.velas, h.spreads) if s > 0 and e.abre_a_las(hora_de(v.time))
    )
    if not valores:
        return None
    return float(valores[min(len(valores) - 1, int(len(valores) * percentil))])


def deslizamiento_medido(pedidos: Sequence[float], ejecutados: Sequence[float], compras: Sequence[bool],
                         punto: float) -> float | None:
    """Deslizamiento medio en puntos (positivo = en contra), de operaciones reales de la demo."""
    if not pedidos or punto <= 0:
        return None
    total = 0.0
    for pedido, real, compra in zip(pedidos, ejecutados, compras):
        total += ((real - pedido) if compra else (pedido - real)) / punto
    return round(total / len(pedidos), 2)
