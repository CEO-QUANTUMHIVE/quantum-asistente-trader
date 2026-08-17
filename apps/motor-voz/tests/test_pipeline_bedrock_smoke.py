"""Smoke test scripteado del pipeline completo con Bedrock (Bloque 1, item 4).

No hay audio real: Groq STT no entra en este script (ya esta probado en
produccion sirviendo MOTOR=openai). Lo que si corre de punta a punta, contra
APIs reales:

    texto -> Bedrock (tool calling, 2 vueltas: pedido + respuesta final)
          -> Fish Audio TTS

usando los MISMOS nombres, descripciones y esquemas de argumentos que las
herramientas trader_* reales de herramientas_escritorio.py, para ejercitar
el schema exacto que Bedrock ve en produccion. La EJECUCION de esas dos
herramientas esta simulada (no hace perform_rpc): la real necesita la app de
escritorio conectada a una sala de LiveKit, fuera del alcance de un test
scripteado sin sesion en vivo.

Llama a Bedrock y a Fish Audio de verdad y consume creditos. No corre por
defecto (`addopts = -m 'not smoke'`). Correr con:
    pytest -m smoke tests/test_pipeline_bedrock_smoke.py -v
"""

from __future__ import annotations

import json

import pytest
from livekit.agents import llm
from livekit.agents.utils import http_context

from motor_de_voz.config import cargar
from motor_de_voz.providers import llm_bedrock
from motor_de_voz.providers import tts as proveedor_tts


@pytest.mark.smoke
async def test_pipeline_bedrock_tools_y_tts() -> None:
    config = cargar()
    modelo = llm_bedrock.crear(config)

    # Mismo nombre/descripcion/esquema que las herramientas reales en
    # herramientas_escritorio.py -- solo cambia que responden fijo en vez de
    # hacer perform_rpc al escritorio.
    @llm.function_tool(
        description=(
            "Obtiene por MCP el simbolo, temporalidad, velas, indicadores con su "
            "valor actual, dibujos y precio actual del grafico conectado."
        )
    )
    async def trader_estado_grafico() -> str:
        return json.dumps({"simbolo": "NAS100", "temporalidad": "15", "precio": 19850.5})

    @llm.function_tool(description="Cambia el simbolo visible del grafico conectado.")
    async def trader_cambiar_simbolo(simbolo: str) -> str:
        return json.dumps({"ok": True, "simbolo": simbolo})

    herramientas = {
        "trader_estado_grafico": trader_estado_grafico,
        "trader_cambiar_simbolo": trader_cambiar_simbolo,
    }

    ctx = llm.ChatContext.empty()
    ctx.add_message(
        role="user",
        content=(
            "Decime que simbolo y precio tiene el grafico ahora, y despues "
            "cambialo a EURUSD."
        ),
    )

    # --- vuelta 1: Bedrock pide las herramientas ---
    llamadas: list[llm.FunctionToolCall] = []
    async with modelo.chat(
        chat_ctx=ctx, tools=list(herramientas.values()), tool_choice="required"
    ) as stream:
        async for chunk in stream:
            if chunk.delta and chunk.delta.tool_calls:
                llamadas.extend(chunk.delta.tool_calls)

    assert llamadas, "Bedrock no pidio ninguna herramienta"
    assert {llamada.name for llamada in llamadas} <= set(herramientas)

    # --- ejecuta lo pedido (simulado) y arma la vuelta 2 con el resultado real ---
    for llamada in llamadas:
        ctx.insert(
            llm.FunctionCall(
                call_id=llamada.call_id, name=llamada.name, arguments=llamada.arguments
            )
        )
        args = json.loads(llamada.arguments or "{}")
        resultado = await herramientas[llamada.name](**args)
        ctx.insert(
            llm.FunctionCallOutput(
                call_id=llamada.call_id,
                name=llamada.name,
                output=resultado,
                is_error=False,
            )
        )

    # --- vuelta 2: respuesta final en lenguaje natural, sin mas tools ---
    texto_final = ""
    async with modelo.chat(chat_ctx=ctx) as stream:
        async for chunk in stream:
            if chunk.delta and chunk.delta.content:
                texto_final += chunk.delta.content

    assert texto_final.strip(), "Bedrock no genero una respuesta final tras el resultado de la tool"
    assert "eurusd" in texto_final.lower() or "eur/usd" in texto_final.lower()

    # --- Fish Audio TTS sobre la respuesta final ---
    # Fuera del worker de LiveKit no hay sesion HTTP ambiente: el plugin la
    # busca en el job context y sin esto falla con "Attempted to use an http
    # session outside of a job context" (visto en la primera corrida real).
    async with http_context.open():
        voz = proveedor_tts.crear(config)
        total_bytes = 0
        async with voz.synthesize(texto_final) as audio_stream:
            async for evento in audio_stream:
                total_bytes += len(evento.frame.data)

    assert total_bytes > 0, "Fish Audio no devolvio audio"
