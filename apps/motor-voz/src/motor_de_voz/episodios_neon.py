"""Los temas de las charlas (`episodios.py`) en Neon.

Va aparte de `memoria.py` a proposito: la precarga de la sesion
(`cargar_contexto`) no cambia, y el saludo no espera nada nuevo. Los temas se
leen en segundo plano apenas arranca la sesion; si todavia no llegaron cuando
habla la persona, ese turno va sin temas y listo.

Necesita la extension `vector`, la misma que ya usan los recuerdos. El
retroceso esta en `migraciones/retrocesos/2026-12-18-temas.sql`.
"""

from __future__ import annotations

import asyncio

import psycopg
from psycopg.rows import dict_row

from motor_de_voz.episodios import TEMAS_CARGADOS, Tema
from motor_de_voz.memoria import _como_vector, _de_vector

ESQUEMA_TEMAS = """
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS temas (
    id                BIGSERIAL PRIMARY KEY,
    agente_id         INT NOT NULL REFERENCES agentes(id) ON DELETE CASCADE,
    texto             TEXT NOT NULL,
    vector            vector(384) NOT NULL,
    veces             INT NOT NULL DEFAULT 1,
    cita              TEXT NOT NULL DEFAULT '',
    creado_en         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    actualizado_en    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Para tablas creadas antes de la cita (2026-12-19).
ALTER TABLE temas ADD COLUMN IF NOT EXISTS cita TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS ix_temas_agente ON temas(agente_id, actualizado_en DESC);
"""

_LISTOS: set[str] = set()


class TemasEnNeon:
    """Lee y escribe temas de un agente. Sincronico por dentro, async por fuera."""

    def __init__(self, url: str, agente_id: int) -> None:
        self._url = url
        self._agente_id = agente_id

    def _conectar(self) -> psycopg.Connection:
        return psycopg.connect(self._url, row_factory=dict_row)

    def _asegurar(self, cur: psycopg.Cursor) -> None:
        if self._url not in _LISTOS:
            cur.execute(ESQUEMA_TEMAS)
            _LISTOS.add(self._url)

    def _cargar(self, limite: int) -> list[Tema]:
        with self._conectar() as conn, conn.cursor() as cur:
            self._asegurar(cur)
            cur.execute(
                """
                SELECT id, texto, vector::text AS vector, veces, actualizado_en, cita
                FROM temas WHERE agente_id = %s
                ORDER BY actualizado_en DESC, id DESC
                LIMIT %s
                """,
                (self._agente_id, limite),
            )
            filas = cur.fetchall()
            conn.commit()
        return [
            Tema(f["id"], f["texto"], _de_vector(f["vector"]), f["actualizado_en"], f["veces"], f["cita"]) for f in filas
        ]

    def _agregar(self, texto: str, vector: list[float], cita: str) -> int:
        with self._conectar() as conn, conn.cursor() as cur:
            self._asegurar(cur)
            cur.execute(
                "INSERT INTO temas (agente_id, texto, vector, cita) VALUES (%s, %s, %s::vector, %s) RETURNING id",
                (self._agente_id, texto, _como_vector(vector), cita),
            )
            id_: int = cur.fetchone()["id"]
            conn.commit()
        return id_

    def _actualizar(self, id_: int, texto: str, vector: list[float], cita: str) -> None:
        with self._conectar() as conn, conn.cursor() as cur:
            cur.execute(
                """
                UPDATE temas SET texto = %s, vector = %s::vector, cita = %s, veces = veces + 1,
                    actualizado_en = NOW()
                WHERE id = %s AND agente_id = %s
                """,
                (texto, _como_vector(vector), cita, id_, self._agente_id),
            )
            conn.commit()

    async def cargar(self, limite: int = TEMAS_CARGADOS) -> list[Tema]:
        return await asyncio.to_thread(self._cargar, limite)

    async def agregar(self, texto: str, vector: list[float], cita: str = "") -> int:
        return await asyncio.to_thread(self._agregar, texto, vector, cita)

    async def actualizar(self, id_: int, texto: str, vector: list[float], cita: str = "") -> None:
        await asyncio.to_thread(self._actualizar, id_, texto, vector, cita)

