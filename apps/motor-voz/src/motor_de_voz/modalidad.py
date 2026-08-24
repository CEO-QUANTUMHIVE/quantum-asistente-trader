"""Por donde sale la respuesta: lo escrito se contesta escribiendo.

Sin esto el agente contesta SIEMPRE con voz. El pipeline arma la respuesta en
texto y despues la lee, sin mirar por donde entro el mensaje: escribir en el
chat con gente alrededor terminaba en el parlante.

El interruptor es `session.output.audio_enabled`, y no es un mute.
livekit-agents resuelve, justo cuando arranca cada respuesta
(`voice/agent_activity.py`):

    audio_output = session.output.audio if session.output.audio_enabled else None

Con `None` ni siquiera llama al TTS: un mensaje escrito no gasta caracteres de
Fish, y el texto sale de una en vez de ir al ritmo del habla.

La transcripcion no se toca: sigue prendida siempre, asi que quien habla ve la
respuesta escrita en el chat igual que antes. Lo unico que se enciende y se
apaga es el audio.

Este modulo no importa livekit a proposito: asi el test lo ejercita con una
sesion falsa, sin worker ni sala de por medio.
"""

from __future__ import annotations

import contextlib
from collections.abc import Awaitable, Callable
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from livekit.agents import AgentSession
    from livekit.agents.voice import room_io


class RespuestaModal:
    """Apaga el audio mientras se contesta un mensaje escrito.

    Lleva un contador y no una bandera porque los mensajes escritos se pisan:
    si llegan dos seguidos, el primero en terminar no tiene que devolverle la
    voz al segundo, que todavia se esta contestando.
    """

    def __init__(self, preparar: Callable[[str], Awaitable[Any]] | None = None) -> None:
        self._escritos = 0
        self._preparar = preparar

    @property
    def escritos_en_curso(self) -> int:
        """Cuantas respuestas escritas quedan sin terminar."""
        return self._escritos

    async def al_escribir(self, sesion: AgentSession, evento: room_io.TextInputEvent) -> None:
        """El `text_input_cb` de RoomIO: contesta por escrito lo que llego escrito.

        Hace lo mismo que el callback por defecto de livekit-agents --reclamar
        el turno, interrumpir, generar-- pero con el audio apagado alrededor.
        """
        texto = (getattr(evento, "text", "") or "").strip()
        if not texto:
            return

        # `preparar` puede devolver un ChatMessage en vez del texto pelado, y
        # ahi es donde el camino escrito consigue ojos: `generate_reply` usa el
        # mensaje TAL CUAL cuando no es un str (`agent_session.py`), asi que se
        # le puede adjuntar la foto del grafico igual que en el camino hablado.
        # Sin esto la vision no existia para quien escribe: con el microfono
        # apagado el agente contestaba "no tengo acceso a la pantalla" aunque
        # estuviera compartida.
        entrada: Any = await self._preparar(texto) if self._preparar is not None else texto

        self._escritos += 1
        _audio(sesion, encendido=False)
        try:
            async with _turno_de_usuario(sesion):
                await sesion.interrupt()
                respuesta = sesion.generate_reply(user_input=entrada, input_modality="text")
        except BaseException:
            # Si la respuesta no llego a crearse no hay `done_callback` que
            # devuelva la voz: hay que devolverla aca o la sesion queda muda.
            self._al_terminar(sesion)
            raise
        respuesta.add_done_callback(lambda _: self._al_terminar(sesion))

    def al_hablar(self, sesion: AgentSession) -> None:
        """Volvio la voz: el audio se enciende aunque haya un escrito en vuelo.

        La respuesta escrita que ya arranco no se rompe: livekit-agents leyo
        `audio_enabled` cuando la creo, asi que esa sigue saliendo solo por
        texto. Lo que cambia es la siguiente.
        """
        self._escritos = 0
        _audio(sesion, encendido=True)

    def _al_terminar(self, sesion: AgentSession) -> None:
        self._escritos = max(0, self._escritos - 1)
        if self._escritos == 0:
            _audio(sesion, encendido=True)


def _audio(sesion: AgentSession, *, encendido: bool) -> None:
    """Enciende o apaga la salida de audio sin repetir el estado que ya tiene.

    `set_audio_enabled(True)` loguea un warning cada vez que no hay pista de
    audio configurada, aunque no cambie nada. Preguntar primero deja el journal
    limpio y ademas hace idempotente a `al_hablar`, que se llama una vez por
    transcripcion parcial.
    """
    salida = getattr(sesion, "output", None)
    if salida is None or salida.audio_enabled == encendido:
        return
    salida.set_audio_enabled(encendido)


def _turno_de_usuario(sesion: AgentSession) -> Any:
    """El mismo candado que usa el callback por defecto de livekit-agents.

    `_claim_user_turn` fija `user_state` en "speaking" mientras dura el turno
    escrito; sin eso `wait_for_idle` cree que no esta pasando nada. Lleva guion
    bajo pero su propio docstring dice, literal, que es para usar en un
    `text_input_cb` propio. Si una version futura lo saca, el mensaje se
    contesta igual en vez de reventar.
    """
    reclamar = getattr(sesion, "_claim_user_turn", None)
    if reclamar is None:
        return contextlib.nullcontext()
    return reclamar()
