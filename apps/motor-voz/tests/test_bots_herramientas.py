"""Las herramientas de bots que ve el modelo: generar EA y backtest."""

from __future__ import annotations

import asyncio
import json

from livekit.agents.llm import utils as llm_utils

from motor_de_voz.bots import herramientas as bh
from tests.test_esquema_groq import _objetos_sin_forbid, _union_ambigua

BASE = {"nombre": "Cruce9_21", "simbolo": "EURUSD", "temporalidad": "H1", "tipo": "cruce_medias"}


def _velas(cierres):
    return [
        {"time": 1_700_000_000 + i * 3600, "open": c, "high": c + 0.0005, "low": c - 0.0005, "close": c}
        for i, c in enumerate(cierres)
    ]


def _ohlcv(n=120):
    import math

    return {"success": True, "bars": _velas([1.1 + 0.01 * math.sin(i / 6) for i in range(n)])}


def test_generar_guarda_el_mq5(tmp_path) -> None:
    r = bh.generar_y_guardar(BASE, tmp_path / "eas")
    assert r["ok"] is True
    archivo = tmp_path / "eas" / "Cruce9_21.mq5"
    assert r["archivo"] == str(archivo)
    assert "OnTick" in archivo.read_text(encoding="utf-8")


def test_generar_rechaza_spec_invalida_sin_escribir(tmp_path) -> None:
    r = bh.generar_y_guardar({**BASE, "nombre": "../fuera"}, tmp_path)
    assert r == {"ok": False, "tipo": "VALIDATION_ERROR", "mensaje": r["mensaje"]}
    assert list(tmp_path.iterdir()) == []


def test_backtest_corre_y_no_avisa_si_el_grafico_coincide() -> None:
    r = bh.backtest_sobre(BASE, {"symbol": "FX:EURUSD", "resolution": "60"}, _ohlcv(), 0.0001, 0)
    assert r["ok"] is True and r["fuente"] == "tradingview"
    assert not any("grafico activo" in a for a in r["advertencias"])


def test_backtest_avisa_simbolo_y_temporalidad_distintos() -> None:
    r = bh.backtest_sobre(BASE, {"symbol": "OANDA:XAUUSD", "resolution": "15"}, _ohlcv(), 0.0001, 0)
    texto = " ".join(r["advertencias"])
    assert "XAUUSD" in texto and "15" in texto


def test_backtest_avisa_si_no_sabe_que_grafico_es() -> None:
    r = bh.backtest_sobre(BASE, {"success": False}, _ohlcv(), 0.0001, 0)
    assert "No se pudo confirmar" in r["advertencias"][0]


def test_backtest_propaga_el_error_de_tradingview() -> None:
    r = bh.backtest_sobre(BASE, {}, {"success": False, "error": "no hay chart"}, None, 0)
    assert r == {"ok": False, "tipo": "TRADINGVIEW_ERROR", "mensaje": "no hay chart"}


def test_backtest_rechaza_velas_rotas() -> None:
    r = bh.backtest_sobre(BASE, {}, {"success": True, "bars": [{"time": 1}]}, None, 0)
    assert r["ok"] is False and r["tipo"] == "VALIDATION_ERROR"


def test_esquemas_estrictos_para_groq(tmp_path) -> None:
    for t in bh.registrar(None, "destino", str(tmp_path)):
        esquema = llm_utils.build_strict_openai_schema(t)["function"]["parameters"]
        assert not _objetos_sin_forbid(esquema), t.info.name
        assert not _union_ambigua(esquema), t.info.name


def test_backtest_pide_estado_y_velas_por_rpc(monkeypatch, tmp_path) -> None:
    pedidos = []

    async def falso(participante, destino, nombre, args=None):
        pedidos.append((nombre, args))
        return {"symbol": "EURUSD", "resolution": "60"} if nombre == "trader_estado_grafico" else _ohlcv()

    monkeypatch.setattr("motor_de_voz.superherramientas._rpc", falso)
    _, backtest = bh.registrar(None, "destino", str(tmp_path))
    salida = json.loads(asyncio.run(backtest(**BASE, velas=9999, punto=0.0001)))
    assert salida["ok"] is True
    assert pedidos == [("trader_estado_grafico", None), ("trader_obtener_ohlcv", {"limite": 500})]
