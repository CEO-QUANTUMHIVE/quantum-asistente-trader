"""Índices sintéticos de Deriv y estrategias propias en la fábrica."""

from __future__ import annotations

import random

import pytest

from motor_de_voz.bots import mql5
from motor_de_voz.bots.especificacion import validar
from motor_de_voz.bots.senales import Vela
from motor_de_voz.bots.sinteticos import es_sintetico, nombre_de_archivo
from motor_de_voz.fabrica import circuito, evaluacion, servicio
from motor_de_voz.fabrica.datos import Historial
from motor_de_voz.fabrica.registro import APROBADA_BACKTEST, DESCARTADA, SOMBRA, Registro


def _serie(n, deriva, semilla=1, paso=60):
    azar = random.Random(semilla)
    precio, velas = 400000.0, []
    for i in range(n):
        o = precio
        c = o + azar.gauss(deriva, 10)
        velas.append(Vela(time=1_700_000_000 + i * paso, open=o, high=max(o, c) + 2, low=min(o, c) - 2, close=c))
        precio = c
    return velas


@pytest.fixture
def reg():
    r = Registro(":memory:")
    yield r
    r.cerrar()


def test_reconoce_sinteticos_de_deriv():
    for s in ("Volatility 75 Index", "Volatility 100 (1s) Index", "Boom 1000 Index", "Crash 500 Index",
              "Step Index", "Jump 50 Index", "Range Break 100 Index", "R_75", "1HZ100V"):
        assert es_sintetico(s, extra=""), s
    for s in ("US30.cash", "XAUUSD", "EURUSD", ""):
        assert not es_sintetico(s, extra=""), s
    assert es_sintetico("Otro Sintetico 5", extra="otro sintetico")
    assert nombre_de_archivo("Volatility 75 (1s) Index") == "Volatility_75_1s_Index"


def test_especificacion_acepta_nombres_largos_y_lote_chico():
    e = validar({"nombre": "Vol75_Rupt", "simbolo": "Volatility  75 (1s) Index", "temporalidad": "M1",
                 "tipo": "ruptura", "ruptura_velas": 20, "stop_puntos": 500000, "tp_puntos": 900000, "lote": 0.001})
    assert e.simbolo == "Volatility 75 (1s) Index" and e.lote == 0.001
    codigo = mql5.generar(e)
    assert "_Symbol" in codigo and "0.001" in codigo


def test_propia_con_ventaja_pasa_a_mt5_y_sigue_el_circuito(reg):
    h = Historial("Volatility 75 Index", "M1", 0.01, _serie(20000, 2.0), [], "csv")
    regla = {"nombre": "Vol75_Sergio", "tipo": "ruptura", "ruptura_velas": 10, "lado": "compra",
             "stop_puntos": 2000, "tp_puntos": 2000}
    r = servicio.registrar_propia(reg, regla, h, autor="Sergio", spread_puntos=200)
    assert r["ok"] and r["pasa"], r
    assert r["sintetico_24_7"] is True
    c = reg.ver("Vol75_Sergio")
    assert c["origen"] == "propia" and c["etapa"] == APROBADA_BACKTEST
    assert reg.pruebas() == 0  # no suma al conteo de la IA
    informe = {"operaciones": 80, "ganancia_neta": 900.0, "factor_beneficio": 1.6, "acierto_pct": c["referencia"]["acierto"] * 100}
    assert circuito.confirmar_mt5(reg, "Vol75_Sergio", informe)["pasa"]
    assert reg.ver("Vol75_Sergio")["etapa"] == SOMBRA


def test_propia_que_pierde_con_costos_no_pasa(reg):
    h = Historial("Volatility 75 Index", "M1", 0.01, _serie(5000, 0.0), [], "csv")
    regla = {"nombre": "Vol75_Mala", "tipo": "ruptura", "ruptura_velas": 10, "stop_puntos": 2000, "tp_puntos": 2000}
    r = servicio.registrar_propia(reg, regla, h, spread_puntos=5000)
    assert r["ok"] and not r["pasa"]
    assert reg.ver("Vol75_Mala")["etapa"] == DESCARTADA


def test_propia_no_completa_stop_ni_tp(reg):
    h = Historial("Boom 1000 Index", "M5", 0.0001, _serie(100, 0.0), [], "csv")
    r = servicio.registrar_propia(reg, {"nombre": "Boom", "tipo": "ruptura"}, h, spread_puntos=10)
    assert not r["ok"] and "stop_puntos" in r["mensaje"]


def test_la_ia_no_entra_por_la_puerta_propia(reg):
    e = validar({"nombre": "DeIA", "simbolo": "Step Index", "temporalidad": "M1", "tipo": "ruptura",
                 "ruptura_velas": 5, "stop_puntos": 100, "tp_puntos": 100})
    reg.agregar(e, "ia")
    r = circuito.probar_propia(reg, "DeIA", _serie(500, 0.0), 0.01, evaluacion.Costos(spread_puntos=10))
    assert r["ok"] is False
