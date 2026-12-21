"""Arreglos de la prueba de la 0.7.1 en la fábrica."""

from __future__ import annotations

import asyncio
import random

import pytest

from motor_de_voz.bots.senales import Vela
from motor_de_voz.fabrica import proponer, servicio
from motor_de_voz.fabrica.datos import Historial
from motor_de_voz.fabrica.registro import APROBADA_BACKTEST, DESCARTADA, PROPUESTA, Registro

RESUMEN = """---
nombre: Rupt_YT
autor: canal
fuente: https://example.com/video
activo: US30
temporalidad: M5
tipo: ruptura
ruptura_velas: 10
lado: compra
stop_puntos: 2000
tp_puntos: 2000
---
## Reglas
Compra cuando cierra arriba del maximo de 10 velas.
"""


def _serie(n, deriva, semilla=1):
    azar = random.Random(semilla)
    precio, velas = 10000.0, []
    for i in range(n):
        o = precio
        c = o + azar.gauss(deriva, 10)
        velas.append(Vela(time=1_700_000_000 + i * 300, open=o, high=max(o, c) + 2, low=min(o, c) - 2, close=c))
        precio = c
    return velas


@pytest.fixture
def reg():
    r = Registro(":memory:")
    yield r
    r.cerrar()


def test_el_resumen_de_youtube_pasa_por_el_filtro(reg, tmp_path):
    archivo = tmp_path / "rupt.md"
    archivo.write_text(RESUMEN, encoding="utf-8")

    async def velas(simbolo, temporalidad):
        assert (simbolo, temporalidad) == ("US30", "M5")
        return Historial("US30", "M5", 0.01, _serie(30000, 2.0), [], "csv")

    r = asyncio.run(servicio.cargar_resumen(reg, str(archivo), velas, spread_puntos=200))
    assert r["traducible"] and "filtro" in r
    assert reg.ver("Rupt_YT")["etapa"] in (APROBADA_BACKTEST, DESCARTADA)
    assert reg.ver("Rupt_YT")["etapa"] != PROPUESTA


def test_si_la_ia_falla_se_frena_y_no_sigue_al_azar(reg, monkeypatch):
    async def falla(*a, **k):
        raise RuntimeError("Error code: 400 - json_validate_failed")

    monkeypatch.setattr(proponer, "con_groq", falla)
    h = Historial("US30", "M5", 0.01, _serie(3000, 0.0), [], "csv")
    r = asyncio.run(servicio.proponer_y_probar(reg, h, 3, spread_puntos=200))
    assert r["ok"] is False and r["tipo"] == "IA_FALLO" and r["probadas"] == 0
    assert reg.listar() == []


def test_si_la_ia_no_da_ninguna_valida_tambien_se_frena(reg, monkeypatch):
    async def vacia(*a, **k):
        return []

    monkeypatch.setattr(proponer, "con_groq", vacia)
    h = Historial("US30", "M5", 0.01, _serie(3000, 0.0), [], "csv")
    assert asyncio.run(servicio.proponer_y_probar(reg, h, 3, spread_puntos=200))["ok"] is False


def test_hora_real_en_cada_turno():
    from datetime import UTC, datetime

    from motor_de_voz.notas_del_turno import cuando

    texto = cuando(datetime(2026, 12, 20, 15, 0, tzinfo=UTC))
    assert "domingo" in texto and "Nueva York son las 10:00" in texto


def test_resumen_sin_tipo_usa_el_stop_y_tp_del_bloque(tmp_path):
    from motor_de_voz.fabrica import resumenes

    texto = RESUMEN.replace("tipo: ruptura\nruptura_velas: 10\n", "")
    r = resumenes.leer(texto)
    # La IA no repite stop ni TP: los del bloque de arriba mandan.
    t = resumenes.interpretar_ia('{"traducible": true, "tipo": "ruptura", "ruptura_velas": 10}', r)
    assert t.ok, t.por_que
    assert (t.especificacion.stop_puntos, t.especificacion.tp_puntos) == (2000, 2000)
