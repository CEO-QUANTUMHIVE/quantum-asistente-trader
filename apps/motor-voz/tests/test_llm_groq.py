"""Lo que se le manda a Groq: un parametro opcional no puede ir como obligatorio."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace

from livekit.agents import llm

from motor_de_voz.bots import herramientas as bh
from motor_de_voz.providers import llm as proveedor


def test_los_opcionales_no_viajan_como_obligatorios(monkeypatch) -> None:
    pedidos = []

    async def crear() -> None:
        modelo = proveedor.crear(SimpleNamespace(llm_model="qwen/qwen3.6-27b", groq_api_key="x"))

        async def create(**kw):
            pedidos.append(kw)
            raise RuntimeError("hasta aca")

        monkeypatch.setattr(modelo._client.chat.completions, "create", create)
        ctx = llm.ChatContext.empty()
        ctx.add_message(role="user", content="hola")
        from livekit.agents import APIConnectOptions

        try:
            async with modelo.chat(
                chat_ctx=ctx, tools=bh.registrar(None, "d"), conn_options=APIConnectOptions(max_retry=0)
            ) as s:
                async for _ in s:
                    pass
        except Exception:
            pass

    asyncio.run(crear())
    funciones = {t["function"]["name"]: t["function"] for t in pedidos[0]["tools"]}
    assert funciones["trader_probar_ea"]["parameters"]["required"] == ["nombre"]
