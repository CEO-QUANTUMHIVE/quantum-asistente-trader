"""Memoria persistente del agente en Neon Postgres.

Cada usuario (vos, tu hermano, futuros clientes) tiene una fila en `usuarios`
identificada por la identidad con la que entra el participante a la sala (el
campo `identity` del JWT). Esa identidad llega del `QH_USUARIO` que la app pone
en el .env al pedir el token — entonces vos sos `sergio`, tu hermano puede ser
`nicolas`, y nadie ve la memoria del otro.

Para cada usuario hay uno o más `agentes` (por defecto `trader`), y para cada
agente se guardan las conversaciones, los mensajes de cada una, y las
estrategias que enseño con Modo Aprendizaje.

El esquema se crea solo la primera vez que se instancia la memoria: no hay
paso de "migrar" manual. Cada tabla usa `CREATE TABLE IF NOT EXISTS`, asi un
segundo arranque no toca nada. Para cambios futuros de esquema que no sean
agregar columnas opcionales, hay que escribir una migracion aparte --
este archivo nunca "modifica" un esquema existente.

NO se guarda la `clave-producto` ni ningun secreto. La identidad es un nombre
corto y publico; la autorizacion la hace la API de tokens antes.
"""

from __future__ import annotations

import logging
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any, Iterator

import psycopg
from psycopg.rows import dict_row

logger = logging.getLogger("motor-de-voz.memoria")

_ESQUEMAS_LISTOS: set[str] = set()

ESQUEMA = """
CREATE TABLE IF NOT EXISTS usuarios (
    id            SERIAL PRIMARY KEY,
    identidad     TEXT UNIQUE NOT NULL,
    nombre        TEXT,
    creado_en     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS agentes (
    id                     SERIAL PRIMARY KEY,
    usuario_id             INT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
    nombre                 TEXT NOT NULL DEFAULT 'trader',
    prompt_personalizado   TEXT,
    creado_en              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (usuario_id, nombre)
);

CREATE TABLE IF NOT EXISTS conversaciones (
    id            SERIAL PRIMARY KEY,
    agente_id     INT NOT NULL REFERENCES agentes(id) ON DELETE CASCADE,
    sala          TEXT NOT NULL,
    iniciada_en   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    terminada_en  TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS mensajes (
    id                BIGSERIAL PRIMARY KEY,
    conversacion_id   INT NOT NULL REFERENCES conversaciones(id) ON DELETE CASCADE,
    rol               TEXT NOT NULL,
    contenido         TEXT NOT NULL,
    enviado_en        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS ix_mensajes_conv ON mensajes(conversacion_id, enviado_en);
CREATE INDEX IF NOT EXISTS ix_conv_agente ON conversaciones(agente_id, iniciada_en DESC);

CREATE TABLE IF NOT EXISTS estrategias (
    id                SERIAL PRIMARY KEY,
    agente_id         INT NOT NULL REFERENCES agentes(id) ON DELETE CASCADE,
    nombre            TEXT NOT NULL,
    descripcion       TEXT NOT NULL,
    actualizada_en    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (agente_id, nombre)
);

CREATE TABLE IF NOT EXISTS memoria_kv (
    id                SERIAL PRIMARY KEY,
    agente_id         INT NOT NULL REFERENCES agentes(id) ON DELETE CASCADE,
    clave             TEXT NOT NULL,
    valor             JSONB NOT NULL,
    actualizado_en    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (agente_id, clave)
);
"""


@dataclass(frozen=True)
class Contexto:
    """Lo que el agente necesita saber de este usuario al arrancar la sesion."""

    agente_id: int
    usuario_id: int
    conversacion_id: int
    prompt_personalizado: str | None
    ultimos_mensajes: list[dict[str, str]]
    estrategias: list[dict[str, str]]


class Memoria:
    """Acceso a la memoria persistente del agente en Neon.

    Cada operacion abre una conexion corta (Neon pooler aguanta): no se guarda
    un pool porque el worker ya es asincronico y las queries son esporadicas
    (una por mensaje). Si en el futuro se vuelve cuello de botella, acá se
    pone un `psycopg_pool.ConnectionPool` sin cambiar ningun otro archivo.
    """

    def __init__(self, url: str) -> None:
        if not url:
            raise ValueError(
                "Memoria necesita DATABASE_URL. Se activa poniendo la URL de "
                "Neon en el .env; sin ella el agente arranca sin memoria."
            )
        self._url = url

    @contextmanager
    def _conn(self) -> Iterator[psycopg.Connection]:
        with psycopg.connect(self._url, row_factory=dict_row) as conn:
            yield conn

    def inicializar(self) -> None:
        """Crea las tablas si no existen.

        Se llama al abrir cada sesion, pero corre una sola vez por proceso:
        contra Neon cuesta ~2,4 s y retrasaba el saludo de todas las sesiones.
        """
        if self._url in _ESQUEMAS_LISTOS:
            return
        with self._conn() as conn, conn.cursor() as cur:
            cur.execute(ESQUEMA)
            conn.commit()
        _ESQUEMAS_LISTOS.add(self._url)
        logger.info("esquema de memoria listo")

    def cargar_contexto(
        self,
        identidad: str,
        nombre_usuario: str | None = None,
        sala: str = "",
        limite_mensajes: int = 20,
    ) -> Contexto:
        """Trae lo que el agente necesita para arrancar la conversacion.

        Crea el usuario y su agente default la primera vez que aparece una
        identidad nueva. Nunca falla por "usuario no encontrado": si falta,
        lo da de alta.
        """
        with self._conn() as conn, conn.cursor() as cur:
            # Upsert del usuario.
            cur.execute(
                """
                INSERT INTO usuarios (identidad, nombre)
                VALUES (%s, %s)
                ON CONFLICT (identidad) DO UPDATE
                    SET nombre = COALESCE(EXCLUDED.nombre, usuarios.nombre)
                RETURNING id
                """,
                (identidad, nombre_usuario),
            )
            usuario_id: int = cur.fetchone()["id"]

            # Upsert del agente default (uno por usuario por ahora).
            cur.execute(
                """
                INSERT INTO agentes (usuario_id, nombre)
                VALUES (%s, 'trader')
                ON CONFLICT (usuario_id, nombre) DO UPDATE
                    SET nombre = EXCLUDED.nombre
                RETURNING id, prompt_personalizado
                """,
                (usuario_id,),
            )
            fila_agente = cur.fetchone()
            agente_id: int = fila_agente["id"]
            prompt_personalizado: str | None = fila_agente["prompt_personalizado"]

            # Una conversacion nueva por sesion.
            cur.execute(
                """
                INSERT INTO conversaciones (agente_id, sala)
                VALUES (%s, %s)
                RETURNING id
                """,
                (agente_id, sala),
            )
            conversacion_id: int = cur.fetchone()["id"]

            # Ultimos mensajes de conversaciones anteriores — resumen del
            # pasado reciente, no el historial completo. Se ordena ascendente
            # para que entren al prompt en orden cronologico.
            cur.execute(
                """
                SELECT m.rol, m.contenido
                FROM mensajes m
                JOIN conversaciones c ON c.id = m.conversacion_id
                WHERE c.agente_id = %s AND c.id <> %s
                ORDER BY m.id DESC
                LIMIT %s
                """,
                (agente_id, conversacion_id, limite_mensajes),
            )
            ultimos = list(reversed(cur.fetchall()))

            # Estrategias vigentes.
            cur.execute(
                """
                SELECT nombre, descripcion
                FROM estrategias
                WHERE agente_id = %s
                ORDER BY actualizada_en DESC
                """,
                (agente_id,),
            )
            estrategias = list(cur.fetchall())

            conn.commit()

        return Contexto(
            agente_id=agente_id,
            usuario_id=usuario_id,
            conversacion_id=conversacion_id,
            prompt_personalizado=prompt_personalizado,
            ultimos_mensajes=ultimos,
            estrategias=estrategias,
        )

    def guardar_mensaje(self, conversacion_id: int, rol: str, contenido: str) -> None:
        if not contenido.strip():
            return
        with self._conn() as conn, conn.cursor() as cur:
            cur.execute(
                "INSERT INTO mensajes (conversacion_id, rol, contenido) VALUES (%s, %s, %s)",
                (conversacion_id, rol, contenido),
            )
            conn.commit()

    def cerrar_conversacion(self, conversacion_id: int) -> None:
        with self._conn() as conn, conn.cursor() as cur:
            cur.execute(
                "UPDATE conversaciones SET terminada_en = NOW() WHERE id = %s AND terminada_en IS NULL",
                (conversacion_id,),
            )
            conn.commit()

    def guardar_estrategia(self, agente_id: int, nombre: str, descripcion: str) -> None:
        with self._conn() as conn, conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO estrategias (agente_id, nombre, descripcion)
                VALUES (%s, %s, %s)
                ON CONFLICT (agente_id, nombre) DO UPDATE
                    SET descripcion = EXCLUDED.descripcion,
                        actualizada_en = NOW()
                """,
                (agente_id, nombre.strip(), descripcion.strip()),
            )
            conn.commit()

    def borrar_estrategia(self, agente_id: int, nombre: str) -> bool:
        with self._conn() as conn, conn.cursor() as cur:
            cur.execute(
                "DELETE FROM estrategias WHERE agente_id = %s AND nombre = %s",
                (agente_id, nombre.strip()),
            )
            conn.commit()
            return cur.rowcount > 0

    def guardar_kv(self, agente_id: int, clave: str, valor: Any) -> None:
        import json
        with self._conn() as conn, conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO memoria_kv (agente_id, clave, valor)
                VALUES (%s, %s, %s::jsonb)
                ON CONFLICT (agente_id, clave) DO UPDATE
                    SET valor = EXCLUDED.valor,
                        actualizado_en = NOW()
                """,
                (agente_id, clave.strip(), json.dumps(valor)),
            )
            conn.commit()

    def leer_kv(self, agente_id: int, clave: str) -> Any | None:
        with self._conn() as conn, conn.cursor() as cur:
            cur.execute(
                "SELECT valor FROM memoria_kv WHERE agente_id = %s AND clave = %s",
                (agente_id, clave.strip()),
            )
            fila = cur.fetchone()
            return fila["valor"] if fila else None
