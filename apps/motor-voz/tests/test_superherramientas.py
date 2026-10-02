from __future__ import annotations

from motor_de_voz.superherramientas import _analizar_respuesta_ohlcv


def _velas(cantidad: int) -> list[dict[str, float]]:
    salida = []
    for indice in range(cantidad):
        cierre = 100.0 + indice * 0.1
        salida.append(
            {
                "time": float(indice),
                "open": cierre - 0.05,
                "high": cierre + 0.2,
                "low": cierre - 0.2,
                "close": cierre,
                "volume": 1000.0 + indice,
            }
        )
    return salida


def test_analiza_solamente_velas_reales_del_rpc() -> None:
    resultado = _analizar_respuesta_ohlcv(
        {"success": True, "source": "direct_bars", "bars": _velas(50)}
    )
    assert resultado["success"] is True
    assert resultado["bar_count"] == 50
    assert resultado["source"] == "ohlcv_local"
    assert resultado["last_close"] == 104.9


def test_no_rellena_una_respuesta_sin_velas() -> None:
    resultado = _analizar_respuesta_ohlcv({"success": True, "bars": []})
    assert resultado == {
        "success": False,
        "error": "La respuesta OHLCV no contiene velas.",
        "source": "desktop_rpc",
    }


def test_propaga_el_error_de_tradingview() -> None:
    resultado = _analizar_respuesta_ohlcv(
        {"success": False, "error": "gráfico cargando", "source": "direct_bars"}
    )
    assert resultado == {
        "success": False,
        "error": "gráfico cargando",
        "source": "direct_bars",
    }
