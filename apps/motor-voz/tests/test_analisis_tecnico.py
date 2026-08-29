from __future__ import annotations

import pytest

from motor_de_voz.analisis_tecnico import analizar_ohlcv, bollinger, detectar_patrones, ema, rsi


def velas(cierres: list[float]) -> list[dict]:
    return [
        {
            "time": 1000 + indice * 60,
            "open": cierre - 0.5,
            "high": cierre + 1,
            "low": cierre - 1,
            "close": cierre,
            "volume": 100 + indice,
        }
        for indice, cierre in enumerate(cierres)
    ]


def test_ema_se_inicializa_con_sma() -> None:
    resultado = ema([1, 2, 3, 4], 3)
    assert resultado[:2] == [None, None]
    assert resultado[2] == 2
    assert resultado[3] == 3


def test_rsi_alcista_sin_perdidas_es_cien() -> None:
    assert rsi(list(range(1, 17)), 14)[-1] == 100


def test_bollinger_constante_no_inventa_ancho() -> None:
    resultado = bollinger([10.0] * 20)
    assert resultado["upper"][-1] == 10
    assert resultado["lower"][-1] == 10
    assert resultado["bandwidth"][-1] == 0


def test_detecta_engulfing_alcista() -> None:
    datos = [
        {"open": 11, "high": 12, "low": 8, "close": 9},
        {"open": 8.5, "high": 12.5, "low": 8, "close": 11.5},
    ]
    nombres = {patron["nombre"] for patron in detectar_patrones(datos)}
    assert "bullish_engulfing" in nombres


def test_motor_devuelve_hechos_sin_recomendacion() -> None:
    resultado = analizar_ohlcv(velas([100 + indice * 0.5 for indice in range(40)]))
    assert resultado["success"] is True
    assert resultado["bar_count"] == 40
    assert resultado["indicators"]["rsi_14"] == 100
    assert resultado["source"] == "ohlcv_local"
    assert "no es una señal" in resultado["disclaimer"]


def test_rechaza_ohlcv_invalido() -> None:
    with pytest.raises(ValueError, match="high menor"):
        analizar_ohlcv([{"time": 1, "open": 5, "high": 4, "low": 6, "close": 5}])
