"""Las herramientas de bots que ve el modelo: generar EA y backtest."""

from __future__ import annotations

import asyncio
import base64
import gzip
import json

from livekit.agents.llm import utils as llm_utils

from motor_de_voz.bots import herramientas as bh
from tests.test_esquema_groq import _objetos_sin_forbid, _union_ambigua

BASE = {"nombre": "Cruce9_21", "simbolo": "EURUSD", "temporalidad": "H1", "tipo": "cruce_medias"}
# trader_generar_ea exige lo que pidio la persona, el stop y el TP (20/12/2026).
EA = {**BASE, "regla_pedida": "cruce de medias 9 y 21", "stop_puntos": 300, "tp_puntos": 600}


def _velas(cierres):
    return [
        {"time": 1_700_000_000 + i * 3600, "open": c, "high": c + 0.0005, "low": c - 0.0005, "close": c}
        for i, c in enumerate(cierres)
    ]


def _ohlcv(n=120):
    import math

    return {"success": True, "bars": _velas([1.1 + 0.01 * math.sin(i / 6) for i in range(n)])}


def _herramienta(nombre, monkeypatch, respuestas, avisar=None):
    """La herramienta pedida, con un RPC falso que contesta en orden."""
    pedidos = []

    async def falso(participante, destino, rpc, args=None):
        pedidos.append((rpc, args))
        return respuestas.pop(0)

    monkeypatch.setattr("motor_de_voz.superherramientas._rpc", falso)
    monkeypatch.setattr(bh, "CADA_CUANTO_S", 0)
    return next(t for t in bh.registrar(None, "destino", avisar) if t.info.name == nombre), pedidos


def test_generar_manda_el_codigo_a_la_app(monkeypatch) -> None:
    generar, pedidos = _herramienta("trader_generar_ea", monkeypatch, [{"ok": True, "compilado": True}])
    assert json.loads(asyncio.run(generar(**EA)))["compilado"] is True
    [(rpc, datos)] = pedidos
    assert rpc == "trader_instalar_ea"
    codigo = gzip.decompress(base64.b64decode(datos["codigo_gz"])).decode()
    assert "OnTick" in codigo and datos["nombre"] == "Cruce9_21" and "codigo" not in datos
    # LiveKit corta los pedidos de mas de 15 KB: comprimido queda muy lejos.
    assert len(json.dumps(datos).encode()) < 8_000


def test_generar_rechaza_spec_invalida_sin_llamar_a_la_app(monkeypatch) -> None:
    generar, pedidos = _herramienta("trader_generar_ea", monkeypatch, [])
    r = json.loads(asyncio.run(generar(**{**EA, "nombre": "../fuera"})))
    assert r["ok"] is False and r["tipo"] == "VALIDATION_ERROR"
    assert pedidos == []


def test_probar_contesta_enseguida_y_avisa_al_terminar(monkeypatch) -> None:
    avisos = []
    probar, pedidos = _herramienta("trader_probar_ea", monkeypatch, [
        {"fase": "esperando_confirmacion"},
        {"trabajo": {"fase": "corriendo"}},
        {"ok": False, "tipo": "RPC_TIMEOUT"},  # un tropiezo suelto no corta la espera
        {"trabajo": {"nombre": "Cruce9_21", "tipo": "backtest", "fase": "listo",
                     "resultado": {"gananciaNeta": -79.23}}},
    ], avisos.append)

    async def correr():
        r = json.loads(await probar(nombre="Cruce9_21"))
        assert "gananciaNeta" not in json.dumps(r) and avisos == []
        while not avisos:
            await asyncio.sleep(0)

    asyncio.run(asyncio.wait_for(correr(), 5))
    assert "-79.23" in avisos[0]
    assert [p[0] for p in pedidos] == ["trader_probar_ea"] + ["trader_estado_ea"] * 3


def test_probar_propaga_el_error_de_la_app(monkeypatch) -> None:
    error = {"ok": False, "tipo": "VALIDATION_ERROR", "mensaje": "No hay ningun bot"}
    probar, pedidos = _herramienta("trader_probar_ea", monkeypatch, [error])
    assert json.loads(asyncio.run(probar(nombre="Nada"))) == error
    assert len(pedidos) == 1


def test_si_se_corta_la_app_no_inventa_un_final(monkeypatch) -> None:
    async def preguntar():
        return {"ok": False, "tipo": "RPC_ERROR"}

    monkeypatch.setattr(bh, "CADA_CUANTO_S", 0)
    assert asyncio.run(bh.esperar_trabajo(preguntar)) is None


def test_el_aviso_de_error_lleva_el_motivo() -> None:
    texto = bh.aviso_final({"nombre": "X", "tipo": "operar", "fase": "error", "motivo": "lote 0.5"})
    assert "fallo" in texto and "lote 0.5" in texto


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


def test_esquemas_estrictos_para_groq() -> None:
    for t in bh.registrar(None, "destino"):
        esquema = llm_utils.build_strict_openai_schema(t)["function"]["parameters"]
        assert not _objetos_sin_forbid(esquema), t.info.name
        assert not _union_ambigua(esquema), t.info.name


def test_backtest_pide_estado_y_velas_por_rpc(monkeypatch) -> None:
    pedidos = []

    async def falso(participante, destino, nombre, args=None):
        pedidos.append((nombre, args))
        return {"symbol": "EURUSD", "resolution": "60"} if nombre == "trader_estado_grafico" else _ohlcv()

    monkeypatch.setattr("motor_de_voz.superherramientas._rpc", falso)
    backtest = bh.registrar(None, "destino")[-1]
    salida = json.loads(asyncio.run(backtest(**BASE, velas=9999, punto=0.0001)))
    assert salida["ok"] is True
    assert pedidos == [("trader_estado_grafico", None), ("trader_obtener_ohlcv", {"limite": 500})]


def test_el_aviso_lleva_el_veredicto_del_informe(tmp_path) -> None:
    filas = "".join(
        f"<tr><td>in</td><td>0</td></tr><tr><td>out</td><td>{x}</td></tr>" for x in (10, -30, 5)
    )
    informe = tmp_path / "r.htm"
    informe.write_text(f"<table><tr><td>Dirección</td><td>Beneficio</td></tr>{filas}</table>", encoding="utf-16")
    trabajo = {"nombre": "X", "tipo": "backtest", "fase": "listo",
               "resultado": {"gananciaNeta": -15, "informe": str(informe)}}
    texto = bh.aviso_final(bh.agregar_veredicto(trabajo))
    assert "no sirve" in texto and "r.htm" not in texto
    # Sin informe legible se cuenta el resultado igual.
    trabajo["resultado"]["informe"] = str(tmp_path / "falta.htm")
    assert "-15" in bh.aviso_final(bh.agregar_veredicto(trabajo))


def test_recuerda_una_vez_el_cartel_que_espera(monkeypatch) -> None:
    import motor_de_voz.bots.herramientas as bh

    monkeypatch.setattr(bh, "RECORDAR_CARTEL_S", 0)
    monkeypatch.setattr(bh, "CADA_CUANTO_S", 0)
    fases = iter(["esperando_confirmacion", "esperando_confirmacion", "corriendo", "terminado"])

    async def preguntar():
        return {"trabajo": {"fase": next(fases)}}

    avisos = []
    r = asyncio.run(bh.esperar_trabajo(preguntar, lambda: avisos.append(1)))
    assert r == {"fase": "terminado"} and avisos == [1]


def test_ticks_reales_acepta_texto() -> None:
    from motor_de_voz.bots.herramientas import si_no

    assert si_no("false") is False and si_no("no") is False and si_no(False) is False
    assert si_no("true") is True and si_no("si") is True and si_no(True) is True
