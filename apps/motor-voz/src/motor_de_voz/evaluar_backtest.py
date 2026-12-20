"""Lee el informe del Strategy Tester de MT5 y dice, sin vender humo, si vale algo.

El informe lo exporta MT5 desde el probador (clic derecho en Backtest >
Informe > HTML o XML). Se lee la tabla de transacciones ("Deals") y todo se
calcula de ahi, no del resumen: el resumen cambia de nombre con el idioma del
terminal y las transacciones dicen lo mismo en cualquier idioma.

Lo que se calcula:
- operaciones cerradas, ganancia neta (beneficio + swap + comision, que es lo
  que cobra el broker; el spread ya esta adentro del precio en el probador),
  factor de beneficio, maximo drawdown y ganancia media por operacion;
- si se pasa el spread por operacion en dinero, cuantos spreads gana en
  promedio cada operacion (menos de 2: fragil en real, donde el spread se abre);
- estabilidad fuera de muestra: las operaciones se parten en tramos seguidos
  (por defecto 4) y se mira cuantos ganan; una ventaja que vive en un solo
  tramo es una racha, no una regla. La prueba de sobreajuste completa (variar
  parametros y walk-forward) es de la fabrica: `estrategia` la adjunta;
- una prueba de suerte: bootstrap de la media bajo la hipotesis "no hay
  ventaja" (operaciones centradas en cero, remuestreadas). Da que tan seguido
  el azar solo saca una media igual o mejor.

VALIDAR CON UN INFORME REAL: los tests usan informes armados a mano con el
formato que documenta MT5 (tabla Deals con columnas Time, Deal, Symbol, Type,
Direction, Volume, Price, Order, Commission, Swap, Profit, Balance, Comment).
Los nombres en castellano son una suposicion: si un informe real no se lee,
el error dice que columnas encontro.

No importa livekit: el test lo ejercita sin red.
"""

from __future__ import annotations

import math
import pathlib
import random
import re
import statistics
import unicodedata
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from html.parser import HTMLParser
from typing import Any

MINIMO_OPERACIONES = 100
REMUESTREOS = 2000
EXTENSIONES = {".htm", ".html", ".xml"}

# Columnas de la tabla Deals: nombre normalizado -> campo. Ingles y castellano.
_COLUMNAS = {
    "direction": "direccion",
    "direccion": "direccion",
    "profit": "beneficio",
    "beneficio": "beneficio",
    "ganancia": "beneficio",
    "commission": "comision",
    "comision": "comision",
    "swap": "swap",
    "type": "tipo",
    "tipo": "tipo",
}
_SALIDAS = {"out", "in/out", "out by", "salida", "entrada/salida"}
_ENTRADAS = {"in", "entrada"}


class InformeIlegible(ValueError):
    """El archivo no tiene una tabla de transacciones que se pueda leer."""


def _normal(texto: str) -> str:
    t = unicodedata.normalize("NFKD", texto.strip().lower())
    return "".join(c for c in t if not unicodedata.combining(c)).rstrip(":").strip()


def _numero(texto: str) -> float:
    t = texto.replace("\xa0", "").replace(" ", "").strip()
    if not t:
        return 0.0
    if "," in t and "." in t:
        # el separador que aparece ultimo es el decimal
        t = t.replace(",", "") if t.rfind(".") > t.rfind(",") else t.replace(".", "").replace(",", ".")
    elif "," in t:
        t = t.replace(",", ".")
    try:
        return float(t)
    except ValueError:
        return 0.0


def _decodificar(datos: bytes) -> str:
    if datos.startswith((b"\xff\xfe", b"\xfe\xff")) or datos[:200].count(b"\x00") > 20:
        return datos.decode("utf-16", errors="replace")
    return datos.decode("utf-8-sig", errors="replace")


class _Tablas(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.filas: list[list[str]] = []
        self._fila: list[str] | None = None
        self._celda: list[str] | None = None

    def handle_starttag(self, tag: str, attrs: Any) -> None:
        if tag == "tr":
            self._fila = []
        elif tag in ("td", "th") and self._fila is not None:
            self._celda = []

    def handle_endtag(self, tag: str) -> None:
        if tag in ("td", "th") and self._fila is not None and self._celda is not None:
            self._fila.append(" ".join("".join(self._celda).split()))
            self._celda = None
        elif tag == "tr" and self._fila is not None:
            self.filas.append(self._fila)
            self._fila = None

    def handle_data(self, data: str) -> None:
        if self._celda is not None:
            self._celda.append(data)


def filas_de(texto: str) -> list[list[str]]:
    """Las filas de todas las tablas, como listas de texto. HTML o XML de Excel 2003."""
    if "<Workbook" in texto or "urn:schemas-microsoft-com:office:spreadsheet" in texto:
        try:
            raiz = ET.fromstring(texto.encode("utf-8"))
        except ET.ParseError as error:
            raise InformeIlegible(f"el XML no se pudo leer: {error}") from error
        filas = []
        for fila in raiz.iter():
            if fila.tag.endswith("}Row") or fila.tag == "Row":
                celdas = [
                    "".join(d.itertext()).strip()
                    for d in fila.iter()
                    if d.tag.endswith("}Data") or d.tag == "Data"
                ]
                filas.append(celdas)
        return filas
    parser = _Tablas()
    parser.feed(texto)
    return parser.filas


@dataclass
class Transacciones:
    netos: list[float]          # una por operacion cerrada: beneficio + swap + comision
    comision_entradas: float    # comision cobrada al abrir (se suma al total)
    deposito: float             # saldo inicial, si el informe lo trae


def transacciones(filas: list[list[str]]) -> Transacciones:
    for i, fila in enumerate(filas):
        indices = {}
        for j, celda in enumerate(fila):
            campo = _COLUMNAS.get(_normal(celda))
            if campo and campo not in indices:
                indices[campo] = j
        if "direccion" in indices and "beneficio" in indices:
            break
    else:
        vistas = sorted({_normal(c) for f in filas for c in f if c and len(c) < 20})[:30]
        raise InformeIlegible(
            "no encontre la tabla de transacciones (hacen falta las columnas Direction y Profit). "
            f"Columnas vistas: {', '.join(vistas) or 'ninguna'}"
        )

    netos: list[float] = []
    comision_entradas = 0.0
    deposito = 0.0
    ancho = max(indices.values()) + 1
    for fila in filas[i + 1 :]:
        if len(fila) < ancho:
            if netos:
                break   # termino la tabla
            continue
        direccion = _normal(fila[indices["direccion"]])
        beneficio = _numero(fila[indices["beneficio"]])
        comision = _numero(fila[indices["comision"]]) if "comision" in indices else 0.0
        swap = _numero(fila[indices["swap"]]) if "swap" in indices else 0.0
        tipo = _normal(fila[indices["tipo"]]) if "tipo" in indices else ""
        if tipo == "balance" and not netos:
            deposito += beneficio
        elif direccion in _SALIDAS:
            netos.append(beneficio + swap + comision)
        elif direccion in _ENTRADAS:
            comision_entradas += comision + swap
    if not netos:
        raise InformeIlegible("la tabla de transacciones no tiene ninguna operacion cerrada")
    return Transacciones(netos, comision_entradas, deposito)


def probabilidad_azar(netos: list[float], remuestreos: int = REMUESTREOS, semilla: int = 0) -> float:
    """Que tan seguido sale una media igual o mejor si en realidad no hay ventaja.

    Bootstrap: se centran las operaciones en cero (la hipotesis de que no hay
    ventaja) y se remuestrean con reposicion.
    """
    n = len(netos)
    media = statistics.fmean(netos)
    centrados = [x - media for x in netos]
    azar = random.Random(semilla)
    iguales_o_mejores = sum(
        1 for _ in range(remuestreos) if statistics.fmean(azar.choices(centrados, k=n)) >= media
    )
    return (iguales_o_mejores + 1) / (remuestreos + 1)


def estabilidad(netos: list[float], tramos: int = 4) -> dict[str, Any]:
    """Las operaciones en `tramos` bloques seguidos: cuantos ganan y cuanto aporta el mejor.

    Si un solo bloque explica toda la ganancia, el resultado depende de un
    periodo y no se sostiene fuera de el.
    """
    n = len(netos)
    tramos = max(1, min(int(tramos), n))
    largo = n // tramos
    bloques = [netos[k * largo: n if k == tramos - 1 else (k + 1) * largo] for k in range(tramos)]
    sumas = [round(sum(b), 2) for b in bloques]
    neto = sum(netos)
    mejor = max(sumas) if sumas else 0.0
    return {
        "tramos": sumas,
        "tramos_ganadores": f"{sum(1 for x in sumas if x > 0)}/{len(sumas)}",
        "peso_del_mejor_tramo": round(mejor / neto, 2) if neto > 0 else None,
    }


def evaluar(trans: Transacciones, spread_por_operacion: float = 0.0) -> dict[str, Any]:
    netos = trans.netos
    n = len(netos)
    # La comision de entrada se reparte entre las operaciones para la media.
    por_operacion = [x + trans.comision_entradas / n for x in netos]
    neto = sum(por_operacion)
    ganado = sum(x for x in por_operacion if x > 0)
    perdido = -sum(x for x in por_operacion if x < 0)
    factor = ganado / perdido if perdido > 0 else math.inf
    saldo = pico = trans.deposito
    dd = dd_pct = 0.0
    for x in por_operacion:
        saldo += x
        pico = max(pico, saldo)
        if pico - saldo > dd:
            dd = pico - saldo
            dd_pct = dd / pico * 100 if pico > 0 else 0.0
    media = neto / n
    desvio = statistics.stdev(por_operacion) if n > 1 else 0.0
    t = media / (desvio / math.sqrt(n)) if desvio > 0 else 0.0
    p = probabilidad_azar(por_operacion) if n > 1 else 1.0
    return {
        "operaciones": n,
        "ganancia_neta": round(neto, 2),
        "factor_beneficio": round(factor, 2) if math.isfinite(factor) else None,
        "drawdown_maximo": round(dd, 2),
        "drawdown_maximo_pct": round(dd_pct, 1) if trans.deposito > 0 else None,
        "media_por_operacion": round(media, 2),
        "acierto_pct": round(sum(1 for x in por_operacion if x > 0) / n * 100, 1),
        "t": round(t, 2),
        "probabilidad_azar": round(p, 3),
        "spreads_por_operacion": round(media / spread_por_operacion, 2) if spread_por_operacion > 0 else None,
        "veredicto": veredicto(n, neto, p, media, spread_por_operacion),
        "estabilidad": estabilidad(por_operacion),
    }


def veredicto(n: int, neto: float, p: float, media: float, spread: float) -> str:
    if neto <= 0:
        base = "Perdió plata en el período: así como está, no sirve."
    elif n < MINIMO_OPERACIONES:
        base = f"Ganó, pero con {n} operaciones no alcanza para concluir: hacen falta al menos {MINIMO_OPERACIONES}."
    elif p < 0.05:
        base = "Ganó y es poco probable que sea solo suerte. Igual falta probarla en otro período sin tocar nada."
    elif p < 0.2:
        base = "Ganó, pero podría ser suerte: el azar solo da algo parecido bastante seguido."
    else:
        base = "Ganó, pero el resultado se explica fácil por azar: no muestra ventaja."
    if neto > 0 and spread > 0 and media < 2 * spread:
        base += " Además gana menos de dos spreads por operación: en real, con el spread abierto, se la come."
    return base


def para_voz(r: dict[str, Any]) -> str:
    """Corto, para escuchar: lo que importa, redondeado."""
    partes = [
        r["veredicto"],
        f"{r['operaciones']} operaciones, ganancia neta de {r['ganancia_neta']:.0f}, "
        f"{r['acierto_pct']:.0f} por ciento ganadoras.",
    ]
    if r["factor_beneficio"] is not None:
        partes.append(f"Factor de beneficio {r['factor_beneficio']:.2f}.")
    dd = f"Peor caída {r['drawdown_maximo']:.0f}"
    if r["drawdown_maximo_pct"] is not None:
        dd += f", un {r['drawdown_maximo_pct']:.0f} por ciento"
    partes.append(dd + ".")
    partes.append(f"Probabilidad de que el azar dé algo así o mejor: {r['probabilidad_azar'] * 100:.0f} por ciento.")
    return " ".join(partes)


def informe_mas_nuevo(carpeta: pathlib.Path) -> pathlib.Path:
    archivos = [p for p in carpeta.iterdir() if p.is_file() and p.suffix.lower() in EXTENSIONES]
    if not archivos:
        raise InformeIlegible(f"no hay informes .html ni .xml en {carpeta}")
    return max(archivos, key=lambda p: p.stat().st_mtime)


def evaluar_archivo(ruta: str, spread_por_operacion: float = 0.0) -> dict[str, Any]:
    camino = pathlib.Path(ruta).expanduser()
    if camino.is_dir():
        camino = informe_mas_nuevo(camino)
    if camino.suffix.lower() not in EXTENSIONES:
        raise InformeIlegible(f"{camino.name}: el informe tiene que ser .html o .xml")
    if not camino.is_file():
        raise InformeIlegible(f"no existe {camino}")
    resultado = evaluar(transacciones(filas_de(_decodificar(camino.read_bytes()))), spread_por_operacion)
    resultado["archivo"] = str(camino)
    return resultado


def sobreajuste_de(estrategia: str) -> dict[str, Any] | None:
    """El veredicto de la prueba de sobreajuste que la fabrica guardo para esa estrategia."""
    from motor_de_voz.fabrica.registro import Registro, ruta_registro

    reg = Registro(ruta_registro())
    try:
        c = reg.ver(estrategia.strip())
    finally:
        reg.cerrar()
    if c is None:
        return {"mensaje": f"la fabrica no tiene una estrategia {estrategia.strip()}"}
    return (c.get("referencia") or {}).get("sobreajuste") or {
        "mensaje": "la fabrica todavia no corrio la prueba de sobreajuste (trader_fabrica probar_sobreajuste)"}


def registrar() -> list[Any]:
    from livekit.agents import llm

    @llm.function_tool(
        description=(
            "Evalua el informe de un backtest del Strategy Tester de MT5 (archivo .html o .xml que "
            "exporta el probador, o una carpeta: toma el mas nuevo) y dice si el resultado vale algo: "
            "operaciones, ganancia neta con comision y swap, factor de beneficio, peor caida y que tan "
            "probable es que sea suerte, y si la ganancia se sostiene en los distintos tramos. "
            "spread_por_operacion es opcional, en dinero de la cuenta. estrategia (opcional): nombre de la "
            "fabrica para sumar su prueba de sobreajuste (pasa, dudosa o sobreajustada). "
            "Contale el veredicto a la persona tal cual, sin hacerlo sonar mejor."
        )
    )
    async def trader_evaluar_backtest(ruta: str, spread_por_operacion: float = 0.0, estrategia: str = "") -> str:
        import asyncio
        import json

        try:
            resultado = await asyncio.to_thread(evaluar_archivo, ruta, spread_por_operacion)
        except (InformeIlegible, OSError) as error:
            return json.dumps({"ok": False, "tipo": "VALIDATION_ERROR", "mensaje": str(error)}, ensure_ascii=False)
        if estrategia.strip():
            try:
                resultado["sobreajuste"] = await asyncio.to_thread(sobreajuste_de, estrategia)
            except Exception as error:  # noqa: BLE001 - el informe vale igual; se dice por que falto
                resultado["sobreajuste"] = {"mensaje": f"no se pudo leer la fabrica: {error}"}
        return json.dumps({"ok": True, "resumen": para_voz(resultado), **resultado}, ensure_ascii=False)

    return [trader_evaluar_backtest]
