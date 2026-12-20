import asyncio
import types

import pytest

from motor_de_voz import sala


class _Ctx:
    def __init__(self, error=None):
        self.error = error
        self.room = types.SimpleNamespace(name="sala-1")

    async def wait_for_participant(self):
        if self.error:
            raise self.error
        return "persona"


def test_devuelve_la_persona():
    assert asyncio.run(sala.esperar_participante(_Ctx())) == "persona"


def test_sala_cerrada_antes_de_entrar_no_rompe():
    ctx = _Ctx(RuntimeError("room disconnected while waiting for participant"))
    assert asyncio.run(sala.esperar_participante(ctx)) is None
    assert asyncio.run(sala.esperar_participante(_Ctx(RuntimeError("room is not connected")))) is None


def test_otro_error_sigue_subiendo():
    with pytest.raises(RuntimeError):
        asyncio.run(sala.esperar_participante(_Ctx(RuntimeError("otra cosa"))))
