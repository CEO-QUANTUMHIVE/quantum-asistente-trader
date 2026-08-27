from __future__ import annotations

import json

import pytest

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
