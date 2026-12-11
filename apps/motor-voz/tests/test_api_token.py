"""El token nombra al agente que atiende la sala.

Con un agente por PC, todos colgados del mismo proyecto de LiveKit, el nombre
de despacho es lo unico que impide que la sala de una PC la levante el agente
de otra.
"""

from __future__ import annotations

import base64
import json

from motor_de_voz.api import crear_app
from motor_de_voz.config import cargar

ENTORNO = {
    "LIVEKIT_URL": "wss://falso.livekit.cloud",
    "LIVEKIT_API_KEY": "clave-livekit",
    "LIVEKIT_API_SECRET": "secreto-livekit-de-al-menos-32-caracteres",
    "GROQ_API_KEY": "groq",
    "FISH_API_KEY": "fish",
    "PRODUCTOS": json.dumps({"quantum-trader": "clave-del-producto"}),
}


def _agente_despachado(token: str) -> str:
    cuerpo = token.split(".")[1]
    claims = json.loads(base64.urlsafe_b64decode(cuerpo + "=" * (-len(cuerpo) % 4)))
    return claims["roomConfig"]["agents"][0]["agentName"]


async def _pedir_token(aiohttp_client, entorno: dict[str, str]) -> dict:
    cliente = await aiohttp_client(crear_app(cargar(entorno)))
    respuesta = await cliente.post(
        "/api/token",
        headers={"X-Clave-Producto": "clave-del-producto"},
        json={"usuario": "sergio"},
    )
    assert respuesta.status == 200
    return await respuesta.json()


async def test_sin_nombre_propio_despacha_al_agente_del_producto(aiohttp_client):
    datos = await _pedir_token(aiohttp_client, ENTORNO)
    assert _agente_despachado(datos["token"]) == "quantum-trader"


async def test_con_nombre_propio_despacha_al_agente_de_esta_pc(aiohttp_client):
    datos = await _pedir_token(aiohttp_client, {**ENTORNO, "LIVEKIT_AGENT_NAME": "quantum-trader-ab12cd34"})
    assert _agente_despachado(datos["token"]) == "quantum-trader-ab12cd34"
    assert datos["agente"] == "quantum-trader"
