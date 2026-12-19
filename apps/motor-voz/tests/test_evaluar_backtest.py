"""Evaluacion de informes del Strategy Tester. Informes armados a mano con el
formato documentado de MT5: hay que validarlo con un informe real de la PC."""

from __future__ import annotations

import json
import os
import random

import pytest

from motor_de_voz import evaluar_backtest as ev

CABECERA_EN = ["Time", "Deal", "Symbol", "Type", "Direction", "Volume", "Price", "Order", "Commission", "Swap", "Profit", "Balance", "Comment"]
CABECERA_ES = ["Fecha/Hora", "Transacción", "Símbolo", "Tipo", "Dirección", "Volumen", "Precio", "Orden", "Comisión", "Swap", "Beneficio", "Balance", "Comentario"]


def _filas(netos, cabecera=CABECERA_EN, comision=-1.0, deposito=10000.0):
    filas = [cabecera, ["2025.12.01 00:00", "1", "", "balance", "", "", "", "", "0.00", "0.00", f"{deposito:.2f}", f"{deposito:.2f}", ""]]
    for i, x in enumerate(netos):
        filas.append(["2025.12.02 16:35", str(2 * i + 2), "US30", "buy", "in", "0.10", "44000", "", f"{comision:.2f}", "0.00", "0.00", "", ""])
        filas.append(["2025.12.02 17:05", str(2 * i + 3), "US30", "sell", "out", "0.10", "44010", "", f"{comision:.2f}", "0.00", f"{x - 2 * comision:.2f}", "", ""])
    return filas


def _html(filas):
    cuerpo = "".join("<tr>" + "".join(f"<td>{c}</td>" for c in f) + "</tr>" for f in filas)
    return f"<html><body><table><tr><td>Total Net Profit:</td><td>x</td></tr></table><table>{cuerpo}<tr><td></td></tr></table></body></html>"


def _xml(filas):
    def fila(f):
        return "<Row>" + "".join(f'<Cell><Data ss:Type="String">{c}</Data></Cell>' for c in f) + "</Row>"
    return (
        '<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" '
        'xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Report"><Table>'
        + "".join(fila(f) for f in filas)
        + "</Table></Worksheet></Workbook>"
    )


def _netos(n, media, desvio=20.0, semilla=1):
    r = random.Random(semilla)
    return [round(r.gauss(media, desvio), 2) for _ in range(n)]


def test_lee_html_en_ingles_con_comision_de_entrada_y_salida():
    netos = [10.0, -5.0, 20.0]
    t = ev.transacciones(ev.filas_de(_html(_filas(netos))))
    # cada salida trae su comision; la de entrada va aparte
    assert t.netos == pytest.approx([11.0, -4.0, 21.0])
    assert t.comision_entradas == pytest.approx(-3.0)
    assert t.deposito == 10000.0
    assert ev.evaluar(t)["ganancia_neta"] == pytest.approx(25.0)


def test_lee_xml_y_cabecera_en_castellano():
    netos = [10.0, -5.0]
    t = ev.transacciones(ev.filas_de(_xml(_filas(netos, CABECERA_ES))))
    assert len(t.netos) == 2


def test_ventaja_clara_con_muchas_operaciones():
    r = ev.evaluar(ev.transacciones(ev.filas_de(_html(_filas(_netos(200, 8.0))))))
    assert r["operaciones"] == 200
    assert r["probabilidad_azar"] < 0.05
    assert r["veredicto"].startswith("Ganó y es poco probable")


def test_pocas_operaciones_no_alcanza():
    r = ev.evaluar(ev.transacciones(ev.filas_de(_html(_filas(_netos(40, 8.0))))))
    assert "no alcanza para concluir" in r["veredicto"]


def test_ganancia_chica_se_explica_por_azar():
    r = ev.evaluar(ev.transacciones(ev.filas_de(_html(_filas([20.5, -20.0] * 100)))))
    assert r["ganancia_neta"] > 0, "la muestra tiene que ganar algo para que el test diga algo"
    assert r["probabilidad_azar"] > 0.2
    assert "azar" in r["veredicto"]


def test_perdedora():
    r = ev.evaluar(ev.transacciones(ev.filas_de(_html(_filas(_netos(150, -3.0))))))
    assert r["veredicto"].startswith("Perdió")


def test_gana_menos_de_dos_spreads_es_fragil():
    r = ev.evaluar(ev.transacciones(ev.filas_de(_html(_filas(_netos(200, 8.0))))), spread_por_operacion=5.0)
    assert r["spreads_por_operacion"] < 2
    assert "dos spreads" in r["veredicto"]


def test_drawdown_sobre_el_pico():
    t = ev.Transacciones([100.0, -50.0, -50.0, 30.0], 0.0, 1000.0)
    r = ev.evaluar(t)
    assert r["drawdown_maximo"] == 100.0
    assert r["drawdown_maximo_pct"] == pytest.approx(100 / 1100 * 100, abs=0.1)


def test_utf16_y_carpeta_toma_el_mas_nuevo(tmp_path):
    viejo = tmp_path / "viejo.html"
    viejo.write_text(_html(_filas([1.0])), encoding="utf-8")
    nuevo = tmp_path / "ReportTester.html"
    nuevo.write_bytes(_html(_filas(_netos(120, 8.0))).encode("utf-16"))
    os.utime(viejo, (1, 1))
    r = ev.evaluar_archivo(str(tmp_path))
    assert r["archivo"].endswith("ReportTester.html")
    assert r["operaciones"] == 120
    assert "operaciones" in ev.para_voz(r)


def test_archivo_sin_tabla_dice_que_vio(tmp_path):
    malo = tmp_path / "x.html"
    malo.write_text("<table><tr><td>Hola</td><td>Chau</td></tr></table>", encoding="utf-8")
    with pytest.raises(ev.InformeIlegible, match="Columnas vistas: chau, hola"):
        ev.evaluar_archivo(str(malo))
    with pytest.raises(ev.InformeIlegible, match=r"\.html o \.xml"):
        ev.evaluar_archivo(str(tmp_path / "x.txt"))


def test_la_herramienta_devuelve_resumen_y_error_tipado(tmp_path):
    import asyncio

    (herramienta,) = ev.registrar()
    ok = tmp_path / "r.html"
    ok.write_text(_html(_filas(_netos(120, 8.0))), encoding="utf-8")
    datos = json.loads(asyncio.run(herramienta(str(ok))))
    assert datos["ok"] and datos["resumen"]
    error = json.loads(asyncio.run(herramienta(str(tmp_path / "no.html"))))
    assert error == {"ok": False, "tipo": "VALIDATION_ERROR", "mensaje": f"no existe {tmp_path / 'no.html'}"}
