"""Sintesis de voz con Fish Audio.

Este modulo es el unico punto que conoce a Fish. Cuando se agregue el pool
de proveedores del spec, el router vive aca y el resto del motor no se entera.
"""

from __future__ import annotations

from typing import Any

from livekit.plugins import fishaudio

from motor_de_voz.config import Config


def opciones(config: Config, voice_id_override: str = "") -> dict[str, Any]:
    """El default de latency_mode es 'balanced'; para Live queremos 'low'.

    `speed` y `temperature` salen de configuracion porque son de oido, no de
    calculo: se ajustan escuchando. A 1.0 el modelo habla pausado entre
    palabras y suena robotico.

    `voice_id_override` existe para el producto que elige la voz en tiempo de
    ejecucion en vez de por configuracion — por ejemplo uno que atienda a
    varios negocios, cada uno con su voz clonada. Si no lo usas, la voz sale
    de `FISH_VOICE_ID` y listo.
    """
    opts: dict[str, Any] = {
        "model": config.fish_model,
        "latency_mode": config.fish_latency_mode,
        "speed": config.fish_speed,
        "temperature": config.fish_temperature,
        "api_key": config.fish_api_key,
    }
    voice_id = voice_id_override.strip() or config.fish_voice_id.strip()
    if voice_id:
        opts["voice_id"] = voice_id
    return opts


def crear(config: Config, voice_id_override: str = "") -> fishaudio.TTS:
    return fishaudio.TTS(**opciones(config, voice_id_override))
