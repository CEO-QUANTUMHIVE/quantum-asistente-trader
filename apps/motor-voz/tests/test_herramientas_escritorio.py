"""Errores RPC tipados (Bloque 1, item 6): sin tocar la red, con un
participante falso que simula los fallos reales de perform_rpc.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from livekit.rtc import RpcError

from motor_de_voz.herramientas_escritorio import (
    INSTRUCCIONES_TRADER,
    IndicadorEstrategiaModel,
    ParEntradaModel,
    ParParametroModel,
    _ejecutar,
    para,
)


class _ParticipanteFalso:
    def __init__(self, error: RpcError | None = None, respuesta: str = "ok") -> None:
        self._error = error
        self._respuesta = respuesta
        self.llamadas: list[dict] = []

    async def perform_rpc(self, *, destination_identity, method, payload, response_timeout):
        self.llamadas.append(json.loads(payload))
        if self._error is not None:
            raise self._error
        return self._respuesta


async def test_timeout_de_respuesta_da_rpc_timeout() -> None:
    participante = _ParticipanteFalso(
        RpcError(RpcError.ErrorCode.RESPONSE_TIMEOUT, "Response timeout")
    )
    resultado = json.loads(await _ejecutar(participante, "destino", "trader_estado_grafico", {}))
    assert resultado == {
        "ok": False,
        "tipo": "RPC_TIMEOUT",
        "tool": "trader_estado_grafico",
        "trace_id": resultado["trace_id"],
        "mensaje": "Response timeout",
    }
    assert resultado["trace_id"].startswith("TRADER-")


async def test_timeout_de_conexion_tambien_da_rpc_timeout() -> None:
    participante = _ParticipanteFalso(
        RpcError(RpcError.ErrorCode.CONNECTION_TIMEOUT, "Connection timeout")
    )
    resultado = json.loads(await _ejecutar(participante, "destino", "trader_estado_grafico", {}))
    assert resultado["tipo"] == "RPC_TIMEOUT"


@pytest.mark.parametrize(
    "codigo",
    [
        RpcError.ErrorCode.RECIPIENT_DISCONNECTED,
        RpcError.ErrorCode.RECIPIENT_NOT_FOUND,
        RpcError.ErrorCode.UNSUPPORTED_METHOD,
        RpcError.ErrorCode.APPLICATION_ERROR,
    ],
)
async def test_otros_fallos_de_rpc_dan_rpc_error(codigo) -> None:
    participante = _ParticipanteFalso(RpcError(codigo, "motivo"))
    resultado = json.loads(await _ejecutar(participante, "destino", "trader_cambiar_simbolo", {}))
    assert resultado["tipo"] == "RPC_ERROR"
    assert resultado["ok"] is False
    assert resultado["tool"] == "trader_cambiar_simbolo"


async def test_cada_llamada_lleva_un_trace_id_distinto_en_el_payload() -> None:
    participante = _ParticipanteFalso()
    await _ejecutar(participante, "destino", "trader_estado_grafico", {})
    await _ejecutar(participante, "destino", "trader_estado_grafico", {})
    ids = [llamada["trace_id"] for llamada in participante.llamadas]
    assert len(ids) == 2
    assert ids[0] != ids[1]
    assert all(i.startswith("TRADER-") for i in ids)


async def test_llamada_exitosa_devuelve_la_respuesta_tal_cual() -> None:
    participante = _ParticipanteFalso(respuesta='{"symbol": "NASDAQ:AAPL"}')
    resultado = await _ejecutar(participante, "destino", "trader_estado_grafico", {})
    assert resultado == '{"symbol": "NASDAQ:AAPL"}'


def test_prompts_exigen_verificacion_para_narrar_mutaciones() -> None:
    prompt_archivo = (
        Path(__file__).resolve().parents[1] / "quantum-trader-prompt.md"
    ).read_text(encoding="utf-8")

    for prompt in (INSTRUCCIONES_TRADER, prompt_archivo):
        normalizado = " ".join(prompt.split())
        assert 'status="verified"' in normalizado
        assert "success=true" in normalizado
        assert "verificado=true" in normalizado
        assert "Un success sin verificacion no alcanza" in normalizado


# Groq no admite mapas libres (additionalProperties:false es obligatorio en
# todo objeto), asi que esas dos herramientas reciben LISTA DE PARES y el
# cuerpo rearma el objeto antes de mandarlo a Electron. Si el rearme se pierde,
# Electron recibe un array y tira "Falta al menos un parametro a ajustar" --
# el esquema pasaria la validacion igual, asi que sin este test nadie lo nota.
async def test_inputs_del_indicador_llegan_a_electron_como_objeto() -> None:
    participante = _ParticipanteFalso(respuesta="ok")
    herramientas = {t.info.name: t for t in para(participante, "destino", trader=True)}

    # Los argumentos llegan como los modelos que livekit valida en el flujo
    # del LLM (validated_arguments), no como dicts crudos.
    await herramientas["trader_configurar_indicador"](
        "in_1", [ParEntradaModel(clave="in_1", valor=14)]
    )

    payload = participante.llamadas[-1]["args"]
    assert payload["entityId"] == "in_1"
    assert payload["inputs"] == {"in_1": 14.0}
    assert not isinstance(payload["inputs"], list)


async def test_inputs_tambien_se_sobrelleva_si_llegan_como_dict() -> None:
    """Si alguna via trae dicts crudos en vez de modelos, la herramienta no
    puede caerse en medio de una conversacion: los acomoda igual."""
    participante = _ParticipanteFalso(respuesta="ok")
    herramientas = {t.info.name: t for t in para(participante, "destino", trader=True)}

    await herramientas["trader_configurar_indicador"]("in_1", [{"clave": "in_1", "valor": 14}])

    assert participante.llamadas[-1]["args"]["inputs"] == {"in_1": 14}


async def test_parametros_de_indicador_llegan_a_electron_como_objeto() -> None:
    participante = _ParticipanteFalso(respuesta="ok")
    herramientas = {t.info.name: t for t in para(participante, "destino", trader=True)}

    await herramientas["trader_guardar_estrategia"](
        "mi estrategia",
        [
            IndicadorEstrategiaModel(
                nombre="RSI", parametros=[ParParametroModel(clave="periodo", valor=14)]
            )
        ],
    )

    payload = participante.llamadas[-1]["args"]
    assert payload["indicadores"] == [{"nombre": "RSI", "parametros": {"periodo": 14.0}}]
    assert payload["entrada"] == {"descripcion": "", "condiciones": []}
    assert payload["salida"] == {"stop": None, "objetivo": None}

async def test_metodo_no_soportado_nombra_al_destino() -> None:
    """El log real era 'Method not supported at destination' sin decir quien."""
    participante = _ParticipanteFalso(
        RpcError(RpcError.ErrorCode.UNSUPPORTED_METHOD, "Method not supported at destination")
    )
    resultado = json.loads(
        await _ejecutar(participante, "prueba-claude", "trader_estado_mt5", {})
    )
    assert resultado["tipo"] == "RPC_ERROR"
    assert "prueba-claude" in resultado["mensaje"]
    assert "quantum.desktop.tool" in resultado["mensaje"]
