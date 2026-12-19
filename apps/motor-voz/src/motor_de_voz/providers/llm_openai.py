"""Generacion de respuestas con un modelo de OpenAI (API de OpenAI, pago por uso).

Otra opcion del motor "pipeline", al lado de Groq y Bedrock: mismo STT (Groq)
y mismo TTS (Fish), pero el LLM que conversa y usa las herramientas es uno de
OpenAI. Se elige con LLM_PROVEEDOR=openai, OPENAI_API_KEY y OPENAI_LLM_MODEL
en el .env. El modelo no tiene valor por defecto a proposito: lo elige quien
paga la API. Es el plugin de OpenAI que ya trae livekit-agents[openai].
"""

from __future__ import annotations

from typing import Any

from livekit.plugins import openai

from motor_de_voz.config import Config


def opciones(config: Config) -> dict[str, Any]:
    return {"model": config.openai_llm_model, "api_key": config.openai_api_key}


def crear(config: Config) -> openai.LLM:
    return openai.LLM(**opciones(config))
