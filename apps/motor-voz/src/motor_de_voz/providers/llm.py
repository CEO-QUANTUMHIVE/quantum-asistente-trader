"""Generacion de respuestas con Groq.

El plugin aplica reasoning_effort='low' automaticamente a los modelos
gpt-oss, lo que reduce el consumo de tokens.
"""

from __future__ import annotations

from typing import Any

from livekit.plugins import groq

from motor_de_voz.config import Config


def opciones(config: Config) -> dict[str, Any]:
    """El default del plugin es llama-3.3: hay que pedir gpt-oss explicito."""
    opts: dict[str, Any] = {
        "model": config.llm_model,
        "api_key": config.groq_api_key,
    }
    # El plugin solo apaga el razonamiento de qwen3-32b; los Qwen nuevos
    # (qwen3.6-27b) piensan antes de cada respuesta y suman ~0,4 s por llamada.
    # Groq solo acepta "none" o "default" para estos modelos.
    if config.llm_model.startswith("qwen/"):
        opts["reasoning_effort"] = "none"
    return opts


def crear(config: Config) -> groq.LLM:
    modelo = groq.LLM(**opciones(config))
    # El esquema estricto marca como obligatorios los parametros opcionales. Qwen
    # los omite, Groq rechaza la llamada ("did not match schema: missing
    # properties") y la persona ya escucho "lo estoy haciendo" sin que pase nada.
    # El plugin de Groq no expone la opcion del de OpenAI, del que hereda.
    modelo._strict_tool_schema = False
    return modelo
