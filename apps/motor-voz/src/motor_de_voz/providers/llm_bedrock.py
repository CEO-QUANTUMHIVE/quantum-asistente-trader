"""Generacion de respuestas con Claude via AWS Bedrock.

Alternativa a Groq dentro del motor "pipeline": mismo STT (Groq) y mismo TTS
(Fish), pero el LLM es Claude en vez de gpt-oss. Se elige con
LLM_PROVEEDOR=bedrock en el .env -- nunca reemplaza a Groq/Gemini/OpenAI en
el codigo, se agrega como opcion (ver motores.py).

`model` recibe el id de un inference profile de Bedrock (Claude corre en
varias regiones -us-east-1/us-east-2/us-west-2- detras de un unico id
"us.anthropic..."), no un modelo suelto. El usuario IAM que autoriza estas
credenciales (quantum-trader-bedrock) esta acotado a bedrock:InvokeModel
sobre los dos ids verificados -- ver apps/motor-voz/README.md.
"""

from __future__ import annotations

from typing import Any

from livekit.plugins import aws

from motor_de_voz.config import Config


def opciones(config: Config) -> dict[str, Any]:
    return {
        "model": config.bedrock_model,
        "api_key": config.aws_access_key_id,
        "api_secret": config.aws_secret_access_key,
        "region": config.aws_region,
    }


def crear(config: Config) -> aws.LLM:
    return aws.LLM(**opciones(config))
