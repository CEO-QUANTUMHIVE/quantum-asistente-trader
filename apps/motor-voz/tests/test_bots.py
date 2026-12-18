"""Bots: especificacion, senales, backtest y EA de MQL5, sin MT5.

El EA no se compila aca (no hay MetaEditor fuera de Windows): se revisa la
estructura. Compilarlo y correrlo en el probador de MT5 es trabajo de la PC.
"""

from __future__ import annotations

import re

import pytest

from motor_de_voz.bots import backtest, mql5, senales
from motor_de_voz.bots.especificacion import EspecificacionInvalida, validar
from motor_de_voz.bots.senales import Vela


def _spec(**extra):
    base = {"nombre": "Prueba", "simbolo": "US30", "temporalidad": "H1", "tipo": "ruptura"}
    return validar({**base, **extra})


def _velas(cierres, rango=0.5):
    """Velas con open = cierre anterior y una mecha chica alrededor."""
    velas = []
    anterior = cierres[0]
    for i, c in enumerate(cierres):
        velas.append(Vela(time=i, open=anterior, high=max(anterior, c) + rango, low=min(anterior, c) - rango, close=c))
        anterior = c
    return velas


# --- especificacion -------------------------------------------------------


@pytest.mark.parametrize(
    "extra,motivo",
    [
        ({"nombre": "1malo"}, "nombre"),
        ({"nombre": 'x"; Print("hack'}, "nombre"),
        ({"simbolo": "US 30"}, "simbolo"),
        ({"temporalidad": "H2"}, "temporalidad"),
        ({"tipo": "martingala"}, "tipo"),
        ({"lado": "todo"}, "lado"),
        ({"lote": 0}, "lote"),
        ({"stop_puntos": 0}, "stop_puntos"),
        ({"stop_puntos": 1.5}, "stop_puntos"),
        ({"tipo": "cruce_medias", "media_rapida": 21, "media_lenta": 9}, "media_rapida"),
        ({"tipo": "rsi", "rsi_sobreventa": 70, "rsi_sobrecompra": 30}, "rsi_sobreventa"),
    ],
)
def test_rechaza_lo_que_no_es_un_bot(extra, motivo):
    with pytest.raises(EspecificacionInvalida, match=motivo):
        _spec(**extra)


def test_normaliza_temporalidad_y_completa_defaults():
    e = _spec(temporalidad="m15", tipo="cruce_medias")
    assert e.temporalidad == "M15" and e.periodo_mql5 == "PERIOD_M15"
    assert e.resolucion_tradingview == "15"
    assert (e.media_rapida, e.media_lenta, e.lote) == (9, 21, 0.01)


# --- senales --------------------------------------------------------------


def test_ruptura_compra_al_cerrar_sobre_el_maximo_y_vende_bajo_el_minimo():
    e = _spec(ruptura_velas=3)
    velas = _velas([100, 100, 100, 100, 105, 105, 105, 105, 95])
    s = senales.calcular(e, velas)
    assert s[4] == 1  # 105 cierra sobre el maximo de 100.5
    assert s[8] == -1  # 95 cierra bajo el minimo de las 3 anteriores
    assert s[:4] == [0, 0, 0, 0]


def test_el_lado_filtra_las_senales():
    velas = _velas([100, 100, 100, 100, 105, 105, 105, 105, 95])
    assert -1 not in senales.calcular(_spec(ruptura_velas=3, lado="compra"), velas)
    assert 1 not in senales.calcular(_spec(ruptura_velas=3, lado="venta"), velas)


def test_cruce_de_medias_detecta_el_cruce_y_no_lo_repite():
    e = _spec(tipo="cruce_medias", media_rapida=2, media_lenta=4, tipo_media="sma")
    velas = _velas([10, 10, 10, 10, 10, 12, 14, 16, 16, 16, 12, 8, 6])
    s = senales.calcular(e, velas)
    assert s.count(1) == 1 and s.count(-1) == 1
    assert s.index(1) < s.index(-1)


def test_rsi_compra_al_salir_de_sobreventa():
    e = _spec(tipo="rsi", rsi_periodo=3, rsi_sobreventa=30, rsi_sobrecompra=70)
    velas = _velas([100, 99, 98, 97, 96, 95, 94, 99, 104])
    s = senales.calcular(e, velas)
    assert 1 in s and -1 not in s


# --- backtest -------------------------------------------------------------


def _manual(filas):
    return [Vela(time=i, open=o, high=h, low=l, close=c) for i, (o, h, l, c) in enumerate(filas)]


def test_entra_en_la_vela_siguiente_y_sale_por_tp():
    e = _spec(ruptura_velas=2, stop_puntos=10, tp_puntos=20)
    velas = _manual(
        [
            (100, 101, 99, 100),
            (100, 101, 99, 100),
            (100, 106, 100, 105),  # senal de compra (cierra sobre 101)
            (105, 125.5, 104, 104.5),  # entra a 105, TP en 125; cierra sin senal nueva
            (104.5, 105, 104, 104.5),
        ]
    )
    r = backtest.correr(e, velas, punto=1.0)
    assert r["operaciones"] == 1
    op = r["ultimas_operaciones"][0]
    assert (op["entrada_vela"], op["entrada"], op["motivo"], op["puntos"], op["r"]) == (3, 105, "tp", 20, 2.0)


def test_si_la_misma_vela_toca_sl_y_tp_cuenta_sl():
    e = _spec(ruptura_velas=2, stop_puntos=10, tp_puntos=20)
    velas = _manual(
        [
            (100, 101, 99, 100),
            (100, 101, 99, 100),
            (100, 106, 100, 105),
            (105, 130, 90, 110),  # toca 95 y 125 en la misma vela
        ]
    )
    r = backtest.correr(e, velas, punto=1.0)
    assert r["ultimas_operaciones"][0]["motivo"] == "sl"
    assert r["puntos_netos"] == -10
    assert any("SL y TP" in a for a in r["advertencias"])


def test_el_spread_lo_paga_la_compra_al_entrar():
    e = _spec(ruptura_velas=2, stop_puntos=10, tp_puntos=20)
    velas = _manual(
        [
            (100, 101, 99, 100),
            (100, 101, 99, 100),
            (100, 106, 100, 105),
            (105, 130, 104, 125),
        ]
    )
    r = backtest.correr(e, velas, punto=1.0, spread_puntos=2)
    op = r["ultimas_operaciones"][0]
    assert op["entrada"] == 107 and op["salida"] == 127 and op["puntos"] == 20


def test_la_venta_paga_el_spread_al_recomprar():
    e = _spec(ruptura_velas=2, stop_puntos=10, tp_puntos=20)
    velas = _manual(
        [
            (100, 101, 99, 100),
            (100, 101, 99, 100),
            (100, 100, 94, 95),  # senal de venta
            (95, 96, 73, 74),  # ask minimo = 73 + 2 = 75 = TP
        ]
    )
    r = backtest.correr(e, velas, punto=1.0, spread_puntos=2)
    assert r["ultimas_operaciones"][0]["motivo"] == "tp"


def test_la_vela_que_cierra_una_operacion_puede_abrir_la_siguiente():
    """Igual que el EA: al abrir la vela nueva ya no hay posicion y mira la senal."""
    e = _spec(ruptura_velas=2, stop_puntos=10, tp_puntos=20)
    velas = _manual(
        [
            (100, 101, 99, 100),
            (100, 101, 99, 100),
            (100, 106, 100, 105),
            (105, 125.5, 104, 125),  # TP y, a la vez, nueva ruptura
            (125, 126, 124, 125),
        ]
    )
    r = backtest.correr(e, velas, punto=1.0)
    assert [o["entrada_vela"] for o in r["ultimas_operaciones"]] == [3, 4]


def test_una_posicion_a_la_vez_y_lo_abierto_al_final_se_marca():
    e = _spec(ruptura_velas=2, stop_puntos=1000, tp_puntos=1000)
    velas = _velas([100, 100, 100, 110, 120, 130, 140])
    r = backtest.correr(e, velas, punto=1.0)
    assert r["operaciones"] == 1
    assert r["ultimas_operaciones"][0]["motivo"] == "fin_de_datos"


def test_metricas_y_advertencia_de_pocas_operaciones():
    e = _spec(ruptura_velas=2, stop_puntos=10, tp_puntos=20)
    velas = _manual(
        [
            (100, 101, 99, 100),
            (100, 101, 99, 100),
            (100, 106, 100, 105),  # senal de compra
            (105, 125.5, 104, 104.5),  # TP +20
            (104.5, 105, 104, 104.5),
            (104.5, 105, 104, 104.8),
            (104.8, 110, 104.8, 109),  # senal de compra
            (109, 109, 98, 99),  # SL -10
        ]
    )
    r = backtest.correr(e, velas, punto=1.0)
    assert (r["operaciones"], r["ganadoras"], r["perdedoras"]) == (2, 1, 1)
    assert r["puntos_netos"] == 10 and r["factor_beneficio"] == 2.0
    assert r["max_drawdown_puntos"] == 10
    assert any("no es estadisticamente confiable" in a for a in r["advertencias"])
    assert "MT5 es el que manda" in r["aviso"]


def test_infiere_el_punto_y_lo_advierte():
    velas = _manual([(1.1, 1.10012, 1.09995, 1.1001)] * 5)
    assert backtest.inferir_punto(velas) == pytest.approx(0.00001)
    r = backtest.correr(_spec(), velas)
    assert any("SYMBOL_POINT" in a for a in r["advertencias"])


def test_rechaza_velas_inconsistentes():
    with pytest.raises(ValueError, match="vela 1"):
        backtest.velas_desde(
            [
                {"time": 1, "open": 1, "high": 2, "low": 0.5, "close": 1.5},
                {"time": 2, "open": 1, "high": 0.9, "low": 0.5, "close": 1.5},
            ]
        )


# --- MQL5 -----------------------------------------------------------------


def _sin_textos_ni_comentarios(codigo: str) -> str:
    codigo = re.sub(r'"(?:\\.|[^"\\])*"', '""', codigo)
    return re.sub(r"//.*", "", codigo)


@pytest.mark.parametrize("tipo", ["cruce_medias", "rsi", "ruptura"])
def test_el_ea_tiene_estructura_valida(tipo):
    codigo = mql5.generar(_spec(tipo=tipo, nombre=f"Bot_{tipo}"))
    limpio = _sin_textos_ni_comentarios(codigo)
    assert limpio.count("{") == limpio.count("}")
    assert limpio.count("(") == limpio.count(")")
    assert "$" not in codigo, "quedo un placeholder sin reemplazar"
    for funcion in ("int OnInit()", "void OnDeinit(const int reason)", "void OnTick()", "int Senal()"):
        assert funcion in codigo
    assert "#include <Trade/Trade.mqh>" in codigo
    # Todo declarado antes de usarse: MQL5 no acepta lo contrario.
    assert codigo.index("CTrade trade;") < codigo.index("trade.SetExpertMagicNumber")
    assert codigo.index("int Senal()") < codigo.index("void OnTick()")
    assert codigo.index("bool CuentaPermitida()") < codigo.index("int OnInit()")


def test_el_ea_refleja_la_especificacion():
    codigo = mql5.generar(
        _spec(
            tipo="cruce_medias",
            temporalidad="M5",
            lote=0.25,
            stop_puntos=150,
            tp_puntos=450,
            media_rapida=5,
            media_lenta=50,
            tipo_media="sma",
            lado="compra",
            magic=777,
        )
    )
    for esperado in (
        "InpTemporalidad = PERIOD_M5;",
        "InpLote = 0.25;",
        "InpStopPuntos = 150;",
        "InpTakeProfitPuntos = 450;",
        "InpMediaRapida = 5;",
        "InpMediaLenta = 50;",
        "MODE_SMA",
        "InpPermitirCompras = true;",
        "InpPermitirVentas = false;",
        "InpMagic = 777;",
    ):
        assert esperado in codigo, esperado


def test_el_ea_solo_opera_demo_salvo_en_el_probador():
    codigo = mql5.generar(_spec())
    assert "input bool   InpSoloDemo = true;" in codigo
    assert "ACCOUNT_TRADE_MODE_DEMO" in codigo and "MQL_TESTER" in codigo
    assert "return(INIT_FAILED);" in codigo


@pytest.mark.parametrize("tipo,handles", [("cruce_medias", ["hRapida", "hLenta"]), ("rsi", ["hRsi"])])
def test_el_ea_libera_cada_indicador_que_crea(tipo, handles):
    codigo = mql5.generar(_spec(tipo=tipo))
    for h in handles:
        assert f"{h} = i" in codigo and f"IndicatorRelease({h})" in codigo
        assert f"if({h} == INVALID_HANDLE)" in codigo


def test_la_regla_del_ea_es_la_misma_que_la_del_backtest():
    """Las condiciones del EA y de senales.py, escritas lado a lado."""
    cruce = mql5.generar(_spec(tipo="cruce_medias"))
    assert "r[1] <= l[1] && r[0] > l[0]" in cruce  # r0 <= l0 and r1 > l1
    assert "r[1] >= l[1] && r[0] < l[0]" in cruce
    rsi = mql5.generar(_spec(tipo="rsi"))
    assert "v[1] < InpRsiSobreventa && v[0] >= InpRsiSobreventa" in rsi
    assert "v[1] > InpRsiSobrecompra && v[0] <= InpRsiSobrecompra" in rsi
    ruptura = mql5.generar(_spec(tipo="ruptura"))
    assert "InpVelasRuptura, 2)" in ruptura  # velas 2..N+1 = las N anteriores a la 1
