"""Las herramientas en la memoria vectorial: el cerebro busca cuál usar.

Pedido de Sergio (20/12/2026): que no se carguen las 95 herramientas en cada
pedido; que estén en la base como vectores y que, según lo que se habla, se
busquen las que hacen falta. Cada herramienta es una ficha (nombre y para qué
sirve) con su vector de 384, en la tabla `herramientas` de Neon. Se carga sola
al arrancar: si la descripción no cambió (mismo hash), se usa el vector
guardado; si cambió o es nueva, se calcula y se guarda. Sin Neon se calculan en
la PC cada vez (unos segundos) y funciona igual.

La búsqueda por turno es local (vector más palabras en común, como los
recuerdos): unos milisegundos, sin ir a Neon.
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import re
from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Any

from motor_de_voz.recuerdos import PUNTOS_POR_PALABRA, _coseno, _raices

logger = logging.getLogger("motor_de_voz.memoria_herramientas")

CARACTERES_FICHA = 600

ESQUEMA = """
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS herramientas (
    nombre          TEXT NOT NULL,
    hash            TEXT NOT NULL,
    ficha           TEXT NOT NULL,
    vector          vector(384) NOT NULL,
    actualizado_en  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (nombre, hash)
);
"""


def nombre_de(tool: Any) -> str:
    return str(getattr(tool, "id", None) or getattr(getattr(tool, "info", None), "name", "") or "")


# Cómo lo pide la gente, para las que su descripción no lo dice (prueba de la
# 0.7.2: "¿cómo me fue esta semana?" no traía la bitácora).
COMO_LO_PIDEN: dict[str, str] = {
    "trader_bitacora": "como me fue hoy, esta semana, este mes; cuanto gane o perdi; resultados; dias ganadores",
    "trader_bitacora_anotar": "anota en el diario lo que paso en la operacion",
    "trader_psicotrading": "como estoy operando emocionalmente, tilt, ansiedad",
    "trader_cerrar_posicion": "cerra la operacion, sali de la posicion",
    "trader_modificar_posicion": "move el stop, break even, cambia el take profit",
    "trader_preparar_orden": "compra, vende, entra largo o corto, abri una operacion",
    "trader_confirmar_orden": "confirma la orden, dale manda la orden",
    "trader_detener_ea": "para el bot, apaga el EA",
    "abrir_url": "abri la pagina, entra a la web",
    "trader_noticias": "hay noticias hoy, que datos salen, calendario economico, NFP, FOMC, CPI, se puede operar",
}


def ficha_de(tool: Any) -> str:
    """Lo que se vectoriza: el nombre en palabras, para qué sirve y cómo lo piden."""
    nombre = nombre_de(tool)
    descripcion = str(getattr(getattr(tool, "info", None), "description", "") or "")
    descripcion = re.sub(r"\s+", " ", descripcion).strip()[:CARACTERES_FICHA]
    extra = f" Se pide asi: {COMO_LO_PIDEN[nombre]}." if nombre in COMO_LO_PIDEN else ""
    return f"{nombre.replace('trader_', '').replace('_', ' ')}: {descripcion}{extra}"


def hash_de(ficha: str) -> str:
    return hashlib.sha1(ficha.encode("utf-8")).hexdigest()[:16]


@dataclass
class Indice:
    vectores: dict[str, list[float]] = field(default_factory=dict)
    raices: dict[str, set[str]] = field(default_factory=dict)
    fichas: dict[str, str] = field(default_factory=dict)

    def __len__(self) -> int:
        return len(self.vectores)

    def poner(self, nombre: str, ficha: str, vector: list[float]) -> None:
        self.vectores[nombre] = vector
        self.fichas[nombre] = ficha
        self.raices[nombre] = _raices(nombre.replace("_", " ") + " " + ficha)

    def buscar(self, texto: str, vector: list[float] | None, k: int = 10, minimo: float = 0.30) -> list[tuple[str, float]]:
        """Las que tienen que ver con el mensaje: vector más palabras en común."""
        if not self.vectores:
            return []
        tope = max(2, len(self.raices) // 6)
        del_mensaje = {p for p in _raices(texto) if sum(p in rs for rs in self.raices.values()) <= tope}
        puntajes = []
        for nombre, v in self.vectores.items():
            comunes = min(3, len(del_mensaje & self.raices[nombre]))
            base = _coseno(vector, v) if vector is not None else 0.0
            puntaje = base + PUNTOS_POR_PALABRA * comunes if vector is not None else 0.2 * comunes
            if vector is None and not comunes:
                continue
            puntajes.append((nombre, puntaje))
        umbral = minimo if vector is not None else 0.2
        return sorted((p for p in puntajes if p[1] >= umbral), key=lambda p: -p[1])[:k]


class HerramientasEnNeon:
    """La tabla `herramientas`. Sincrónico por dentro, async por fuera."""

    def __init__(self, url: str) -> None:
        self._url = url

    def _leer(self, hashes: dict[str, str]) -> dict[str, list[float]]:
        import psycopg

        from motor_de_voz.memoria import _de_vector

        with psycopg.connect(self._url) as conn, conn.cursor() as cur:
            cur.execute(ESQUEMA)
            cur.execute(
                "SELECT nombre, vector::text FROM herramientas WHERE (nombre, hash) IN "
                "(SELECT * FROM unnest(%s::text[], %s::text[]))",
                (list(hashes), list(hashes.values())),
            )
            filas = cur.fetchall()
            conn.commit()
        return {nombre: _de_vector(v) for nombre, v in filas}

    def _guardar(self, filas: list[tuple[str, str, str, list[float]]]) -> None:
        import psycopg

        from motor_de_voz.memoria import _como_vector

        with psycopg.connect(self._url) as conn, conn.cursor() as cur:
            cur.execute(ESQUEMA)
            cur.executemany(
                "INSERT INTO herramientas (nombre, hash, ficha, vector) VALUES (%s, %s, %s, %s::vector) "
                "ON CONFLICT (nombre, hash) DO NOTHING",
                [(n, h, f, _como_vector(v)) for n, h, f, v in filas],
            )
            conn.commit()

    async def leer(self, hashes: dict[str, str]) -> dict[str, list[float]]:
        return await asyncio.to_thread(self._leer, hashes)

    async def guardar(self, filas: list[tuple[str, str, str, list[float]]]) -> None:
        await asyncio.to_thread(self._guardar, filas)


async def cargar(tools: Iterable[Any], vectorizador: Any, almacen: HerramientasEnNeon | None = None) -> Indice:
    """Arma el índice: lo guardado en Neon si sirve, lo demás se calcula y se guarda."""
    fichas = {nombre_de(t): ficha_de(t) for t in tools if nombre_de(t)}
    hashes = {n: hash_de(f) for n, f in fichas.items()}
    guardados: dict[str, list[float]] = {}
    if almacen is not None:
        try:
            guardados = await almacen.leer(hashes)
        except Exception:
            logger.exception("no se pudo leer la tabla de herramientas; las calculo en la PC")
    faltan = [n for n in fichas if n not in guardados]
    nuevos = dict(zip(faltan, await vectorizador.vectores([fichas[n] for n in faltan]), strict=True)) if faltan else {}
    if nuevos and almacen is not None:
        try:
            await almacen.guardar([(n, hashes[n], fichas[n], v) for n, v in nuevos.items()])
        except Exception:
            logger.exception("no se pudieron guardar las herramientas en Neon")
    indice = Indice()
    for n, f in fichas.items():
        indice.poner(n, f, guardados.get(n) or nuevos[n])
    logger.info("herramientas en memoria | %d (de Neon %d, nuevas %d)", len(indice), len(guardados), len(nuevos))
    return indice
