"""Si Groq rechaza una llamada, se corrige una vez o se dice que no se hizo."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace

import pytest
from livekit.agents import llm

from motor_de_voz import llamada_rechazada as lr

RECHAZO = "Connection error. (caused by APIError: tool call validation failed: `/tipo`: value must be one of)"


def _correr(intentos):
    """`intentos`: por cada pedido, lo que emite y el error con que termina (o None)."""
    pedidos = []

    async def generar(ctx):
        pedidos.append(ctx)
        chunks, error = intentos[len(pedidos) - 1]
        for c in chunks:
            yield c
        if error:
            raise RuntimeError(error)

    ctx = llm.ChatContext.empty()
    ctx.add_message(role="user", content="prepará la orden")

    async def todo():
        return [c async for c in lr.corregir(generar, ctx)]

    return asyncio.run(todo()), pedidos, ctx


def test_corrige_con_el_motivo_y_sin_tocar_el_historial():
    salida, pedidos, ctx = _correr([(["va"], RECHAZO), (["llamada buena"], None)])
    assert salida == ["va", "llamada buena"]
    assert "/tipo" in pedidos[1].messages()[-1].text_content
    assert len(ctx.messages()) == 1


def test_si_vuelve_a_fallar_lo_dice():
    salida, pedidos, _ = _correr([([], RECHAZO), ([], RECHAZO)])
    assert salida == [lr.NO_SE_HIZO] and len(pedidos) == 2


def test_con_una_llamada_ya_emitida_no_repite():
    llamada = SimpleNamespace(delta=SimpleNamespace(tool_calls=["x"]))
    salida, pedidos, _ = _correr([([llamada], RECHAZO)])
    assert salida == [llamada, lr.NO_SE_HIZO] and len(pedidos) == 1


def test_la_llamada_ilegible_tambien_se_corrige():
    salida, _, _ = _correr([([], "APIError: Failed to call a function. Please adjust your prompt."), (["bien"], None)])
    assert salida == ["bien"]


def test_otro_error_sigue_su_camino():
    with pytest.raises(RuntimeError, match="sin red"):
        _correr([([], "sin red")])
