"""Los ojos del agente cuando el cerebro de voz no ve: `mirar_grafico`.

El LLM de voz (Groq gpt-oss-20b) es solo texto. Pegarle la foto del grafico a
cada mensaje -- lo que hace `Agente.mirar_si_lo_piden` -- con un modelo que no
acepta imagenes no sirve. Con `VISION_MODEL` configurado, en vez de eso el
modelo de voz tiene una herramienta: cuando la persona pide mirar el grafico,
la llama, la herramienta saca el cuadro actual de la pantalla compartida, se
lo manda a un modelo de vision (Qwen en Groq) junto con la pregunta, y le
devuelve al modelo de voz un texto corto.

De donde sale la captura: del mismo track de video de la pantalla compartida
que ya recibe el agente (`obtener_cuadro` en `agente.py`). No hace falta nada
nuevo en la app de escritorio.

Regla de negocio: la vision describe CONTEXTO (tendencia, estructura, zonas).
Los precios exactos salen de MT5. OJO: hoy `trader_estado_mt5` NO trae
precios (solo cuenta y conexion); por eso la instruccion dice "si ninguna
herramienta de MT5 te devolvio el precio, deci que no lo tenes". Eso se le dice a los dos modelos: a Qwen para que no lea precios,
y al de voz en `INSTRUCCIONES` y en cada respuesta de la herramienta.

La parte que habla con Groq (`describir`) recibe el envio inyectado, asi el
test la ejercita sin red.
"""

from __future__ import annotations

import base64
import json
import logging
import re
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

logger = logging.getLogger("motor-de-voz.vision")

URL_GROQ = "https://api.groq.com/openai/v1/chat/completions"

# Lo que se le pide a Qwen. Corto a proposito: lo que devuelve lo lee el
# modelo de voz y despues se dice en voz alta.
SISTEMA_VISION = """
Sos un analista tecnico que mira una captura de un grafico de trading.
Contesta en espanol rioplatense, en 120 palabras como maximo, solo lo que se
ve: simbolo y temporalidad si se leen, tendencia, estructura (maximos y
minimos, rangos, rupturas), zonas relevantes e indicadores visibles.
NO des precios exactos leidos de la imagen: los precios los da otra fuente.
Si un nivel importa, ubicalo de forma relativa o aproximada y marcalo como
"aprox. segun la imagen". Si no se ve un grafico, decilo y no inventes.
Si la pregunta pide algo que no se ve en la imagen, decilo.
""".strip()

INSTRUCCIONES = """
VISION (esto reemplaza lo que se dijo antes sobre recibir imagenes): en esta
configuracion NO te llegan imagenes adjuntas en los mensajes. Para mirar el
grafico usa la herramienta mirar_grafico, pasandole lo que la persona quiere
saber. Usala cada vez que te pidan mirar, analizar o describir el grafico o
la pantalla, aunque lo hayas mirado antes: cada llamada es una foto nueva.
Lo que devuelve es contexto (tendencia, estructura, zonas), NO precios. Los
precios exactos salen solo de MT5: si en este turno ninguna herramienta de
MT5 te devolvio el precio, deci que no tenes el precio exacto y no lo saques
de la imagen. Si la vision y MT5 no coinciden, manda MT5 y decilo. Si
mirar_grafico devuelve ok=false, deci el motivo y no describas el grafico.
""".strip()

_PENSAMIENTO = re.compile(r"<think>.*?</think>", re.DOTALL | re.IGNORECASE)


@dataclass(frozen=True)
class ConfigVision:
    modelo: str
    api_key: str
    timeout_s: float = 20.0
    url: str = URL_GROQ


class ErrorVision(RuntimeError):
    """La vision fallo. El mensaje lleva el motivo real (status y cuerpo)."""


Enviar = Callable[[str, dict[str, str], dict[str, Any], float], Awaitable[tuple[int, str]]]


def armar_pedido(modelo: str, jpeg: bytes, pregunta: str) -> dict[str, Any]:
    """El cuerpo del chat completion, formato compatible con OpenAI.

    Una sola imagen por pedido (el modelo admite hasta 3).
    """
    datos = base64.b64encode(jpeg).decode("ascii")
    return {
        "model": modelo,
        "temperature": 0.2,
        "max_completion_tokens": 1024,
        "messages": [
            {"role": "system", "content": SISTEMA_VISION},
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": pregunta.strip() or "Describi el grafico."},
                    {
                        "type": "image_url",
                        "image_url": {"url": f"data:image/jpeg;base64,{datos}"},
                    },
                ],
            },
        ],
    }


def limpiar(texto: str) -> str:
    """Saca el razonamiento si el modelo lo devuelve dentro del contenido."""
    return _PENSAMIENTO.sub("", texto).strip()


async def _enviar_aiohttp(
    url: str, cabeceras: dict[str, str], cuerpo: dict[str, Any], timeout_s: float
) -> tuple[int, str]:
    import aiohttp

    tiempo = aiohttp.ClientTimeout(total=timeout_s)
    async with aiohttp.ClientSession(timeout=tiempo) as sesion:
        async with sesion.post(url, headers=cabeceras, json=cuerpo) as respuesta:
            return respuesta.status, await respuesta.text()


async def describir(
    cfg: ConfigVision,
    jpeg: bytes,
    pregunta: str,
    enviar: Enviar = _enviar_aiohttp,
) -> str:
    """Le manda la captura a Qwen y devuelve su texto. Tira ErrorVision."""
    cabeceras = {
        "Authorization": f"Bearer {cfg.api_key}",
        "Content-Type": "application/json",
    }
    try:
        status, crudo = await enviar(
            cfg.url, cabeceras, armar_pedido(cfg.modelo, jpeg, pregunta), cfg.timeout_s
        )
    except TimeoutError as error:
        raise ErrorVision(f"Groq no contesto en {cfg.timeout_s:.0f} s.") from error
    except Exception as error:  # red, DNS, TLS: el motivo real viaja en el mensaje
        raise ErrorVision(f"No se pudo llamar a Groq: {type(error).__name__}: {error}") from error
    if status != 200:
        raise ErrorVision(f"Groq respondio {status}: {crudo[:300]}")
    try:
        texto = json.loads(crudo)["choices"][0]["message"]["content"] or ""
    except (ValueError, KeyError, IndexError, TypeError) as error:
        raise ErrorVision(f"Respuesta de Groq inesperada: {crudo[:300]}") from error
    texto = limpiar(texto)
    if not texto:
        raise ErrorVision("Groq devolvio una respuesta vacia.")
    return texto


def herramienta(
    cfg: ConfigVision,
    obtener_cuadro: Callable[[], Awaitable[Any]],
    enviar: Enviar = _enviar_aiohttp,
) -> Any:
    """La function_tool `mirar_grafico` para el modelo de voz."""
    from livekit.agents import llm
    from livekit.agents.utils import images

    @llm.function_tool(
        description=(
            "Mira el grafico que la persona esta compartiendo en pantalla y "
            "devuelve contexto: tendencia, estructura y zonas. Usala cada vez "
            "que pidan mirar, analizar o describir el grafico. No da precios "
            "exactos: para eso esta trader_estado_mt5."
        )
    )
    async def mirar_grafico(pregunta: str) -> str:
        """pregunta: lo que la persona quiere saber del grafico."""
        cuadro = await obtener_cuadro()
        if cuadro is None:
            return json.dumps(
                {
                    "ok": False,
                    "tipo": "SIN_PANTALLA",
                    "mensaje": "No hay ventana compartida: pedile que elija la "
                    "ventana del grafico y pulse Compartir. No describas el grafico.",
                },
                ensure_ascii=False,
            )
        jpeg = images.encode(
            cuadro,
            images.EncodeOptions(
                format="JPEG",
                quality=80,
                resize_options=images.ResizeOptions(
                    width=1280, height=720, strategy="scale_aspect_fit"
                ),
            ),
        )
        inicio = time.perf_counter()
        try:
            texto = await describir(cfg, jpeg, pregunta, enviar)
        except ErrorVision as error:
            ms = round((time.perf_counter() - inicio) * 1000)
            logger.warning("vision fallo | modelo=%s ms=%d motivo=%s", cfg.modelo, ms, error)
            return json.dumps(
                {"ok": False, "tipo": "VISION_ERROR", "mensaje": str(error)},
                ensure_ascii=False,
            )
        ms = round((time.perf_counter() - inicio) * 1000)
        logger.info("vision ok | modelo=%s ms=%d jpeg_bytes=%d", cfg.modelo, ms, len(jpeg))
        return json.dumps(
            {
                "ok": True,
                "fuente": "vision",
                "modelo": cfg.modelo,
                "ms": ms,
                "descripcion": texto,
                "nota": "Contexto visual, no precios. Los precios exactos salen "
                "solo de MT5; si no tenes el precio de MT5, decilo. Si no "
                "coinciden, manda MT5.",
            },
            ensure_ascii=False,
        )

    return mirar_grafico
