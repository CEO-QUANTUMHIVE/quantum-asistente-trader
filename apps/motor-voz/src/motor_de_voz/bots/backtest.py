"""Backtest rapido sobre velas: las senales de `senales.py`, una posicion a la vez.

Reglas (las mismas que el EA generado):
- Entra en la apertura de la vela siguiente a la senal. Compra paga el spread.
- Sale solo por SL o TP, medidos en puntos desde la entrada.
- Si en una misma vela se tocan SL y TP, se asume SL: sin ticks no se sabe
  cual fue primero, y suponer lo mejor infla el resultado.
- Una posicion a la vez: mientras hay una abierta, las senales se ignoran.
- Lo que queda abierto al final se cierra al ultimo cierre y se marca.

Resultados en PUNTOS (y en R, multiplos del riesgo). No en plata: el valor
del punto depende del simbolo y del broker, y eso lo sabe MT5.

Esto es una aproximacion para decidir rapido. El probador de estrategias de
MT5 (con ticks reales, spread y comisiones del broker) es el que manda.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import asdict, dataclass
from typing import Any

from motor_de_voz.bots import senales
from motor_de_voz.bots.especificacion import Especificacion
from motor_de_voz.bots.senales import Vela

OPERACIONES_MINIMAS = 30


@dataclass(frozen=True)
class Operacion:
    lado: str
    entrada_vela: str | int
    entrada: float
    salida_vela: str | int
    salida: float
    motivo: str  # "sl" | "tp" | "fin_de_datos"
    puntos: float
    r: float


def velas_desde(crudas: Sequence[dict[str, Any]]) -> list[Vela]:
    """Convierte velas {time, open, high, low, close} y valida que tengan sentido."""
    velas: list[Vela] = []
    for indice, c in enumerate(crudas):
        try:
            vela = Vela(
                time=c["time"],
                open=float(c["open"]),
                high=float(c["high"]),
                low=float(c["low"]),
                close=float(c["close"]),
            )
        except (KeyError, TypeError, ValueError) as error:
            raise ValueError(f"vela {indice} incompleta: {error}") from None
        if not vela.low <= min(vela.open, vela.close) <= max(vela.open, vela.close) <= vela.high:
            raise ValueError(f"vela {indice} inconsistente (low/high no encierran open/close).")
        velas.append(vela)
    return velas


def inferir_punto(velas: Sequence[Vela]) -> float:
    """El punto por la mayor cantidad de decimales de los precios (aprox.)."""
    decimales = 0
    for v in velas[:200]:
        for precio in (v.open, v.high, v.low, v.close):
            texto = repr(precio)
            if "e" in texto:
                continue
            if "." in texto:
                decimales = max(decimales, len(texto.split(".")[1].rstrip("0")))
    return 10.0 ** -min(decimales, 8)


def correr(
    especificacion: Especificacion,
    velas: Sequence[Vela],
    punto: float | None = None,
    spread_puntos: float = 0.0,
) -> dict[str, Any]:
    if len(velas) < 3:
        raise ValueError("Hacen falta al menos 3 velas para un backtest.")
    advertencias: list[str] = []
    if punto is None:
        punto = inferir_punto(velas)
        advertencias.append(
            f"El tamano del punto ({punto:g}) se dedujo de los decimales de los precios: "
            "confirmalo con MT5 (SYMBOL_POINT), cambia todos los resultados en puntos."
        )
    if punto <= 0:
        raise ValueError("punto tiene que ser mayor que 0.")

    e = especificacion
    operaciones, ambiguas = simular(e, velas, punto, spread_puntos)
    n = len(velas)

    metricas = _metricas(operaciones)
    if ambiguas:
        advertencias.append(
            f"En {ambiguas} operaciones la misma vela toco SL y TP: se conto SL (lo prudente)."
        )
    if metricas["operaciones"] < OPERACIONES_MINIMAS:
        advertencias.append(
            f"Solo {metricas['operaciones']} operaciones: con menos de {OPERACIONES_MINIMAS} "
            "el resultado no es estadisticamente confiable."
        )
    return {
        "estrategia": e.describir(),
        "velas": n,
        "desde": velas[0].time,
        "hasta": velas[-1].time,
        "punto": punto,
        "spread_puntos": spread_puntos,
        **metricas,
        "advertencias": advertencias,
        "aviso": "Backtest aproximado sobre velas, sin ticks ni comisiones. "
        "El probador de estrategias de MT5 es el que manda.",
        "ultimas_operaciones": [asdict(o) for o in operaciones[-10:]],
    }



def simular(
    especificacion: Especificacion,
    velas: Sequence[Vela],
    punto: float,
    spread_puntos: float = 0.0,
    indices: list[int] | None = None,
) -> tuple[list[Operacion], int]:
    """Todas las operaciones (en orden) y cuantas fueron ambiguas (SL y TP en la misma vela).

    `indices`, si se pasa, se llena con el indice de la vela de entrada de cada
    operacion: la fabrica lo usa para separar datos vistos y no vistos.
    """
    e = especificacion
    senal = senales.calcular(e, velas)
    operaciones: list[Operacion] = []
    entradas: list[int] = []
    ambiguas = 0
    i = 0
    n = len(velas)
    while i < n - 1:
        if senal[i] == 0:
            i += 1
            continue
        compra = senal[i] == 1
        j = i + 1
        entrada = velas[j].open + (spread_puntos * punto if compra else 0.0)
        sl = entrada - e.stop_puntos * punto if compra else entrada + e.stop_puntos * punto
        tp = entrada + e.tp_puntos * punto if compra else entrada - e.tp_puntos * punto
        cerrada = False
        k = j
        while k < n:
            v = velas[k]
            # La venta se recompra al ask: el spread se paga al salir.
            ajuste = 0.0 if compra else spread_puntos * punto
            toca_sl = v.low <= sl if compra else v.high + ajuste >= sl
            toca_tp = v.high >= tp if compra else v.low + ajuste <= tp
            if toca_sl or toca_tp:
                if toca_sl and toca_tp:
                    ambiguas += 1
                motivo = "sl" if toca_sl else "tp"
                salida = sl if toca_sl else tp
                operaciones.append(_operacion(e, compra, velas[j], entrada, v, salida, motivo, punto))
                entradas.append(j)
                cerrada = True
                break
            k += 1
        if not cerrada:
            ultima = velas[-1]
            salida = ultima.close - (0.0 if compra else -spread_puntos * punto)
            operaciones.append(_operacion(e, compra, velas[j], entrada, ultima, salida, "fin_de_datos", punto))
            entradas.append(j)
            break
        # La senal de la vela de salida puede abrir la siguiente.
        i = k
    if indices is not None:
        indices.extend(entradas)
    return operaciones, ambiguas


def _operacion(
    e: Especificacion,
    compra: bool,
    vela_entrada: Vela,
    entrada: float,
    vela_salida: Vela,
    salida: float,
    motivo: str,
    punto: float,
) -> Operacion:
    puntos = ((salida - entrada) if compra else (entrada - salida)) / punto
    return Operacion(
        lado="compra" if compra else "venta",
        entrada_vela=vela_entrada.time,
        entrada=round(entrada, 10),
        salida_vela=vela_salida.time,
        salida=round(salida, 10),
        motivo=motivo,
        puntos=round(puntos, 2),
        r=round(puntos / e.stop_puntos, 3),
    )


def _metricas(operaciones: list[Operacion]) -> dict[str, Any]:
    resultados = [o.puntos for o in operaciones]
    ganadoras = [p for p in resultados if p > 0]
    perdedoras = [p for p in resultados if p < 0]
    bruto_ganado = sum(ganadoras)
    bruto_perdido = -sum(perdedoras)
    acumulado = pico = 0.0
    max_dd = 0.0
    racha = racha_max = 0
    for p in resultados:
        acumulado += p
        pico = max(pico, acumulado)
        max_dd = max(max_dd, pico - acumulado)
        racha = racha + 1 if p < 0 else 0
        racha_max = max(racha_max, racha)
    total = len(resultados)
    return {
        "operaciones": total,
        "ganadoras": len(ganadoras),
        "perdedoras": len(perdedoras),
        "tasa_acierto": round(len(ganadoras) / total, 4) if total else None,
        "puntos_netos": round(sum(resultados), 2),
        "r_neto": round(sum(o.r for o in operaciones), 3),
        "factor_beneficio": round(bruto_ganado / bruto_perdido, 3) if bruto_perdido else None,
        "expectativa_puntos": round(sum(resultados) / total, 2) if total else None,
        "max_drawdown_puntos": round(max_dd, 2),
        "racha_perdedora_max": racha_max,
    }
