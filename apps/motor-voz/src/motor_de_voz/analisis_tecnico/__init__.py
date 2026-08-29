"""Cálculo técnico puro sobre OHLCV, sin red ni dependencias pesadas."""

from .indicadores import atr, bollinger, donchian, ema, macd, rsi, sma, supertrend
from .motor import analizar_ohlcv
from .patrones import detectar_patrones

__all__ = [
    "analizar_ohlcv",
    "atr",
    "bollinger",
    "detectar_patrones",
    "donchian",
    "ema",
    "macd",
    "rsi",
    "sma",
    "supertrend",
]
