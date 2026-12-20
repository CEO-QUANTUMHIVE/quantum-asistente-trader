"""Cuando hay senal, vela por vela. La MISMA regla que escribe `mql5.py`.

Se evalua sobre velas CERRADAS: la senal de la vela i se ejecuta en la
apertura de la vela i+1. Asi lo hace el EA (mira las velas 1 y 2 al abrir
una vela nueva) y asi no hay mirar el futuro.

Los indicadores son los de `analisis_tecnico.indicadores` (EMA con semilla
SMA, RSI de Wilder). En las primeras velas pueden diferir un poco de los de
MT5, que arrancan distinto: por eso el backtest de MT5 es el que manda.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime

from motor_de_voz.analisis_tecnico.indicadores import bollinger, ema, rsi, sma
from motor_de_voz.bots.especificacion import Especificacion


@dataclass(frozen=True)
class Vela:
    time: str | int
    open: float
    high: float
    low: float
    close: float


def calcular(especificacion: Especificacion, velas: Sequence[Vela]) -> list[int]:
    """Una senal por vela: 1 compra, -1 venta, 0 nada. Ya filtrada por lado."""
    cierres = [v.close for v in velas]
    n = len(velas)
    salida = [0] * n
    e = especificacion

    if e.tipo == "cruce_medias":
        media = ema if e.tipo_media == "ema" else sma
        rapida, lenta = media(cierres, e.media_rapida), media(cierres, e.media_lenta)
        for i in range(1, n):
            r0, r1, l0, l1 = rapida[i - 1], rapida[i], lenta[i - 1], lenta[i]
            if None in (r0, r1, l0, l1):
                continue
            if r0 <= l0 and r1 > l1:
                salida[i] = 1
            elif r0 >= l0 and r1 < l1:
                salida[i] = -1
    elif e.tipo == "rsi":
        valores = rsi(cierres, e.rsi_periodo)
        for i in range(1, n):
            v0, v1 = valores[i - 1], valores[i]
            if v0 is None or v1 is None:
                continue
            if v0 < e.rsi_sobreventa <= v1:
                salida[i] = 1
            elif v0 > e.rsi_sobrecompra >= v1:
                salida[i] = -1
    elif e.tipo == "bollinger_rebote":
        # Rebote: la vela pincha la banda con la mecha y cierra adentro.
        bandas = bollinger(cierres, e.bollinger_periodo, e.bollinger_desviaciones)
        for i in range(n):
            sup, inf = bandas["upper"][i], bandas["lower"][i]
            if sup is None or inf is None:
                continue
            v = velas[i]
            if v.low <= inf < v.close:
                salida[i] = 1
            elif v.high >= sup > v.close:
                salida[i] = -1
    else:  # ruptura
        k = e.ruptura_velas
        for i in range(k, n):
            maximo = max(v.high for v in velas[i - k : i])
            minimo = min(v.low for v in velas[i - k : i])
            if velas[i].close > maximo:
                salida[i] = 1
            elif velas[i].close < minimo:
                salida[i] = -1

    if e.con_horario:
        # La senal de la vela i entra en la apertura de i+1: el horario se
        # mide ahi, igual que el EA mira la hora del servidor al abrir.
        for i in range(n):
            if salida[i] and (i + 1 >= n or not e.abre_a_las(hora_de(velas[i + 1].time))):
                salida[i] = 0

    if e.lado == "compra":
        salida = [s if s == 1 else 0 for s in salida]
    elif e.lado == "venta":
        salida = [s if s == -1 else 0 for s in salida]
    return salida


def hora_de(tiempo: str | int | float) -> int:
    """La hora (0-23) de una vela: segundos o milisegundos epoch, o texto.

    Texto: ISO ("2026-03-02T14:30:00") o el de MT5 ("2026.03.02 14:30").
    Se toma la hora tal cual viene: las velas exportadas de MT5 estan en hora
    del servidor, que es la que usa el EA.
    """
    if isinstance(tiempo, (int, float)):
        segundos = tiempo / 1000 if tiempo > 10**11 else tiempo
        return datetime.fromtimestamp(segundos, UTC).hour
    texto = str(tiempo).strip()
    if texto.isdigit():
        return hora_de(int(texto))
    texto = texto.replace(".", "-", 2) if texto[:4].isdigit() and texto[4:5] == "." else texto
    return datetime.fromisoformat(texto.replace(" ", "T", 1)).hour
