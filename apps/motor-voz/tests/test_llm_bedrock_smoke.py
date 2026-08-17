"""Smoke test real contra AWS Bedrock.

Confirma dos cosas del Bloque 1 item 3: que providers/llm_bedrock.py arma un
LLM funcional, y que livekit-plugins-aws normaliza el tool-calling de Claude
para que encaje con @llm.function_tool -- el plan pedia confirmarlo en la
practica, no asumirlo.

Llama a Bedrock de verdad y consume creditos: no corre por defecto
(`addopts = -m 'not smoke'`). Correr con:
    pytest -m smoke tests/test_llm_bedrock_smoke.py -v
"""

from __future__ import annotations

import pytest
from livekit.agents import llm

from motor_de_voz.config import cargar
from motor_de_voz.providers import llm_bedrock


@pytest.mark.smoke
async def test_bedrock_responde_texto() -> None:
    config = cargar()
    proveedor = llm_bedrock.crear(config)
    ctx = llm.ChatContext.empty()
    ctx.add_message(role="user", content="Respondé solo con la palabra: funciona")

    texto = ""
    async with proveedor.chat(chat_ctx=ctx) as stream:
        async for chunk in stream:
            if chunk.delta and chunk.delta.content:
                texto += chunk.delta.content

    assert "funciona" in texto.lower()


@pytest.mark.smoke
async def test_bedrock_normaliza_tool_calling() -> None:
    config = cargar()
    proveedor = llm_bedrock.crear(config)

    @llm.function_tool(description="Devuelve la hora del servidor de prueba.")
    async def hora_del_servidor() -> str:
        return "14:00"

    ctx = llm.ChatContext.empty()
    ctx.add_message(role="user", content="Necesito la hora del servidor.")

    llamada = None
    async with proveedor.chat(
        chat_ctx=ctx, tools=[hora_del_servidor], tool_choice="required"
    ) as stream:
        async for chunk in stream:
            if chunk.delta and chunk.delta.tool_calls:
                llamada = chunk.delta.tool_calls[0]

    assert llamada is not None
    assert llamada.name == "hora_del_servidor"
