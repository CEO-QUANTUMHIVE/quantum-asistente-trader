"""Fabrica de estrategias: filtro, circuito, propuestas, resumenes y orquestador. Sin red ni MT5."""

from __future__ import annotations

import json
import random
from datetime import UTC, datetime, timedelta

import pytest

from motor_de_voz.bots import mql5, senales
from motor_de_voz.bots.especificacion import EspecificacionInvalida, validar
from motor_de_voz.bots.senales import Vela
from motor_de_voz.fabrica import circuito, datos, evaluacion, orquestador, proponer, resumenes
from motor_de_voz.fabrica.registro import (
    APROBADA_BACKTEST, DEMO, DESCARTADA, ESPERANDO_OK_REAL, PROPUESTA, REAL, SOMBRA, EtapaInvalida, Registro,
)

INICIO = 1_700_000_000
COSTOS = evaluacion.Costos(spread_puntos=200)


def _serie(n, deriva, semilla=1, inicio=INICIO, paso=300):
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


# --- horario ---------------------------------------------------------------


def test_horario_valida_y_cruza_medianoche():
    e = _spec(hora_desde=22, hora_hasta=2)
    assert e.abre_a_las(23) and e.abre_a_las(1) and not e.abre_a_las(2) and not e.abre_a_las(12)
    with pytest.raises(EspecificacionInvalida):
        _spec(hora_desde=10)
    with pytest.raises(EspecificacionInvalida):
        _spec(hora_desde=10, hora_hasta=10)


def test_hora_de_lee_epoch_iso_y_mt5():
    assert senales.hora_de(0) == 0
    assert senales.hora_de(1_700_000_000_000) == senales.hora_de(1_700_000_000) == 22  # milisegundos
    assert senales.hora_de("2026.03.02 14:30") == 14
    assert senales.hora_de("2026-03-02T09:05:00") == 9


def test_senales_fuera_de_horario_se_apagan():
    velas = _serie(3000, 1.0)
    todas = senales.calcular(_spec(), velas)
    con = senales.calcular(_spec(hora_desde=14, hora_hasta=16), velas)
    assert sum(1 for s in con if s) < sum(1 for s in todas if s)
    for i, s in enumerate(con):
        if s:
            assert 14 <= senales.hora_de(velas[i + 1].time) < 16


def test_el_ea_lleva_el_horario_y_solo_demo_por_defecto():
    codigo = mql5.generar(_spec(hora_desde=14, hora_hasta=16))
    assert "input int    InpHoraDesde = 14;" in codigo and "input int    InpHoraHasta = 16;" in codigo
    assert "if(!EnHorario(t))" in codigo
    assert "input bool   InpSoloDemo = true;" in codigo
    real = mql5.generar(_spec(), solo_demo=False, cuenta=123)
    assert "InpSoloDemo = false;" in real and "InpCuenta = 123;" in real


# --- filtro ----------------------------------------------------------------


def test_sin_costos_no_se_evalua():
    with pytest.raises(ValueError):
        evaluacion.evaluar(_spec(), _serie(500, 0), 0.01, evaluacion.Costos(0), 0)


def test_ruido_no_pasa_ni_probando_muchas():
    velas = _serie(20000, 0.0, semilla=7)
    base = {"simbolo": "US30", "temporalidad": "M5", "lote": 0.01, "stop_base": 1500}
    pasaron = 0
    for i, e in enumerate(proponer.al_azar(base, 25, semilla=3)):
        pasaron += evaluacion.evaluar(e, velas, 0.01, COSTOS, i).pasa
    assert pasaron == 0


def test_con_ventaja_real_pasa_y_la_ia_no_ve_lo_no_visto():
    r = evaluacion.evaluar(_spec(), _serie(30000, 2.0), 0.01, COSTOS, 0)
    assert r.pasa, r.motivos
    assert r.pruebas == 1 and r.alfa_corregido == pytest.approx(0.05)
    visible = json.dumps(r.para_la_ia())
    assert "no_visto" not in visible and "tramos" not in visible


def test_la_correccion_endurece_con_mas_pruebas():
    velas = _serie(30000, 1.0)
    r1 = evaluacion.evaluar(_spec(), velas, 0.01, evaluacion.Costos(100), 0)
    r2 = evaluacion.evaluar(_spec(), velas, 0.01, evaluacion.Costos(100), 999)
    assert r2.alfa_corregido == pytest.approx(0.05 / 1000)
    assert r2.alfa_corregido < r1.alfa_corregido


def test_ganar_poco_contra_el_costo_no_alcanza():
    r = evaluacion.evaluar(_spec(), _serie(30000, 1.0), 0.01, COSTOS, 0)
    assert not r.pasa and any("veces lo que cuesta" in m for m in r.motivos)


def test_degradacion_binomial():
    assert evaluacion.degradacion(5, 30, 0.6) < 0.01
    assert evaluacion.degradacion(17, 30, 0.6) > 0.2


# --- registro y circuito ---------------------------------------------------


def test_la_misma_regla_con_otro_nombre_no_se_prueba_dos_veces(reg):
    c, nueva = reg.agregar(_spec(), "ia")
    assert nueva and c["etapa"] == PROPUESTA
    _, otra = reg.agregar(_spec(nombre="OtroNombre", lote=0.05), "youtube")
    assert not otra


def test_no_se_saltea_etapas(reg):
    c, _ = reg.agregar(_spec(), "ia")
    with pytest.raises(EtapaInvalida):
        reg.mover(c["id"], REAL, "atajo")
    with pytest.raises(EtapaInvalida):
        reg.mover(c["id"], SOMBRA, "atajo")


def test_circuito_completo_y_real_solo_con_ok(reg):
    t0 = datetime(2026, 1, 1, tzinfo=UTC)
    reg.agregar(_spec(), "ia", ahora=t0)
    r = circuito.probar(reg, "Rupt", _serie(30000, 2.0), 0.01, COSTOS, ahora=t0)
    assert r["pasa"] and reg.ver("Rupt")["etapa"] == APROBADA_BACKTEST
    assert reg.pruebas() == 1
    assert circuito.probar(reg, "Rupt", _serie(300, 2.0), 0.01, COSTOS)["ok"] is False  # una sola vez

    informe = {"operaciones": 80, "ganancia_neta": 900.0, "factor_beneficio": 1.6, "acierto_pct": 70.0}
    assert circuito.confirmar_mt5(reg, "Rupt", informe, ahora=t0)["pasa"]
    assert reg.ver("Rupt")["etapa"] == SOMBRA

    # sombra: velas que llegan despues de entrar en sombra
    inicio_sombra = int(datetime.fromisoformat(reg.ver("Rupt")["etapa_desde"]).timestamp())
    nuevas = _serie(1500, 2.0, semilla=9, inicio=inicio_sombra)
    t1 = t0 + timedelta(days=20)
    r = circuito.revisar_sombra(reg, "Rupt", nuevas, 0.01, COSTOS, ahora=t1)
    assert r["cambio"] == DEMO, r

    # demo: plata real del EA; pocas operaciones todavia no alcanza
    t2 = t1 + timedelta(days=5)
    assert circuito.revisar_cuenta(reg, "Rupt", [20.0, -10.0] * 5, ahora=t2)["cambio"] is None
    t3 = t1 + timedelta(days=25)
    resultados = [20.0, 20.0, 20.0, -20.0, 20.0, -20.0, 20.0] * 5
    assert circuito.revisar_cuenta(reg, "Rupt", resultados, ahora=t3)["cambio"] == ESPERANDO_OK_REAL

    # nunca pasa sola a real
    assert reg.ver("Rupt")["etapa"] == ESPERANDO_OK_REAL
    assert circuito.aprobar_real(reg, "Rupt", "", 123)["ok"] is False
    assert circuito.aprobar_real(reg, "Rupt", "Sergio", 0)["ok"] is False
    assert circuito.aprobar_real(reg, "Rupt", "Sergio", 123)["ok"] is True
    assert reg.ver("Rupt")["etapa"] == REAL

    # en real, si se rompe, baja sola a sombra
    r = circuito.revisar_cuenta(reg, "Rupt", [-20.0] * 12 + [20.0] * 2, ahora=t3 + timedelta(days=3))
    assert r["cambio"] == SOMBRA


def test_aprobar_real_no_funciona_desde_demo(reg):
    reg.agregar(_spec(), "ia")
    assert circuito.aprobar_real(reg, "Rupt", "Sergio", 1)["ok"] is False


def test_lo_que_no_pasa_se_descarta_y_cuenta_la_prueba(reg):
    reg.agregar(_spec(), "ia")
    circuito.probar(reg, "Rupt", _serie(30000, 1.0), 0.01, COSTOS)
    assert reg.ver("Rupt")["etapa"] == DESCARTADA and reg.pruebas() == 1
    reg.agregar(_spec(nombre="Otra", stop_puntos=1500), "ia")
    circuito.probar(reg, "Otra", _serie(30000, 0.0), 0.01, COSTOS)
    assert reg.pruebas() == 1  # murio en entrenamiento: no miro lo no visto


def test_mt5_que_no_gana_descarta(reg):
    reg.agregar(_spec(), "ia")
    circuito.probar(reg, "Rupt", _serie(30000, 2.0), 0.01, COSTOS)
    r = circuito.confirmar_mt5(reg, "Rupt", {"operaciones": 80, "ganancia_neta": -5, "factor_beneficio": 0.9})
    assert not r["pasa"] and reg.ver("Rupt")["etapa"] == DESCARTADA


# --- propuestas ------------------------------------------------------------


BASE = {"simbolo": "US30", "temporalidad": "M5", "lote": 0.01, "hora_desde": 16, "hora_hasta": 18}


def test_la_ia_no_sale_del_horario_ni_de_los_tipos():
    texto = json.dumps({"estrategias": [
        {"tipo": "rsi", "lado": "ambos", "stop_puntos": 300, "tp_puntos": 600, "rsi_periodo": 7,
         "rsi_sobreventa": 20, "rsi_sobrecompra": 80, "hora_desde": 3, "hora_hasta": 5, "idea": "x"},
        {"tipo": "martingala", "stop_puntos": 1, "tp_puntos": 1},
        {"tipo": "rsi", "lado": "ambos", "stop_puntos": 300, "tp_puntos": 600, "rsi_periodo": 7,
         "rsi_sobreventa": 20, "rsi_sobrecompra": 80},
    ]})
    salida = proponer.interpretar(texto, BASE)
    assert len(salida) == 1
    assert (salida[0].hora_desde, salida[0].hora_hasta) == (16, 18)
    assert salida[0].nombre.startswith("IA_US30_rsi")


def test_basura_de_la_ia_no_rompe():
    assert proponer.interpretar("no es json", BASE) == []
    assert proponer.interpretar('{"estrategias": "x"}', BASE) == []


def test_el_historial_para_la_ia_solo_tiene_entrenamiento(reg):
    reg.agregar(_spec(), "ia")
    circuito.probar(reg, "Rupt", _serie(30000, 2.0), 0.01, COSTOS)
    texto = proponer._historial(reg.listar())
    assert "R " in texto and "p=" not in texto and "no_visto" not in texto


def test_al_azar_da_distintas():
    salida = proponer.al_azar(BASE, 5, semilla=1)
    assert len(salida) == 5 and len({e.nombre for e in salida}) == 5


# --- resumenes de YouTube --------------------------------------------------


RESUMEN = """---
nombre: Ruptura_Apertura_NY
autor: Canal de ejemplo
fuente: https://youtube.com/watch?v=ejemplo
activo: US30
temporalidad: M5
horario: 16-18
tipo: ruptura
ruptura_velas: 6
lado: ambos
stop_puntos: 400
tp_puntos: 800
riesgo_pct: 0.5
operaciones_max_dia: 2
---
## Reglas
Entra cuando cierra fuera del rango de las primeras velas.
"""


def test_resumen_con_tipo_se_convierte_directo():
    r = resumenes.leer(RESUMEN, "x.md")
    t = resumenes.directo(r)
    assert t.ok and t.especificacion.hora_desde == 16 and t.especificacion.ruptura_velas == 6
    assert r.riesgo == {"riesgo_pct": 0.5, "operaciones_max_dia": 2}


def test_resumen_sin_stop_no_se_inventa():
    r = resumenes.leer(RESUMEN.replace("stop_puntos: 400\n", ""))
    assert not resumenes.directo(r).ok


def test_resumen_mal_formado():
    with pytest.raises(resumenes.ResumenInvalido):
        resumenes.leer("sin cabecera")
    with pytest.raises(resumenes.ResumenInvalido):
        resumenes.leer(RESUMEN.replace("activo: US30\n", ""))


def test_la_ia_puede_decir_que_no_es_traducible():
    r = resumenes.leer(RESUMEN.replace("tipo: ruptura\n", "").replace("Ruptura_Apertura_NY", "Apertura_NY"))
    t = resumenes.interpretar_ia('{"traducible": false, "por_que": "usa velas envolventes", "falta": ["patron"]}', r)
    assert not t.ok and "envolventes" in t.por_que
    t = resumenes.interpretar_ia(
        '{"traducible": true, "tipo": "rsi", "rsi_periodo": 2, "rsi_sobreventa": 10, "rsi_sobrecompra": 90,'
        ' "lado": "ambos", "stop_puntos": 300, "tp_puntos": 300, "supuestos": ["RSI de 2"]}', r)
    assert t.ok and t.especificacion.tipo == "rsi" and t.supuestos == ["RSI de 2"]


def test_el_ejemplo_del_repo_se_lee():
    import pathlib

    raiz = pathlib.Path(__file__).resolve().parents[3]
    for archivo in (raiz / "docs" / "fabrica" / "resumenes").glob("*.md"):
        if archivo.name != "FORMATO.md":
            assert resumenes.directo(resumenes.leer_archivo(archivo)).ok


# --- datos -----------------------------------------------------------------


def test_csv_del_exportador_con_spread():
    texto = "#symbol=US30\n#timeframe=M5\n#point=0.01\ntime,open,high,low,close,tick_volume,spread\n"
    for i, hora in enumerate([15, 16, 16, 17, 20]):
        texto += f"2026.03.02 {hora:02d}:{i:02d},100,101,99,100.5,10,{[50, 300, 100, 200, 900][i]}\n"
    h = datos.leer_texto(texto)
    assert h.simbolo == "US30" and h.punto == 0.01 and len(h.velas) == 5
    assert datos.spread_de(h, _spec(hora_desde=16, hora_hasta=18)) == 300


def test_csv_manual_de_mt5_con_tabs():
    texto = "<DATE>\t<TIME>\t<OPEN>\t<HIGH>\t<LOW>\t<CLOSE>\t<TICKVOL>\t<VOL>\t<SPREAD>\n"
    texto += "2026.03.02\t16:00:00\t1\t2\t0.5\t1.5\t3\t0\t12\n"
    h = datos.leer_texto(texto)
    assert h.spreads == [12.0] and senales.hora_de(h.velas[0].time) == 16


def test_velas_del_mcp_y_error_claro():
    v = datos.velas_de_mcp({"history": [{"time": 1, "open": 1, "high": 2, "low": 0.5, "close": 1.5}]})
    assert v[0].close == 1.5
    with pytest.raises(datos.DatosInvalidos):
        datos.velas_de_mcp({"error": "x"})


# --- orquestador -----------------------------------------------------------


def _cand(nombre, etapa, simbolo="US30", t=3.0, **riesgo):
    e = _spec(nombre=nombre, simbolo=simbolo, hora_desde=16, hora_hasta=18)
    from motor_de_voz.fabrica.registro import especificacion_a_dict

    return {"nombre": nombre, "etapa": etapa, "especificacion": especificacion_a_dict(e), "riesgo": riesgo,
            "historial": [{"datos": {"t": t}}]}


def test_plan_por_cuenta_activo_y_topes():
    cands = [
        _cand("A", DEMO, t=5), _cand("B", DEMO, t=4), _cand("C", DEMO, t=3),  # 3 en US30: tope 2
        _cand("D", REAL, simbolo="US100", riesgo_pct=0.5), _cand("E", SOMBRA), _cand("F", DESCARTADA),
    ]
    plan = orquestador.planificar(cands, {"F": "demo"})
    assert plan["puestos_despues"] == {"D": "real", "A": "demo", "B": "demo"}
    assert {"accion": "detener", "nombre": "F", "cuenta": "demo"} in plan["acciones"]
    poner_d = next(a for a in plan["acciones"] if a.get("nombre") == "D")
    assert poner_d["solo_demo"] is False
    assert poner_d["limites"]["limites"]["riesgoPorOperacionPct"] == 0.5
    assert poner_d["limites"]["limites"]["horario"] == [{"desde": "16:00", "hasta": "18:00"}]
    assert plan["en_sombra"] == ["E"] and plan["esperan"][0]["nombre"] == "C"
    assert plan["avisos"]  # hoy la app pone uno por MetaTrader


# --- servicio y linea de comandos -----------------------------------------


def _csv(tmp_path, velas, spread=200):
    from datetime import datetime as dt

    filas = ["#symbol=US30", "#timeframe=M5", "#point=0.01", "time,open,high,low,close,tick_volume,spread"]
    for v in velas:
        t = dt.fromtimestamp(v.time, UTC).strftime("%Y.%m.%d %H:%M")
        filas.append(f"{t},{v.open},{v.high},{v.low},{v.close},1,{spread}")
    ruta = tmp_path / "US30_M5.csv"
    ruta.write_text("\n".join(filas))
    return ruta


def test_una_vuelta_sin_ia_registra_y_filtra(tmp_path, reg):
    import asyncio

    from motor_de_voz.fabrica import servicio

    h = datos.leer_csv(_csv(tmp_path, _serie(6000, 0.0)))
    r = asyncio.run(servicio.proponer_y_probar(reg, h, 3, usar_ia=False))
    assert r["ok"] and r["probadas"] == 3 and r["propuestas_por"] == "azar"
    assert all(c["etapa"] != PROPUESTA for c in reg.listar())
    assert servicio.estado(reg)["ok"]


def test_codigo_ea_es_solo_demo_hasta_el_ok(reg):
    from motor_de_voz.fabrica import servicio

    reg.agregar(_spec(), "ia")
    assert servicio.codigo_ea(reg, "Rupt")["solo_demo"] is True


def test_cli_estado(tmp_path, monkeypatch, capsys):
    from motor_de_voz.fabrica.__main__ import main

    monkeypatch.setenv("QH_FABRICA", str(tmp_path / "f.sqlite"))
    assert main(["ciclo", "--velas", str(_csv(tmp_path, _serie(3000, 0.0))), "--cantidad", "2", "--sin-ia"]) == 0
    assert main(["estado"]) == 0
    assert "pruebas_totales" in capsys.readouterr().out


def test_un_resumen_de_bollinger_no_se_traduce_a_otra_regla():
    r = resumenes.leer(RESUMEN.replace("Ruptura_Apertura_NY", "Bollinger_Squeeze").replace("tipo: ruptura\n", ""))
    t = resumenes.interpretar_ia(
        '{"traducible": true, "tipo": "ruptura", "ruptura_velas": 20, "lado": "ambos",'
        ' "stop_puntos": 400, "tp_puntos": 800}', r)
    assert not t.ok and "no coincide" in t.por_que
