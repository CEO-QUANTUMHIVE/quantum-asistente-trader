"""Prueba de sobreajuste: meseta vs pico, walk-forward y la traba antes de sombra. Sin red ni MT5."""

from __future__ import annotations

import random

import pytest

from motor_de_voz import evaluar_backtest
from motor_de_voz.bots.especificacion import validar
from motor_de_voz.bots.senales import Vela
from motor_de_voz.fabrica import circuito, evaluacion, servicio, sobreajuste
from motor_de_voz.fabrica.datos import Historial
from motor_de_voz.fabrica.registro import APROBADA_BACKTEST, SOMBRA, Registro

COSTOS = evaluacion.Costos(spread_puntos=200)
INFORME = {"operaciones": 80, "ganancia_neta": 900.0, "factor_beneficio": 1.6}


def _serie(n, deriva, semilla=1, inicio=1_700_000_000, paso=300):
    azar = random.Random(semilla)
    precio, velas = 10000.0, []
    for i in range(n):
        o = precio
        c = o + azar.gauss(deriva, 10)
        h = max(o, c) + abs(azar.gauss(0, 4))
        l = min(o, c) - abs(azar.gauss(0, 4))
        velas.append(Vela(time=inicio + i * paso, open=round(o, 2), high=round(h, 2), low=round(l, 2), close=round(c, 2)))
        precio = c
    return velas


def _spec(**extra):
    base = {"nombre": "Rupt", "simbolo": "US30", "temporalidad": "M5", "tipo": "ruptura", "ruptura_velas": 10,
            "lado": "compra", "stop_puntos": 2000, "tp_puntos": 2000}
    return validar({**base, **extra})


@pytest.fixture
def reg():
    r = Registro(":memory:")
    yield r
    r.cerrar()


def _corrida(parametro, valor, puntos, indices=None):
    return sobreajuste._Corrida(parametro, valor, list(puntos), list(indices or range(len(puntos))))


# --- variantes --------------------------------------------------------------

def test_variantes_con_rango_y_pasos_configurables():
    e = _spec()
    vs = sobreajuste.variantes(e)
    valores = {(p, v) for p, v, _ in vs}
    assert ("stop_puntos", 1600) in valores and ("stop_puntos", 2400) in valores
    assert ("tp_puntos", 1800) in valores and ("ruptura_velas", 12) in valores
    assert len(vs) == 12  # 3 parametros x 4 vecinos
    finos = sobreajuste.variantes(e, sobreajuste.CriteriosSobreajuste(rango=0.3, pasos=3, parametros=("stop_puntos",)))
    assert sorted(v for _, v, _ in finos) == [1400, 1600, 1800, 2200, 2400, 2600]


def test_periodos_chicos_no_repiten_el_valor_y_se_saltean_los_invalidos():
    e = validar({"nombre": "Cruce", "simbolo": "US30", "temporalidad": "M5", "tipo": "cruce_medias",
                 "media_rapida": 3, "media_lenta": 4, "stop_puntos": 500, "tp_puntos": 500})
    vs = sobreajuste.variantes(e)
    rapidas = sorted(v for p, v, _ in vs if p == "media_rapida")
    assert 3 not in rapidas and rapidas  # 3 +-10 % redondea a 3: se usa 2 y 4...
    assert all(otra.media_rapida < otra.media_lenta for _, _, otra in vs)  # ...y 4 (= lenta) se saltea


# --- sensibilidad -----------------------------------------------------------

def test_meseta_pasa():
    c = sobreajuste.CriteriosSobreajuste(min_operaciones=3)
    base = _corrida(None, None, [10] * 10)
    vecinos = [_corrida("stop_puntos", v, [8] * 10) for v in (1, 2, 3, 4)]
    s = sobreajuste.sensibilidad(base, vecinos, c)
    assert s["veredicto"] == sobreajuste.PASA and s["vecinos_ganadores"] == 1.0 and s["retencion"] == 0.8


def test_pico_aislado_en_un_parametro_es_sobreajustada():
    c = sobreajuste.CriteriosSobreajuste(min_operaciones=3)
    base = _corrida(None, None, [10] * 10)
    vecinos = [_corrida("stop_puntos", v, [8] * 10) for v in (1, 2, 3, 4)]
    vecinos += [_corrida("tp_puntos", v, [-2] * 10) for v in (1, 2, 3, 4)]
    s = sobreajuste.sensibilidad(base, vecinos, c)
    assert s["veredicto"] == sobreajuste.SOBREAJUSTADA and s["picos"] == ["tp_puntos"]


def test_vecinos_que_ganan_poco_dan_dudosa():
    c = sobreajuste.CriteriosSobreajuste(min_operaciones=3)
    base = _corrida(None, None, [10] * 10)
    vecinos = [_corrida("stop_puntos", v, [3] * 10) for v in (1, 2, 3, 4)]  # retienen 30 %
    s = sobreajuste.sensibilidad(base, vecinos, c)
    assert s["veredicto"] == sobreajuste.DUDOSA


# --- walk-forward ------------------------------------------------------------

def test_walk_forward_que_no_se_sostiene_afuera_es_sobreajustada():
    c = sobreajuste.CriteriosSobreajuste(wf_tramos=4, wf_min_operaciones_tramo=1)
    # 500 velas, 5 bloques de 100: gana solo en el primero, despues pierde
    indices = list(range(0, 500, 10))
    puntos = [10.0 if i < 100 else -3.0 for i in indices]
    w = sobreajuste.walk_forward([_corrida(None, None, puntos, indices)], 500, c)
    assert w["veredicto"] == sobreajuste.SOBREAJUSTADA and w["tramos_ganadores"] == "0/4"


def test_walk_forward_estable_pasa():
    c = sobreajuste.CriteriosSobreajuste(wf_tramos=4, wf_min_operaciones_tramo=1)
    indices = list(range(0, 500, 10))
    w = sobreajuste.walk_forward([_corrida(None, None, [5.0] * len(indices), indices)], 500, c)
    assert w["veredicto"] == sobreajuste.PASA and w["eficiencia"] == pytest.approx(1.0, abs=0.05)


# --- con velas ---------------------------------------------------------------

def test_ventaja_real_es_meseta_y_pasa():
    r = sobreajuste.analizar(_spec(), _serie(30000, 2.0), 0.01, COSTOS)
    assert r["veredicto"] == sobreajuste.PASA, r["motivos"]
    assert r["walk_forward"]["tramos_ganadores"] == "4/4"


@pytest.mark.parametrize("semilla", [2, 5, 8, 9])
def test_lo_mejor_de_muchas_sobre_ruido_no_pasa(semilla):
    """Minar datos: sobre una caminata al azar, la mejor de 36 reglas gana por suerte. No tiene que pasar.

    Stop = TP a proposito: con las velas sinteticas de los tests (mechas de ruido
    independiente) un TP mas grande que el stop "gana" por como se tocan las
    barreras dentro de la vela, y eso no es sobreajuste sino un artefacto de las
    velas de prueba. Por eso aca solo se varia ruptura_velas.
    """
    velas = _serie(20000, 0.0, semilla=semilla)
    mejor, neto_mejor = None, 0.0
    for n in range(4, 41, 2):
        for lado in ("compra", "venta"):
            e = _spec(ruptura_velas=n, lado=lado, stop_puntos=1000, tp_puntos=1000)
            neto = sum(evaluacion.operaciones_netas(e, velas, 0.01, evaluacion.Costos(20))[0])
            if neto > neto_mejor:
                mejor, neto_mejor = e, neto
    assert mejor is not None  # el azar dejo una "ganadora"
    criterios = sobreajuste.CriteriosSobreajuste(parametros=("ruptura_velas",))
    r = sobreajuste.analizar(mejor, velas, 0.01, evaluacion.Costos(20), criterios)
    assert r["veredicto"] != sobreajuste.PASA, r["motivos"]


def test_sintetico_de_deriv_24_7():
    """Volatility 75 Index: velas sin cortes de fin de semana, la prueba corre igual."""
    velas = _serie(20000, 2.0, inicio=1_700_000_000, paso=60)
    e = _spec(nombre="Vol75", simbolo="Volatility 75 Index", temporalidad="M1")
    r = sobreajuste.analizar(e, velas, 0.01, COSTOS)
    assert r["veredicto"] == sobreajuste.PASA, r["motivos"]


# --- la traba antes de sombra ------------------------------------------------

def _aprobada(reg, veredicto):
    reg.agregar(_spec(), "ia")
    c = reg.ver("Rupt")
    reg.mover(c["id"], APROBADA_BACKTEST, "test")
    if veredicto:
        reg.guardar(c["id"], referencia={"acierto": 0.5, "sobreajuste": {"veredicto": veredicto, "motivos": ["x"]}})


def test_el_backtest_que_pasa_guarda_el_veredicto(reg):
    reg.agregar(_spec(), "ia")
    r = circuito.probar(reg, "Rupt", _serie(30000, 2.0), 0.01, COSTOS)
    assert r["pasa"] and r["sobreajuste"]["veredicto"] == sobreajuste.PASA
    ref = reg.ver("Rupt")["referencia"]
    assert ref["sobreajuste"]["veredicto"] == sobreajuste.PASA and "acierto" in ref


def test_sobreajustada_no_pasa_a_sombra_y_no_se_descarta(reg):
    _aprobada(reg, sobreajuste.SOBREAJUSTADA)
    r = circuito.confirmar_mt5(reg, "Rupt", INFORME)
    assert not r["pasa"] and r["bloqueada_por_sobreajuste"]
    assert reg.ver("Rupt")["etapa"] == APROBADA_BACKTEST


def test_forzarla_la_pasa_y_queda_anotado(reg):
    _aprobada(reg, sobreajuste.SOBREAJUSTADA)
    r = circuito.confirmar_mt5(reg, "Rupt", INFORME, forzar_sobreajuste=True)
    assert r["pasa"] and r["forzada"]
    c = reg.ver("Rupt")
    assert c["etapa"] == SOMBRA and "FORZADA" in c["historial"][-1]["motivo"]
    assert c["historial"][-1]["datos"]["forzada"] is True


def test_sin_prueba_no_pasa_salvo_que_se_desactive(reg):
    _aprobada(reg, None)
    r = circuito.confirmar_mt5(reg, "Rupt", INFORME)
    assert r["bloqueada_por_sobreajuste"] and "falta la prueba" in r["motivos"][0]
    r = circuito.confirmar_mt5(reg, "Rupt", INFORME, reglas=circuito.Reglas(exigir_sobreajuste=False))
    assert r["pasa"] and reg.ver("Rupt")["etapa"] == SOMBRA


def test_dudosa_pasa_con_aviso(reg):
    _aprobada(reg, sobreajuste.DUDOSA)
    assert circuito.confirmar_mt5(reg, "Rupt", INFORME)["pasa"]
    assert "dudosa" in reg.ver("Rupt")["historial"][-1]["motivo"]


def test_el_mt5_que_pierde_se_descarta_igual(reg):
    _aprobada(reg, sobreajuste.SOBREAJUSTADA)
    r = circuito.confirmar_mt5(reg, "Rupt", {"operaciones": 80, "ganancia_neta": -5, "factor_beneficio": 0.9},
                               forzar_sobreajuste=True)
    assert not r["pasa"] and reg.ver("Rupt")["etapa"] == "descartada"


def test_probar_sobreajuste_para_una_aprobada_de_antes(reg):
    _aprobada(reg, None)
    h = Historial("US30", "M5", 0.01, _serie(30000, 2.0), [], "csv")
    r = servicio.probar_sobreajuste(reg, "Rupt", h, spread_puntos=200)
    assert r["ok"] and r["sobreajuste"]["veredicto"] == sobreajuste.PASA
    assert circuito.confirmar_mt5(reg, "Rupt", INFORME)["pasa"]


def test_probar_sobreajuste_no_corre_sobre_propuestas(reg):
    reg.agregar(_spec(), "ia")
    assert circuito.probar_sobreajuste(reg, "Rupt", _serie(500, 2.0), 0.01, COSTOS)["ok"] is False


def test_propia_en_sintetico_lleva_la_prueba(reg):
    h = Historial("Volatility 75 Index", "M1", 0.01, _serie(20000, 2.0, paso=60), [], "csv")
    regla = {"nombre": "Vol75_Sergio", "tipo": "ruptura", "ruptura_velas": 10, "lado": "compra",
             "stop_puntos": 2000, "tp_puntos": 2000}
    r = servicio.registrar_propia(reg, regla, h, autor="Sergio", spread_puntos=200)
    assert r["pasa"] and r["sobreajuste"]["veredicto"] in (sobreajuste.PASA, sobreajuste.DUDOSA)
    assert reg.ver("Vol75_Sergio")["referencia"]["sobreajuste"]


# --- evaluador de backtests --------------------------------------------------

def test_estabilidad_por_tramos_del_informe():
    est = evaluar_backtest.estabilidad([10.0] * 25 + [-1.0] * 75)
    assert est["tramos_ganadores"] == "1/4" and est["peso_del_mejor_tramo"] > 1
    r = evaluar_backtest.evaluar(evaluar_backtest.Transacciones([2.0, -1.0] * 60, 0.0, 1000.0))
    assert r["estabilidad"]["tramos_ganadores"] == "4/4"


def test_el_evaluador_adjunta_el_veredicto_de_la_fabrica(tmp_path, monkeypatch):
    monkeypatch.setenv("QH_FABRICA", str(tmp_path / "f.sqlite"))
    reg = Registro(tmp_path / "f.sqlite")
    _aprobada(reg, sobreajuste.DUDOSA)
    reg.cerrar()
    assert evaluar_backtest.sobreajuste_de("Rupt")["veredicto"] == sobreajuste.DUDOSA
    assert "no tiene" in evaluar_backtest.sobreajuste_de("Otra")["mensaje"]
