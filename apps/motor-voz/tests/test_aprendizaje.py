from __future__ import annotations

import json

import pytest

from motor_de_voz import aprendizaje
from motor_de_voz.aprendizaje import INSTRUCCION_MODO_APRENDIZAJE, ModoAprendizaje


class _MensajeFalso:
    def __init__(self) -> None:
        self.content: list[str] = ["mensaje de la persona"]


def test_activa_e_inyecta_el_modo_en_el_turno() -> None:
    modo = ModoAprendizaje()
    respuesta = modo.recibir('{"modo_aprendizaje": true}')
    mensaje = _MensajeFalso()

    modo.inyectar_en(mensaje)

    assert json.loads(respuesta) == {"ok": True, "modo_aprendizaje": True}
    assert modo.activo is True
    assert mensaje.content == ["mensaje de la persona", INSTRUCCION_MODO_APRENDIZAJE]


def test_desactivado_no_inyecta_nada() -> None:
    modo = ModoAprendizaje()
    modo.recibir('{"modo_aprendizaje": true}')
    modo.recibir('{"modo_aprendizaje": false}')
    mensaje = _MensajeFalso()

    modo.inyectar_en(mensaje)

    assert modo.activo is False
    assert mensaje.content == ["mensaje de la persona"]


def test_rechaza_un_payload_sin_booleano() -> None:
    modo = ModoAprendizaje()

    with pytest.raises(ValueError, match="booleano"):
        modo.recibir('{"modo_aprendizaje": "si"}')


def test_sin_aprender_no_se_aprende_pero_la_charla_sigue() -> None:
    """Regla de producto: sin el boton Aprender no entra ningun recuerdo.

    La charla si entra a la transcripcion de la sesion, de la que salen los
    temas (`episodios.py`); cruda no se guarda en ningun lado.
    """
    from motor_de_voz.aprendizaje import que_guardar

    assert que_guardar("user", False) == (False, True)
    assert que_guardar("assistant", False) == (False, True)
    assert que_guardar("system", False) == (False, False)


def test_con_aprender_se_aprende_solo_del_usuario() -> None:
    from motor_de_voz.aprendizaje import que_guardar

    assert que_guardar("user", True) == (True, True)
    assert que_guardar("assistant", True) == (False, True)
    assert que_guardar("system", True) == (False, False)


def test_la_instruccion_del_modo_habilita_la_memoria() -> None:
    from motor_de_voz.aprendizaje import INSTRUCCION_MODO_APRENDIZAJE

    assert "trader_recordar" in INSTRUCCION_MODO_APRENDIZAJE


# --- Vision unida al boton Aprender (19/12/2026) ------------------------------


def test_la_vision_va_solo_con_aprender():
    assert aprendizaje.usa_vision(True) is True
    assert aprendizaje.usa_vision(False) is False


def test_en_modo_ensenanza_los_numeros_salen_de_las_herramientas():
    assert "nunca de la imagen" in aprendizaje.INSTRUCCION_MODO_APRENDIZAJE
