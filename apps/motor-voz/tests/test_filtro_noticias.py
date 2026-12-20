"""Filtro de noticias: el EA generado y la herramienta trader_noticias."""

import re

from motor_de_voz.bots import mql5
from motor_de_voz.bots.especificacion import validar
from motor_de_voz.seleccion_herramientas import GRUPOS, grupos_del_texto


def _spec(**extra):
    base = {"nombre": "Prueba", "simbolo": "US30", "temporalidad": "H1", "tipo": "ruptura"}
    return validar({**base, **extra})


def _sin_textos_ni_comentarios(codigo: str) -> str:
    codigo = re.sub(r'"(?:\\.|[^"\\])*"', '""', codigo)
    codigo = re.sub(r"'(?:\\.|[^'\\])*'", "''", codigo)
    return re.sub(r"//[^\n]*", "", codigo)


def test_el_ea_mira_el_calendario_de_mt5_antes_de_abrir():
    codigo = mql5.generar(_spec())
    limpio = _sin_textos_ni_comentarios(codigo)
    assert limpio.count("{") == limpio.count("}")
    assert limpio.count("(") == limpio.count(")")
    assert "$" not in codigo
    assert "CalendarValueHistory(" in codigo and "CalendarEventById(" in codigo
    assert "QuantumTrader\\\\noticias.cfg" in codigo
    # Declarado antes de usarse, y frena antes de pedir la senal.
    assert codigo.index("bool NoticiaEnCurso(") < codigo.index("void OnTick()")
    assert codigo.index("void RevisarNoticias()") < codigo.index("void OnTimer()")
    tick = codigo[codigo.index("void OnTick()"):]
    assert tick.index("NoticiaEnCurso(") < tick.index("Senal()")
    # El latido sigue diciendo "operando": la app no lo da por caido.
    assert 'AnotarEstado("pausa' not in codigo
    assert '".noticias.txt"' in codigo


def test_en_el_probador_y_sin_archivo_no_filtra():
    codigo = mql5.generar(_spec())
    cuerpo = codigo[codigo.index("bool NoticiaEnCurso("):codigo.index("void CerrarPorNoticia()")]
    assert "MQL_TESTER" in cuerpo
    assert 'NqVal(cfg, "activo") == "1"' in cuerpo


def test_cierra_solo_las_posiciones_de_su_bot():
    codigo = mql5.generar(_spec())
    cerrar = codigo[codigo.index("void CerrarPorNoticia()"):]
    cerrar = cerrar[: cerrar.index("\n}\n")]
    assert "POSITION_MAGIC) == InpMagic" in cerrar and "PositionGetString(POSITION_SYMBOL) == _Symbol" in cerrar


def test_los_sinteticos_de_deriv_no_miran_noticias():
    codigo = mql5.generar(_spec(simbolo="Volatility 75 Index"))
    assert "CalendarValueHistory" not in codigo
    assert "bool NoticiaEnCurso(" in codigo and "void RevisarNoticias()" in codigo
    limpio = _sin_textos_ni_comentarios(codigo)
    assert limpio.count("{") == limpio.count("}")


def test_la_herramienta_esta_en_el_grupo_de_bots_y_se_encuentra_por_palabras():
    assert "trader_noticias" in GRUPOS["bots"]
    assert "bots" in grupos_del_texto("¿por qué el bot está en pausa por la noticia?")
    assert "bots" in grupos_del_texto("qué hay en el calendario económico hoy")
