"""Arreglos del 20/12/2026: Bollinger, no sustituir lo pedido, stop contra spread en el EA."""

from __future__ import annotations

import pytest

from motor_de_voz.bots import backtest, mql5, senales
from motor_de_voz.bots.especificacion import coherencia, tipos_mencionados, validar
from motor_de_voz.bots.herramientas import generar
from motor_de_voz.bots.senales import Vela


def _spec(**extra):
    base = {"nombre": "BollingerRebote", "simbolo": "US30", "temporalidad": "M15", "tipo": "bollinger_rebote",
            "stop_puntos": 3000, "tp_puntos": 3000}
    return validar({**base, **extra})


def _velas_con_pinchazo():
    """20 velas planas y una que pincha la banda inferior y cierra adentro."""
    velas = [Vela(time=i, open=100 + (i % 2), high=101.1, low=99.9, close=100 + ((i + 1) % 2)) for i in range(25)]
    velas.append(Vela(time=25, open=100.5, high=101, low=95, close=100.2))   # pincha abajo, cierra adentro
    velas.append(Vela(time=26, open=100.2, high=106, low=100, close=100.4))  # pincha arriba, cierra adentro
    velas.append(Vela(time=27, open=100.4, high=100.8, low=100.1, close=100.5))
    return velas


def test_bollinger_rebote_compra_abajo_y_vende_arriba():
    s = senales.calcular(_spec(), _velas_con_pinchazo())
    assert s[25] == 1 and s[26] == -1
    assert all(x == 0 for x in s[:25])


def test_cierre_afuera_de_la_banda_no_es_rebote():
    velas = _velas_con_pinchazo()
    velas[25] = Vela(time=25, open=100.5, high=101, low=95, close=95.5)  # cierra afuera
    assert senales.calcular(_spec(), velas)[25] == 0


def test_el_ea_usa_ibands_y_la_misma_regla():
    codigo = mql5.generar(_spec(bollinger_periodo=30, bollinger_desviaciones=3))
    assert "iBands(_Symbol, InpTemporalidad, InpBandasPeriodo, 0, InpBandasDesviaciones, PRICE_CLOSE)" in codigo
    assert "input int    InpBandasPeriodo = 30;" in codigo
    assert "input double InpBandasDesviaciones = 3.0;" in codigo
    assert "if(bajo <= inf[0] && cierre > inf[0])" in codigo
    assert "iRSI" not in codigo
    assert codigo.count("int Senal()") == 1


def test_el_backtest_corre_con_bollinger():
    r = backtest.correr(_spec(stop_puntos=200, tp_puntos=200), _velas_con_pinchazo(), punto=0.01)
    assert r["operaciones"] >= 1


@pytest.mark.parametrize(
    "texto,sabe,no_sabe",
    [
        ("BollingerRebote", {"bollinger_rebote"}, set()),
        ("un bot de rebotes en las bandas de Bollinger", {"bollinger_rebote"}, set()),
        ("cruce de EMA 9 y 21", {"cruce_medias"}, set()),
        ("Estocástico con MACD", set(), {"estocast", "macd"}),
        ("QH_FadeGap", set(), set()),
    ],
)
def test_lee_lo_que_se_pide(texto, sabe, no_sabe):
    assert tipos_mencionados(texto) == (sabe, no_sabe)


def test_no_se_genera_rsi_con_nombre_de_bollinger():
    r = generar({"nombre": "BollingerRebote", "simbolo": "US30", "temporalidad": "M15", "tipo": "rsi",
                 "stop_puntos": 3000, "tp_puntos": 3000})
    assert r["ok"] is False and r["tipo"] == "NO_SE_GENERAR"


def test_no_se_genera_lo_que_no_sabe_hacer_aunque_el_nombre_sea_neutro():
    r = generar({"nombre": "MiBot", "simbolo": "US30", "temporalidad": "M15", "tipo": "rsi",
                 "stop_puntos": 3000, "tp_puntos": 3000}, "estocástico cruzando 20 y 80")
    assert r["ok"] is False and "estocast" in r["mensaje"] and "no lo reemplaces" in r["mensaje"]


def test_lo_pedido_y_el_tipo_coinciden_se_genera_y_dice_la_regla():
    r = generar({"nombre": "BollingerRebote", "simbolo": "US30", "temporalidad": "M15",
                 "tipo": "bollinger_rebote", "stop_puntos": 3000, "tp_puntos": 3000},
                "rebotes en Bandas de Bollinger")
    assert r["ok"] is True and "Bollinger" in r["estrategia"]
    assert coherencia(_spec(), "") is None


def test_el_ea_no_arranca_con_stop_menor_a_tres_spreads():
    codigo = mql5.generar(_spec())
    assert "input double InpMinStopSpreads = 3.0;" in codigo
    assert "InpStopPuntos < InpMinStopSpreads * spread" in codigo
    # el chequeo esta en MotivoParaNoArrancar, que corre tambien en el probador
    inicio = codigo.index("string MotivoParaNoArrancar()")
    assert inicio < codigo.index("InpMinStopSpreads * spread") < codigo.index("void AnotarEstado")
