"""mirar_grafico sin red: el envio a Groq esta inyectado.

El smoke del final SI llama a Groq de verdad (marcado `smoke`, no corre por
defecto). Es el que tiene que correr la sesion local con una captura real:

    VISION_SMOKE_IMAGEN=C:\\ruta\\captura-us30.png  (o .jpg)
    .venv\\Scripts\\python -m pytest -m smoke tests/test_vision.py -s
"""

from __future__ import annotations

import base64
import io
import json
import os
import pathlib
import time

import pytest
from livekit import rtc
from PIL import Image

from motor_de_voz import vision
from motor_de_voz.config import cargar

CFG = vision.ConfigVision(modelo="qwen/qwen3.8-27b", api_key="clave-falsa", timeout_s=5)


class _EnvioFalso:
    def __init__(self, status: int = 200, cuerpo: str | None = None, error: Exception | None = None):
        self.status = status
        self.cuerpo = cuerpo or json.dumps(
            {"choices": [{"message": {"content": "Tendencia bajista en 15m."}}]}
        )
        self.error = error
        self.pedidos: list[dict] = []

    async def __call__(self, url, cabeceras, cuerpo, timeout_s):
        self.pedidos.append({"url": url, "cabeceras": cabeceras, "cuerpo": cuerpo, "t": timeout_s})
        if self.error is not None:
            raise self.error
        return self.status, self.cuerpo


def _imagen_del_pedido(pedido: dict) -> Image.Image:
    contenido = pedido["cuerpo"]["messages"][1]["content"]
    imagenes = [c for c in contenido if c["type"] == "image_url"]
    assert len(imagenes) == 1  # una por pedido; el modelo admite hasta 3
    url = imagenes[0]["image_url"]["url"]
    assert url.startswith("data:image/jpeg;base64,")
    return Image.open(io.BytesIO(base64.b64decode(url.split(",", 1)[1])))


def _cuadro(ancho: int = 1920, alto: int = 1080) -> rtc.VideoFrame:
    return rtc.VideoFrame(ancho, alto, rtc.VideoBufferType.RGBA, bytearray(ancho * alto * 4))


def test_el_pedido_lleva_modelo_pregunta_e_imagen() -> None:
    pedido = vision.armar_pedido("qwen/qwen3.8-27b", b"\xff\xd8jpeg", "que tendencia ves?")
    assert pedido["model"] == "qwen/qwen3.8-27b"
    assert pedido["messages"][0]["role"] == "system"
    assert "NO des precios exactos" in pedido["messages"][0]["content"]
    usuario = pedido["messages"][1]["content"]
    assert usuario[0] == {"type": "text", "text": "que tendencia ves?"}
    assert usuario[1]["image_url"]["url"] == "data:image/jpeg;base64," + base64.b64encode(
        b"\xff\xd8jpeg"
    ).decode()


async def test_describir_devuelve_el_texto_sin_razonamiento() -> None:
    envio = _EnvioFalso(
        cuerpo=json.dumps(
            {"choices": [{"message": {"content": "<think>mmm</think>\nLateral en rango."}}]}
        )
    )
    assert await vision.describir(CFG, b"jpeg", "y?", envio) == "Lateral en rango."
    assert envio.pedidos[0]["url"] == vision.URL_GROQ
    assert envio.pedidos[0]["cabeceras"]["Authorization"] == "Bearer clave-falsa"


async def test_un_status_de_error_lleva_el_motivo_real() -> None:
    envio = _EnvioFalso(status=400, cuerpo='{"error":{"message":"model does not support images"}}')
    with pytest.raises(vision.ErrorVision, match="400.*does not support images"):
        await vision.describir(CFG, b"jpeg", "y?", envio)


async def test_timeout_dice_cuanto_espero() -> None:
    with pytest.raises(vision.ErrorVision, match="5 s"):
        await vision.describir(CFG, b"jpeg", "y?", _EnvioFalso(error=TimeoutError()))


async def test_sin_pantalla_no_llama_a_groq() -> None:
    envio = _EnvioFalso()

    async def nada():
        return None

    herramienta = vision.herramienta(CFG, nada, envio)
    resultado = json.loads(await herramienta(pregunta="mira el grafico"))
    assert resultado["ok"] is False and resultado["tipo"] == "SIN_PANTALLA"
    assert envio.pedidos == []


async def test_con_pantalla_manda_el_cuadro_achicado_y_avisa_que_manda_mt5() -> None:
    envio = _EnvioFalso()

    async def cuadro():
        return _cuadro()

    herramienta = vision.herramienta(CFG, cuadro, envio)
    resultado = json.loads(await herramienta(pregunta="que ves en el US30?"))
    assert resultado["ok"] is True
    assert resultado["descripcion"] == "Tendencia bajista en 15m."
    assert resultado["modelo"] == "qwen/qwen3.8-27b"
    assert isinstance(resultado["ms"], int)
    assert "trader_estado_mt5" in resultado["nota"]
    imagen = _imagen_del_pedido(envio.pedidos[0])
    assert imagen.format == "JPEG"
    assert imagen.size == (1280, 720)
    assert envio.pedidos[0]["cuerpo"]["messages"][1]["content"][0]["text"] == "que ves en el US30?"


async def test_si_groq_falla_la_herramienta_devuelve_error_tipado() -> None:
    async def cuadro():
        return _cuadro(640, 360)

    herramienta = vision.herramienta(CFG, cuadro, _EnvioFalso(status=401, cuerpo="Invalid API Key"))
    resultado = json.loads(await herramienta(pregunta="mira"))
    assert resultado == {"ok": False, "tipo": "VISION_ERROR", "mensaje": "Groq respondio 401: Invalid API Key"}


def _entorno(**extra: str) -> dict[str, str]:
    base = {
        "LIVEKIT_URL": "wss://x",
        "LIVEKIT_API_KEY": "k",
        "LIVEKIT_API_SECRET": "s",
        "GROQ_API_KEY": "g",
        "FISH_API_KEY": "f",
    }
    return {**base, **extra}


def test_vision_apagada_si_no_hay_modelo_en_el_env() -> None:
    assert cargar(_entorno()).vision_model == ""


def test_el_modelo_sale_del_env() -> None:
    cfg = cargar(_entorno(VISION_MODEL=" qwen/qwen3.8-27b ", VISION_TIMEOUT_S="12"))
    assert cfg.vision_model == "qwen/qwen3.8-27b"
    assert cfg.vision_timeout_s == 12.0


@pytest.mark.smoke
async def test_smoke_groq_real_con_captura() -> None:
    """Llama a Groq de verdad. Necesita GROQ_API_KEY, VISION_MODEL y una captura."""
    ruta = os.environ.get("VISION_SMOKE_IMAGEN", "")
    clave = os.environ.get("GROQ_API_KEY", "")
    modelo = os.environ.get("VISION_MODEL", "")
    if not (ruta and clave and modelo):
        pytest.skip("Faltan VISION_SMOKE_IMAGEN, GROQ_API_KEY o VISION_MODEL.")
    imagen = Image.open(pathlib.Path(ruta)).convert("RGB")
    imagen.thumbnail((1280, 720))
    buffer = io.BytesIO()
    imagen.save(buffer, format="JPEG", quality=80)
    inicio = time.perf_counter()
    texto = await vision.describir(
        vision.ConfigVision(modelo, clave, 30.0),
        buffer.getvalue(),
        "Mira el grafico del US30: que tendencia, estructura y zonas ves?",
    )
    ms = round((time.perf_counter() - inicio) * 1000)
    print(f"\n[vision smoke] modelo={modelo} ms={ms} jpeg_bytes={buffer.tell()}\n{texto}\n")
    assert texto
