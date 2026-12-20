"""El modelo que pasa texto a vectores, local y compartido por todo el proceso.

Corre en la PC: no necesita clave ni cuenta. Es
`paraphrase-multilingual-MiniLM-L12-v2` cuantizado (ONNX, unos 220 MB en
disco, 384 dimensiones), que entiende castellano. Se baja solo la primera vez a
`MODELOS_DIR` (por defecto `%LOCALAPPDATA%\\QuantumTrader\\motor-voz\\modelos`).

Se carga en un hilo y una sola vez por proceso: el agente corre las sesiones
como hilos (`JobExecutorType.THREAD`), asi que todas comparten el mismo modelo.

`HF_HUB_DISABLE_XET=1` no es un detalle: el 2026-12-16 la bajada por Xet (el
transporte nuevo de Hugging Face) se quedo diez minutos con los archivos en 0
bytes sin dar error. Por HTTP comun baja normal.
"""

from __future__ import annotations

import asyncio
import logging
import os
import threading
from pathlib import Path
from typing import Any

logger = logging.getLogger("motor-de-voz.vectores")

MODELO = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
DIMENSIONES = 384

os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")


def carpeta_modelos() -> Path:
    propia = os.environ.get("MODELOS_DIR", "").strip()
    if propia:
        return Path(propia)
    base = os.environ.get("LOCALAPPDATA")
    if base:
        return Path(base) / "QuantumTrader" / "motor-voz" / "modelos"
    return Path.home() / ".cache" / "quantumhive-modelos"


class Vectorizador:
    def __init__(self) -> None:
        self._modelo: Any = None
        self._error: str | None = None
        self._cargando = threading.Lock()

    def _cargar(self) -> Any:
        with self._cargando:
            if self._modelo is None:
                from fastembed import TextEmbedding

                carpeta = carpeta_modelos()
                carpeta.mkdir(parents=True, exist_ok=True)
                logger.info("cargando modelo de vectores en %s", carpeta)
                self._modelo = TextEmbedding(MODELO, cache_dir=str(carpeta), threads=1)
                logger.info("modelo de vectores listo")
            return self._modelo

    def _calcular(self, textos: list[str]) -> list[list[float]]:
        modelo = self._cargar()
        return [[float(x) for x in v] for v in modelo.embed(textos)]

    async def precalentar(self) -> None:
        """Lo carga (y la primera vez lo baja) sin trabar a nadie."""
        try:
            await asyncio.to_thread(self._cargar)
        except Exception as error:  # se anota el motivo: sin esto, la memoria queda muda sin explicacion
            self._error = f"{type(error).__name__}: {error}"
            logger.exception("no se pudo cargar el modelo de vectores")

    async def vector(self, texto: str) -> list[float]:
        return (await asyncio.to_thread(self._calcular, [texto]))[0]

    async def vectores(self, textos: list[str]) -> list[list[float]]:
        """Varios de una vez (las fichas de las herramientas al arrancar)."""
        return await asyncio.to_thread(self._calcular, textos) if textos else []

    @property
    def listo(self) -> bool:
        return self._modelo is not None


compartido = Vectorizador()
