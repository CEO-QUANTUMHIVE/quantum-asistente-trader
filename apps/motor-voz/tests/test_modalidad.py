"""Lo escrito se contesta escribiendo: sin sala, sin worker y sin TTS.

La sesion es falsa a proposito. Lo unico que se mide es el interruptor que
mira livekit-agents (`output.audio_enabled`) en el momento exacto en que crea
la respuesta, que es cuando decide si sintetiza voz o no.
"""

from __future__ import annotations

import contextlib
from typing import Any

import pytest

from motor_de_voz.modalidad import RespuestaModal


class _SalidaFalsa:
    def __init__(self) -> None:
        self.audio_enabled = True
        self.cambios: list[bool] = []

    def set_audio_enabled(self, encendido: bool) -> None:
        self.audio_enabled = encendido
        self.cambios.append(encendido)


class _RespuestaFalsa:
    """Un SpeechHandle de mentira: se termina cuando el test lo decide."""

    def __init__(self) -> None:
        self._callbacks: list[Any] = []

    def add_done_callback(self, callback: Any) -> None:
        self._callbacks.append(callback)

    def terminar(self) -> None:
        for callback in self._callbacks:
            callback(self)


class _SesionFalsa:
    def __init__(self, *, con_candado: bool = True, falla: Exception | None = None) -> None:
        self.output = _SalidaFalsa()
        self.pedidos: list[dict] = []
        self.respuestas: list[_RespuestaFalsa] = []
        self.interrupciones = 0
        # El dato que importa: como estaba el audio cuando se creo cada
        # respuesta. Mirarlo despues no sirve, livekit-agents lo lee una vez.
        self.audio_al_generar: list[bool] = []
        self.candado_tomado = 0
        self._falla = falla
        if con_candado:
            self._claim_user_turn = self._candado

    @contextlib.asynccontextmanager
    async def _candado(self):
        self.candado_tomado += 1
        yield

    async def interrupt(self) -> None:
        self.interrupciones += 1

    def generate_reply(self, **kwargs: Any) -> _RespuestaFalsa:
        self.audio_al_generar.append(self.output.audio_enabled)
        self.pedidos.append(kwargs)
        if self._falla is not None:
            raise self._falla
        respuesta = _RespuestaFalsa()
        self.respuestas.append(respuesta)
        return respuesta


class _EventoFalso:
    def __init__(self, text: str) -> None:
        self.text = text


async def test_lo_escrito_se_genera_con_el_audio_apagado() -> None:
    sesion = _SesionFalsa()
    modal = RespuestaModal()

    await modal.al_escribir(sesion, _EventoFalso("como viene el euro dolar"))

    assert sesion.audio_al_generar == [False]
    assert sesion.interrupciones == 1
    assert sesion.candado_tomado == 1
    assert sesion.pedidos == [
        {"user_input": "como viene el euro dolar", "input_modality": "text"}
    ]


async def test_el_audio_vuelve_cuando_termina_la_respuesta_escrita() -> None:
    sesion = _SesionFalsa()
    modal = RespuestaModal()

    await modal.al_escribir(sesion, _EventoFalso("hola"))
    assert sesion.output.audio_enabled is False
    assert modal.escritos_en_curso == 1

    _terminar_todas(sesion)

    assert sesion.output.audio_enabled is True
    assert modal.escritos_en_curso == 0


async def test_dos_escritos_seguidos_no_se_devuelven_la_voz_entre_ellos() -> None:
    sesion = _SesionFalsa()
    modal = RespuestaModal()

    await modal.al_escribir(sesion, _EventoFalso("uno"))
    primera = _ultima_respuesta(sesion)
    await modal.al_escribir(sesion, _EventoFalso("dos"))

    assert sesion.audio_al_generar == [False, False]

    primera.terminar()
    assert sesion.output.audio_enabled is False, "el segundo escrito sigue sin contestar"

    _ultima_respuesta(sesion).terminar()
    assert sesion.output.audio_enabled is True


async def test_hablar_devuelve_la_voz_aunque_haya_un_escrito_en_vuelo() -> None:
    sesion = _SesionFalsa()
    modal = RespuestaModal()

    await modal.al_escribir(sesion, _EventoFalso("mira el grafico"))
    modal.al_hablar(sesion)

    assert sesion.output.audio_enabled is True

    # El callback del escrito llega tarde y no tiene que volver a apagar nada.
    _ultima_respuesta(sesion).terminar()
    assert sesion.output.audio_enabled is True
    assert modal.escritos_en_curso == 0


async def test_hablar_repetido_no_toca_el_interruptor() -> None:
    sesion = _SesionFalsa()
    modal = RespuestaModal()

    # `al_hablar` corre una vez por transcripcion parcial: si no fuera
    # idempotente, cada palabra dicha ensuciaria el log con un warning.
    modal.al_hablar(sesion)
    modal.al_hablar(sesion)

    assert sesion.output.cambios == []


async def test_un_mensaje_vacio_no_apaga_nada() -> None:
    sesion = _SesionFalsa()
    modal = RespuestaModal()

    await modal.al_escribir(sesion, _EventoFalso("   "))

    assert sesion.output.cambios == []
    assert sesion.pedidos == []


async def test_si_falla_la_generacion_el_audio_no_queda_apagado() -> None:
    sesion = _SesionFalsa(falla=RuntimeError("la sesion se estaba cerrando"))
    modal = RespuestaModal()

    with pytest.raises(RuntimeError):
        await modal.al_escribir(sesion, _EventoFalso("hola"))

    assert sesion.output.audio_enabled is True
    assert modal.escritos_en_curso == 0


async def test_sin_claim_user_turn_igual_contesta() -> None:
    # Si una version futura de livekit-agents saca el candado privado, el
    # mensaje escrito se sigue contestando en vez de reventar la sesion.
    sesion = _SesionFalsa(con_candado=False)
    modal = RespuestaModal()

    await modal.al_escribir(sesion, _EventoFalso("hola"))

    assert sesion.audio_al_generar == [False]
    assert sesion.interrupciones == 1


def _ultima_respuesta(sesion: _SesionFalsa) -> _RespuestaFalsa:
    return sesion.respuestas[-1]


def _terminar_todas(sesion: _SesionFalsa) -> None:
    for respuesta in sesion.respuestas:
        respuesta.terminar()
