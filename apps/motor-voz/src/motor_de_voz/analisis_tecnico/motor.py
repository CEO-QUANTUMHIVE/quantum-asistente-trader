"""Entrada estable del motor técnico para payloads OHLCV de Electron."""

from __future__ import annotations

from .indicadores import atr, bollinger, donchian, ema, macd, rsi, sma, supertrend
from .patrones import detectar_patrones

CAMPOS = ("time", "open", "high", "low", "close", "volume")


def _normalizar(velas: list[dict]) -> list[dict[str, float]]:
    if not isinstance(velas, list) or not velas:
        raise ValueError("velas debe ser una lista OHLCV no vacía")
    salida: list[dict[str, float]] = []
    for indice, vela in enumerate(velas):
        if not isinstance(vela, dict) or any(campo not in vela for campo in CAMPOS[:5]):
            raise ValueError(f"vela {indice} no cumple el contrato OHLCV")
        normalizada = {campo: float(vela.get(campo, 0)) for campo in CAMPOS}
        if normalizada["high"] < normalizada["low"]:
            raise ValueError(f"vela {indice} tiene high menor que low")
        if not normalizada["low"] <= normalizada["open"] <= normalizada["high"]:
            raise ValueError(f"vela {indice} tiene open fuera del rango")
        if not normalizada["low"] <= normalizada["close"] <= normalizada["high"]:
            raise ValueError(f"vela {indice} tiene close fuera del rango")
        salida.append(normalizada)
    return salida


def _ultimo(serie: list[float | int | None]) -> float | int | None:
    return next((valor for valor in reversed(serie) if valor is not None), None)


def analizar_ohlcv(velas: list[dict]) -> dict[str, object]:
    datos = _normalizar(velas)
    cierres = [vela["close"] for vela in datos]
    maximos = [vela["high"] for vela in datos]
    minimos = [vela["low"] for vela in datos]
    bb = bollinger(cierres)
    resultado_macd = macd(cierres)
    resultado_donchian = donchian(maximos, minimos)
    resultado_supertrend = supertrend(maximos, minimos, cierres)
    return {
        "success": True,
        "bar_count": len(datos),
        "period": {"from": datos[0]["time"], "to": datos[-1]["time"]},
        "last_close": cierres[-1],
        "indicators": {
            "sma_20": _ultimo(sma(cierres, 20)),
            "ema_20": _ultimo(ema(cierres, 20)),
            "rsi_14": _ultimo(rsi(cierres, 14)),
            "atr_14": _ultimo(atr(maximos, minimos, cierres, 14)),
            "bollinger": {clave: _ultimo(serie) for clave, serie in bb.items()},
            "macd": {clave: _ultimo(serie) for clave, serie in resultado_macd.items()},
            "donchian": {clave: _ultimo(serie) for clave, serie in resultado_donchian.items()},
            "supertrend": {clave: _ultimo(serie) for clave, serie in resultado_supertrend.items()},
        },
        "patterns": detectar_patrones(datos),
        "source": "ohlcv_local",
        "disclaimer": "Cálculo descriptivo; no es una señal ni una orden.",
    }
