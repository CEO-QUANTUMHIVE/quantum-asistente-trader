"""Emite los tokens con los que un producto entra a hablar con su agente.

Sin esto el motor es un auto sin llave: el worker esta listo y nadie puede
subir. Vive aca y no en cada producto para que ninguno tenga que reinventarlo
—ni tener las credenciales de LiveKit adentro de una app de escritorio, donde
cualquiera las saca—.

Dos ideas y nada mas:

1. LA CLAVE ES LA IDENTIDAD. Cada producto tiene la suya. Quien la presenta ES
   ese producto, y solo puede pedir SU agente. No hay forma de pedir el de
   otro, porque el nombre del agente no se manda: se deduce de la clave.

2. EL TOKEN DICE A QUE AGENTE LLAMA. LiveKit lo llama despacho explicito: un
   worker que arranca con `LIVEKIT_AGENT_NAME` no toma cualquier sala, toma
   solo las que lo nombran. El worker del asistente de escritorio jamas va a
   levantar la sala de un cliente, y al reves tampoco. No es una convencion
   nuestra que alguien pueda saltearse: lo hace cumplir LiveKit.

Asi conviven en un mismo motor cosas que no tienen nada que ver entre si.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import secrets
import time
from collections import defaultdict, deque
from datetime import timedelta

from aiohttp import WSMsgType, web
from livekit import api
from livekit.protocol.agent_dispatch import RoomAgentDispatch
from livekit.protocol.room import RoomConfiguration

from motor_de_voz.config import Config, cargar
from motor_de_voz.replicacion import AlmacenGruposEnArchivo, Envio, Hub

logger = logging.getLogger("motor-de-voz.api")

# La demo es publica y el token que se entrega ya viene acotado a una sala y a
# un agente. Si tu producto se sirve desde un dominio propio, poné ese dominio.
ORIGENES_PERMITIDOS = "*"


class Limitador:
    """Limite simple para una unica instancia de la API publica beta."""

    def __init__(self, por_ip_hora: int, por_dia: int) -> None:
        self.por_ip_hora = por_ip_hora
        self.por_dia = por_dia
        self.por_ip: dict[str, deque[float]] = defaultdict(deque)
        self.dia = int(time.time() // 86400)
        self.total_dia = 0

    def permitir(self, ip: str) -> bool:
        ahora = time.time()
        dia = int(ahora // 86400)
        if dia != self.dia:
            self.dia = dia
            self.total_dia = 0
            self.por_ip.clear()

        recientes = self.por_ip[ip]
        limite_hora = ahora - 3600
        while recientes and recientes[0] < limite_hora:
            recientes.popleft()
        if len(recientes) >= self.por_ip_hora or self.total_dia >= self.por_dia:
            return False
        recientes.append(ahora)
        self.total_dia += 1
        return True


def _ip_cliente(peticion: web.Request) -> str:
    reenviado = peticion.headers.get("X-Forwarded-For", "")
    if reenviado:
        return reenviado.split(",")[0].strip()[:64]
    return (peticion.remote or "desconocido")[:64]


def _cors(respuesta: web.StreamResponse) -> web.StreamResponse:
    respuesta.headers["Access-Control-Allow-Origin"] = ORIGENES_PERMITIDOS
    respuesta.headers["Access-Control-Allow-Headers"] = "Content-Type, X-Clave-Producto"
    respuesta.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    return respuesta


async def salud(peticion: web.Request) -> web.Response:
    config: Config = peticion.app["config"]
    return _cors(
        web.json_response({"estado": "ok", "productos": len(config.productos)})
    )


async def preflight(peticion: web.Request) -> web.Response:
    return _cors(web.Response(status=204))


async def emitir_token(peticion: web.Request) -> web.Response:
    config: Config = peticion.app["config"]

    if not peticion.app["limitador"].permitir(_ip_cliente(peticion)):
        respuesta = web.json_response(
            {"error": "Limite temporal alcanzado. Proba nuevamente mas tarde."},
            status=429,
        )
        respuesta.headers["Retry-After"] = "3600"
        return _cors(respuesta)

    clave = peticion.headers.get("X-Clave-Producto", "").strip()
    agente = config.productos.get(clave) if clave else None
    if not agente:
        # El mismo mensaje para clave ausente y para clave equivocada: decir
        # cual de las dos es le regala informacion a quien esta probando.
        logger.warning("token rechazado desde %s", peticion.remote or "desconocido")
        return _cors(web.json_response({"error": "Clave de producto invalida."}, status=401))

    try:
        cuerpo = await peticion.json()
    except json.JSONDecodeError:
        cuerpo = {}

    # Con quien habla el agente. Sirve para que el producto reconozca a los
    # suyos en las metricas; el motor no lo usa para nada.
    usuario = str(cuerpo.get("usuario") or "").strip()[:64]
    identidad = usuario or f"visitante-{secrets.token_hex(4)}"

    # El nombre del agente adelante para que se lea de que producto es una sala
    # con solo mirarla en el panel de LiveKit.
    sala = f"{agente}-{secrets.token_hex(6)}"

    token = (
        api.AccessToken(config.livekit_api_key, config.livekit_api_secret)
        .with_identity(identidad)
        .with_name(usuario or "Visitante")
        .with_grants(
            api.VideoGrants(room_join=True, room=sala, can_publish=True, can_subscribe=True)
        )
        .with_ttl(timedelta(seconds=config.max_session_seconds + 60))
        # Aca esta el aislamiento: el token nombra al agente que tiene que
        # atender. Sin esto, cualquier worker ocioso levanta cualquier sala.
        .with_room_config(
            RoomConfiguration(agents=[RoomAgentDispatch(agent_name=config.agente_dispatch or agente)])
        )
        .to_jwt()
    )

    logger.info("token emitido | agente=%s sala=%s", config.agente_dispatch or agente, sala)
    return _cors(
        web.json_response(
            {
                "token": token,
                "url": config.livekit_url,
                "sala": sala,
                "agente": agente,
            }
        )
    )


def _organizacion(peticion: web.Request) -> str | None:
    """La organización es el agente que nombra la clave, igual que para el token."""
    config: Config = peticion.app["config"]
    clave = peticion.headers.get("X-Clave-Producto", "").strip()
    return config.productos.get(clave) if clave else None


def _instancia_de(texto: str) -> str:
    try:
        datos = json.loads(texto)
    except json.JSONDecodeError:
        return ""
    if not isinstance(datos, dict):
        return ""
    return str(datos.get("instanciaId") or "").strip()[:64]


def _sin_quejarse(tarea: "asyncio.Task[None]") -> None:
    # Una instancia que se desconectó mientras le mandábamos no le interesa a
    # nadie, pero sin esto queda impresa como una excepción sin atender.
    if not tarea.cancelled():
        tarea.exception()


def _enviar_por(ws: web.WebSocketResponse) -> Envio:
    def enviar(paquete: bytes) -> None:
        tarea = asyncio.get_running_loop().create_task(ws.send_bytes(paquete))
        tarea.add_done_callback(_sin_quejarse)

    return enviar


async def replicacion(peticion: web.Request) -> web.StreamResponse:
    """El pasillo: cada escritorio sale hacia acá y el motor reenvía.

    Saliendo, no entrando: así ninguna máquina tiene que abrir un puerto ni
    tocar un firewall para que las demás le lleguen. El motor no entiende lo
    que pasa por acá — reenvía bytes dentro de una organización y no guarda
    ninguno.
    """
    organizacion = _organizacion(peticion)
    if not organizacion:
        return web.Response(status=401, text="Clave de producto invalida.")

    ws = web.WebSocketResponse(heartbeat=30)
    await ws.prepare(peticion)
    hub: Hub = peticion.app["hub"]
    instancia = ""

    try:
        async for mensaje in ws:
            if mensaje.type != WSMsgType.TEXT:
                continue
            if not instancia:
                # La primera cosa que manda una instancia es quién es. Sin
                # eso no hay con quién contestarle, así que se ignora.
                instancia = _instancia_de(mensaje.data)
                if not instancia:
                    continue
                hub.conectar(organizacion, instancia, _enviar_por(ws))
            hub.reenviar(organizacion, instancia, mensaje.data.encode("utf-8"))
    finally:
        if instancia:
            hub.desconectar(organizacion, instancia)
    return ws


async def grupos(peticion: web.Request) -> web.Response:
    organizacion = _organizacion(peticion)
    if not organizacion:
        return _cors(web.json_response({"error": "Clave de producto invalida."}, status=401))
    return _cors(web.json_response(peticion.app["hub"].estados(organizacion)))


async def guardar_grupo(peticion: web.Request) -> web.Response:
    organizacion = _organizacion(peticion)
    if not organizacion:
        return _cors(web.json_response({"error": "Clave de producto invalida."}, status=401))
    try:
        cuerpo = await peticion.json()
    except json.JSONDecodeError:
        cuerpo = None
    if not isinstance(cuerpo, dict):
        return _cors(web.json_response({"error": "El grupo debe ser un objeto."}, status=400))
    return _cors(web.json_response(peticion.app["hub"].guardar_grupo(organizacion, cuerpo)))


async def borrar_grupo(peticion: web.Request) -> web.Response:
    organizacion = _organizacion(peticion)
    if not organizacion:
        return _cors(web.json_response({"error": "Clave de producto invalida."}, status=401))
    grupo_id = str(peticion.match_info.get("grupoId") or "")
    if not peticion.app["hub"].borrar_grupo(organizacion, grupo_id):
        return _cors(web.json_response({"error": f"No existe el grupo {grupo_id}."}, status=404))
    return _cors(web.json_response({"ok": True}))


def crear_app(config: Config | None = None) -> web.Application:
    cfg = config or cargar()
    app = web.Application()
    app["config"] = cfg
    app["limitador"] = Limitador(
        cfg.max_sesiones_por_ip_hora,
        cfg.max_sesiones_por_dia,
    )
    # Donde quedan los grupos de instancias. Con esto un reinicio del motor no
    # borra lo que el usuario armó a mano desde el panel.
    app["hub"] = Hub(AlmacenGruposEnArchivo(os.environ.get("QH_REPLICACION_DATOS", ".")))
    app.add_routes(
        [
            web.get("/api/salud", salud),
            web.post("/api/token", emitir_token),
            web.get("/api/replicacion", replicacion),
            web.get("/api/replicacion/grupos", grupos),
            web.post("/api/replicacion/grupos", guardar_grupo),
            web.delete("/api/replicacion/grupos/{grupoId}", borrar_grupo),
            web.options("/api/{resto:.*}", preflight),
        ]
    )
    return app


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    config = cargar()
    if not config.productos:
        # Arrancar sin productos deja una API que rechaza todo y no dice por
        # que. Mejor no arrancar.
        raise SystemExit(
            "No hay productos declarados: la API rechazaria todos los pedidos.\n"
            'Pone PRODUCTOS={"tu-agente": "una-clave-larga"} en el .env.'
        )
    logger.info(
        "API en http://%s:%s | %s producto(s)",
        config.api_host or "localhost",
        config.api_puerto,
        len(config.productos),
    )
    web.run_app(crear_app(config), host=config.api_host or None, port=config.api_puerto, print=None)


if __name__ == "__main__":
    main()
