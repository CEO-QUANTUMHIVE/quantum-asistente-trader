"""Los motores de conversacion disponibles. Cada uno es un plan comercial.

    basico    pipeline    Groq STT + Groq LLM + Fish TTS     ~USD 0,013/min
    medio     gemini      Gemini Live, voz a voz             ~USD 0,012/min
    premium   openai      OpenAI Realtime completo, voz a voz

Precios verificados el 2026-08-09 contra las paginas oficiales de Google y
OpenAI. Contra lo que parecia, la voz a voz NO es cara: Gemini 3.1 Flash
Live cuesta lo mismo o menos que el pipeline, porque el pipeline paga TTS
de Fish por caracter y ahi se le va el 86% del costo.

El pipeline arma la respuesta en texto y despues la lee: la emocion se pierde
en esa frontera. Los de voz a voz generan el habla directamente, por eso
suenan naturales. Y ahora sabemos que eso no se paga mas caro.

Los dos de voz a voz se pueden facturar contra creditos en vez de tarjeta:
Gemini por Vertex AI (creditos de Google Cloud) y OpenAI por Azure OpenAI
(creditos de Azure).

Este modulo arma los componentes de la sesion y nada mas. Cual de los tres
motores corre lo decide `MOTOR` en la configuracion, no este archivo.
"""

from __future__ import annotations

from dataclasses import replace
from typing import Any, NamedTuple

# Los tres van arriba, a nivel de modulo, aunque _gemini/_openai los usen
# recien mas abajo. livekit-agents registra cada plugin la primera vez que
# se importa, y exige que ese registro pase por el hilo principal del
# worker. Si el import quedara adentro de _gemini/_openai, la primera vez
# que se pide ese motor el import ocurre DENTRO del hilo del job, y
# revienta con "Plugins must be registered on the main thread". Verificado
# el 2026-08-10 con el traceback real en produccion.
from google.genai import types as genai_types
from livekit.plugins import google, silero
from livekit.plugins.openai import realtime as openai_realtime
from openai.types.realtime.realtime_audio_input_turn_detection import ServerVad

from motor_de_voz import vision
from motor_de_voz.config import Config
from motor_de_voz.providers import llm as proveedor_llm
from motor_de_voz.providers import llm_bedrock as proveedor_llm_bedrock
from motor_de_voz.providers import llm_openai as proveedor_llm_openai
from motor_de_voz.providers import stt as proveedor_stt
from motor_de_voz.providers import tts as proveedor_tts

MOTORES = ("pipeline", "gemini", "openai")

PLANES = {
    "pipeline": "basico",
    "gemini": "medio",
    "openai": "premium",
}

class Voz(NamedTuple):
    """Una voz del catalogo, como la ve el visitante.

    El genero no es un adorno: el selector agrupa por genero, y esa
    variedad es parte de lo que se le esta vendiendo al cliente.
    """

    nombre: str
    genero: str  # "m" | "f"


# Las voces prearmadas que trae Gemini Live (verificado en
# livekit.plugins.google.realtime.api_proto.Voice, el 2026-08-10). Son
# nombres de estrellas en ingles, asi que el catalogo que ve el visitante
# usa nombres argentinos en su lugar — los mismos que ya eligio
# QUANTUM-ASISTENTE- (apps/desktop/src/orbe/Orbe.tsx, rama
# agent/navegador-integrado, constante NOMBRE_VOZ) para no duplicar el
# criterio en dos lugares. La clave sigue siendo el nombre real: es lo
# unico que entiende la API de Google.
VOCES_GEMINI = {
    "Puck": Voz("Mateo", "m"),
    "Charon": Voz("Joaco", "m"),
    "Fenrir": Voz("Nico", "m"),
    "Orus": Voz("Tomás", "m"),
    "Kore": Voz("Delfi", "f"),
    "Aoede": Voz("Camila", "f"),
    "Leda": Voz("Sofía", "f"),
    "Zephyr": Voz("Mora", "f"),
}
VOZ_GEMINI_POR_DEFECTO = "Puck"

# Las diez voces de OpenAI Realtime, verificadas contra el SDK instalado
# (.venv/Lib/site-packages/openai/types/realtime/realtime_audio_config_output.py,
# el 2026-08-09). A diferencia de Gemini, aca la clave ya es el nombre que
# entiende la API (todo minuscula, sin nombres de estrellas de por medio),
# pero el criterio para el catalogo que ve el visitante es el mismo: nombres
# argentinos, distintos a los de VOCES_GEMINI para no confundir los dos
# selectores.
VOCES_OPENAI = {
    "alloy": Voz("Bruno", "m"),
    "ash": Voz("Facu", "m"),
    "ballad": Voz("Santi", "m"),
    "coral": Voz("Juli", "f"),
    "echo": Voz("Lauti", "m"),
    "sage": Voz("Flor", "f"),
    "shimmer": Voz("Vale", "f"),
    "verse": Voz("Thiago", "m"),
    "marin": Voz("Pili", "f"),
    "cedar": Voz("Caro", "f"),
}
VOZ_OPENAI_POR_DEFECTO = "marin"  # el default del plugin instalado


def catalogo_de_voces(motor: str) -> tuple[dict[str, Voz], str]:
    """Catalogo de voces y voz por defecto del motor pedido.

    El pipeline no entra aca: su voz es la clonada de Fish, que sale de
    `FISH_VOICE_ID` y no de una lista.
    """
    if motor == "gemini":
        return VOCES_GEMINI, VOZ_GEMINI_POR_DEFECTO
    if motor == "openai":
        return VOCES_OPENAI, VOZ_OPENAI_POR_DEFECTO
    return {}, ""


class MotorNoDisponible(RuntimeError):
    """El motor pedido existe pero le faltan credenciales para funcionar."""


def componentes(config: Config, voice_id_override: str = "") -> dict[str, Any]:
    """Devuelve los kwargs de AgentSession del motor configurado.

    `voice_id_override` sirve para elegir la voz en tiempo de ejecucion en
    vez de por configuracion. Solo el pipeline la usa: Gemini y OpenAI
    hablan con una voz de catalogo fija (`gemini_voice`/`openai_voice`),
    no con una clonada.
    """
    if config.motor not in MOTORES:
        raise MotorNoDisponible(
            f"Motor '{config.motor}' desconocido. Validos: {', '.join(MOTORES)}."
        )
    return _CONSTRUCTORES[config.motor](config, voice_id_override)


# Que LLM arma el pipeline. groq es el default: no cambia nada para quien no
# toca LLM_PROVEEDOR. bedrock es la opcion agregada por el Bloque 1 item 3 --
# no reemplaza a groq en el codigo, conviven.
# El campo de Config que guarda el modelo de cada proveedor.
_CAMPO_MODELO = {"groq": "llm_model", "bedrock": "bedrock_model", "openai": "openai_llm_model"}

_LLM_PIPELINE = {
    "groq": proveedor_llm.crear,
    "bedrock": proveedor_llm_bedrock.crear,
    "openai": proveedor_llm_openai.crear,
}


def modelo_de_vision(config: Config) -> tuple[str, str] | None:
    """(proveedor, modelo) del modo ensenanza, o None si es el mismo LLM de texto.

    Solo para el motor pipeline: gemini y openai son voz a voz y no tienen un
    LLM aparte que cambiar.
    """
    if config.motor != "pipeline":
        return None
    proveedor = config.vision_proveedor or config.llm_proveedor
    texto = getattr(config, _CAMPO_MODELO.get(config.llm_proveedor, "llm_model"))
    modelo = config.vision_modelo or (texto if proveedor == config.llm_proveedor else "")
    # Sin VISION_LLM_MODEL y con un modelo de texto que no ve imagenes (gpt-oss,
    # qwen3.6), en Groq va el de vision por defecto. Antes iba el de texto, que
    # recibia la captura sin poder mirarla y describia igual (21/12/2026).
    if not config.vision_modelo and proveedor == "groq" and not vision.acepta_imagenes("groq", modelo):
        modelo = vision.VISION_GROQ_POR_DEFECTO
    if not modelo:
        raise MotorNoDisponible(
            f"VISION_LLM_PROVEEDOR '{proveedor}' necesita VISION_LLM_MODEL: no se usa el modelo de texto de otro proveedor."
        )
    if (proveedor, modelo) == (config.llm_proveedor, texto):
        return None
    if proveedor not in _LLM_PIPELINE:
        raise MotorNoDisponible(
            f"VISION_LLM_PROVEEDOR '{proveedor}' desconocido. Validos: {', '.join(_LLM_PIPELINE)}."
        )
    return proveedor, modelo


def vision_disponible(config: Config) -> bool:
    """Si el modelo que recibe la captura en modo ensenanza puede verla."""
    if config.motor != "pipeline":
        return True  # gemini y openai voz a voz: el video lo maneja el modelo de voz
    elegido = modelo_de_vision(config)
    if elegido is None:
        proveedor = config.llm_proveedor
        elegido = (proveedor, getattr(config, _CAMPO_MODELO.get(proveedor, "llm_model")))
    return vision.acepta_imagenes(*elegido)


def llm_de_vision(config: Config) -> Any | None:
    """El LLM del modo ensenanza, o None si es el mismo que el de texto."""
    elegido = modelo_de_vision(config)
    if elegido is None:
        return None
    proveedor, modelo = elegido
    campo = _CAMPO_MODELO.get(proveedor, "llm_model")
    return _LLM_PIPELINE[proveedor](replace(config, llm_proveedor=proveedor, **{campo: modelo}))


def _pipeline(config: Config, voice_id_override: str = "") -> dict[str, Any]:
    try:
        crear_llm = _LLM_PIPELINE[config.llm_proveedor]
    except KeyError:
        raise MotorNoDisponible(
            f"LLM_PROVEEDOR '{config.llm_proveedor}' desconocido. Validos: "
            f"{', '.join(_LLM_PIPELINE)}."
        ) from None
    componentes: dict[str, Any] = {
        "stt": proveedor_stt.crear(config),
        "llm": crear_llm(config),
        # Groq Whisper no hace endpointing: sin VAD no hay deteccion de turno
        # ni interrupcion. Los defaults de silero (0.55 s de silencio, umbral
        # 0.5) cortan con cualquier ruido de fondo: el agente se callaba
        # creyendo que le hablaban. Los tres motores usan los mismos valores
        # de Config para que la sensibilidad se sienta igual en los tres.
        "vad": silero.VAD.load(
            min_silence_duration=config.vad_silencio_ms / 1000,
            prefix_padding_duration=config.vad_relleno_ms / 1000,
            activation_threshold=config.vad_umbral,
        ),
    }
    # Con SIN_VOZ=1 el agente contesta solo por chat de texto (las respuestas
    # aparecen en el historial, sin generar audio). Util mientras no haya
    # creditos de Fish; livekit-agents acepta tts=None y saltea el TTS.
    if not config.sin_voz:
        componentes["tts"] = proveedor_tts.crear(config, voice_id_override)
    return componentes


def opciones_gemini(config: Config) -> dict[str, Any]:
    """Vertex AI factura al proyecto de Google Cloud, o sea a los creditos.

    Con `GOOGLE_API_KEY` va por la API de pago por uso, contra tarjeta.
    """
    base: dict[str, Any] = {
        "model": config.gemini_model,
        "voice": config.gemini_voice,
        "temperature": config.gemini_temperature,
        # Sensibilidad baja para que no se auto-interrumpa al escucharse por
        # los parlantes del visitante, ni con ruido de fondo. Mismo criterio
        # que QUANTUM-ASISTENTE-, que ya habia pasado por este problema.
        "realtime_input_config": genai_types.RealtimeInputConfig(
            automatic_activity_detection=genai_types.AutomaticActivityDetection(
                start_of_speech_sensitivity=genai_types.StartSensitivity.START_SENSITIVITY_LOW,
                end_of_speech_sensitivity=genai_types.EndSensitivity.END_SENSITIVITY_LOW,
                prefix_padding_ms=config.vad_relleno_ms,
                silence_duration_ms=config.vad_silencio_ms,
            )
        ),
    }
    if config.gcp_project.strip():
        return base | {
            "vertexai": True,
            "project": config.gcp_project.strip(),
            "location": config.gcp_location.strip() or "us-central1",
        }
    if config.google_api_key.strip():
        return base | {"api_key": config.google_api_key.strip()}
    raise MotorNoDisponible(
        "El motor Gemini necesita GCP_PROJECT (para consumir creditos de Google "
        "Cloud via Vertex AI) o GOOGLE_API_KEY (pago por uso). Falta ambos."
    )


def _gemini(config: Config, voice_id_override: str = "") -> dict[str, Any]:
    # Acepta el override y no lo usa: Gemini habla con una voz de su catalogo,
    # no con una clonada. El parametro esta para que el despacho por
    # diccionario siga siendo uniforme entre los tres motores.
    return {"llm": google.beta.realtime.RealtimeModel(**opciones_gemini(config))}


def opciones_openai(config: Config) -> dict[str, Any]:
    """Azure OpenAI factura contra los creditos de Azure.

    Con `OPENAI_API_KEY` va directo a OpenAI, contra tarjeta.
    """
    base: dict[str, Any] = {
        "voice": config.openai_voice,
        # Mismo motivo que en Gemini: el umbral por defecto corta con
        # cualquier ruido. Aca la sensibilidad es un numero (mas alto =
        # menos sensible) en vez de un enum.
        "turn_detection": ServerVad(
            type="server_vad",
            threshold=config.vad_umbral,
            prefix_padding_ms=config.vad_relleno_ms,
            silence_duration_ms=config.vad_silencio_ms,
        ),
    }
    if config.azure_endpoint.strip():
        return base | {
            "_azure": True,
            "azure_endpoint": config.azure_endpoint.strip(),
            "azure_deployment": config.azure_deployment.strip(),
            "api_key": config.azure_api_key.strip(),
        }
    if config.openai_api_key.strip():
        return base | {"model": config.openai_model, "api_key": config.openai_api_key.strip()}
    raise MotorNoDisponible(
        "El motor OpenAI necesita AZURE_OPENAI_ENDPOINT (para consumir creditos "
        "de Azure) o OPENAI_API_KEY (pago por uso). Falta ambos."
    )


def _openai(config: Config, voice_id_override: str = "") -> dict[str, Any]:
    # Mismo criterio que _gemini: la voz sale del catalogo de OpenAI.
    opts = opciones_openai(config)
    if opts.pop("_azure", False):
        return {"llm": openai_realtime.RealtimeModel.with_azure(**opts)}
    return {"llm": openai_realtime.RealtimeModel(**opts)}


_CONSTRUCTORES = {
    "pipeline": _pipeline,
    "gemini": _gemini,
    "openai": _openai,
}
