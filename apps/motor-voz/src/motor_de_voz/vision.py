"""Que modelo puede ver imagenes y que captura vale como "fresca".

Prueba de la 0.7.2 en la PC (Sergio, 21/12/2026): con Aprender prendido el
asistente decia que veia el grafico y lo describia mal, decia que no veia un
Fibonacci y despues que si. La causa en el codigo:

1. La captura se le pegaba al modelo de texto. Sin VISION_LLM_MODEL en el .env,
   el modo ensenanza usaba el mismo LLM de texto (gpt-oss-20b o qwen3.6-27b), y
   ninguno de los dos figura como modelo con imagenes en Groq. El modelo
   recibia "te llego la pantalla" sin poder mirarla, y contestaba igual.
2. El ultimo cuadro del video quedaba guardado aunque se dejara de compartir:
   se podia mandar una foto de hace minutos como si fuera la de ahora.

Lista de Groq verificada en console.groq.com/docs/vision el 21/12/2026: solo
qwen/qwen3.8-27b y meta-models/muse-spark-open (este en preview cerrada). Si
Groq suma otro, QH_VISION_ACEPTA_IMAGENES=1 lo habilita sin tocar codigo.

No importa livekit: se prueba solo.
"""

from __future__ import annotations

import os
import time
from typing import Any

MODELOS_GROQ_CON_VISION = frozenset({"qwen/qwen3.8-27b", "meta-models/muse-spark-open"})

# El que se usa en modo ensenanza si el .env no dice otro y el de texto no ve.
# Precio en Groq (console.groq.com/docs/model/qwen/qwen3.8-27b, 21/12/2026):
# USD 0,80 por millon de tokens de entrada y 4,00 de salida; hasta 2.048 tokens
# por imagen y 3 imagenes por pedido.
VISION_GROQ_POR_DEFECTO = "qwen/qwen3.8-27b"

# Cuadro mas viejo que esto no se manda: mejor "no tengo imagen fresca" que una
# foto vieja. Con un grafico quieto el video puede mandar pocos cuadros, por
# eso no es de segundos.
CUADRO_MAX_S_POR_DEFECTO = 120.0


def acepta_imagenes(proveedor: str, modelo: str, env: dict[str, str] | None = None) -> bool:
    """Si ese modelo recibe imagenes. Ante la duda, no: mejor decir que no ve."""
    e = env if env is not None else os.environ
    if e.get("QH_VISION_ACEPTA_IMAGENES", "") == "1":
        return True
    m = (modelo or "").strip().lower()
    if proveedor == "groq":
        return m in MODELOS_GROQ_CON_VISION
    if proveedor == "bedrock":
        return "anthropic" in m or "claude" in m
    if proveedor == "openai":
        return m.startswith(("gpt-4o", "gpt-4.1", "gpt-5", "o3", "o4"))
    return False


def cuadro_max_s(env: dict[str, str] | None = None) -> float:
    e = env if env is not None else os.environ
    try:
        return max(1.0, float(e.get("AGENTE_CUADRO_MAX_S", CUADRO_MAX_S_POR_DEFECTO)))
    except ValueError:
        return CUADRO_MAX_S_POR_DEFECTO


class CuadroVivo:
    """El ultimo cuadro de la pantalla compartida, con la hora en que llego."""

    def __init__(self, reloj: Any = time.monotonic) -> None:
        self._reloj = reloj
        self.cuadro: Any = None
        self.llego: float | None = None

    def nuevo(self, cuadro: Any) -> None:
        self.cuadro = cuadro
        self.llego = self._reloj()

    def limpiar(self) -> None:
        """Se deja de compartir: la foto que habia ya no es la pantalla."""
        self.cuadro = None
        self.llego = None

    def edad_s(self) -> float | None:
        return None if self.llego is None else max(0.0, self._reloj() - self.llego)

    def fresco(self, max_s: float) -> Any:
        """El cuadro si es de hace menos de `max_s` segundos; si no, None."""
        edad = self.edad_s()
        if self.cuadro is None or edad is None or edad > max_s:
            return None
        return self.cuadro
