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
import time
from contextlib import contextmanager
from dataclasses import dataclass, field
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

# Los recuerdos filtrados (ver `recuerdos.py`). Va aparte del ESQUEMA porque
# necesita la extension `vector`: si Neon no la deja crear, la memoria vieja
# sigue andando igual. El retroceso esta en `migraciones/retrocesos/`.
ESQUEMA_RECUERDOS = """
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS recuerdos (
    id                BIGSERIAL PRIMARY KEY,
    agente_id         INT NOT NULL REFERENCES agentes(id) ON DELETE CASCADE,
    categoria         TEXT NOT NULL,
    texto             TEXT NOT NULL,
    evidencia         TEXT NOT NULL,
    vector            vector(384) NOT NULL,
    confirmaciones    INT NOT NULL DEFAULT 1,
    creado_en         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    actualizado_en    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    vencido_en        TIMESTAMPTZ,
    reemplazado_por   BIGINT REFERENCES recuerdos(id)
);

CREATE INDEX IF NOT EXISTS ix_recuerdos_vivos ON recuerdos(agente_id) WHERE vencido_en IS NULL;
"""

_RECUERDOS_LISTOS: set[str] = set()


def _como_vector(v: list[float]) -> str:
    return "[" + ",".join(f"{x:.6f}" for x in v) + "]"


def _de_vector(texto: str) -> list[float]:
    return [float(x) for x in texto.strip("[]").split(",") if x]


@dataclass(frozen=True)
class Contexto:
    """Lo que el agente necesita saber de este usuario al arrancar la sesion."""

    agente_id: int
    usuario_id: int
    conversacion_id: int
    prompt_personalizado: str | None
    ultimos_mensajes: list[dict[str, str]]
    estrategias: list[dict[str, str]]
    # Los recuerdos vivos (ver `recuerdos.py`), si se pidieron y la tabla existe.
    recuerdos: list[dict[str, Any]] = field(default_factory=list)
    hay_recuerdos: bool = False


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
        self._reservada: psycopg.Connection | None = None

    @contextmanager
    def _conn(self) -> Iterator[psycopg.Connection]:
        reservada, self._reservada = self._reservada, None
        if reservada is not None and not reservada.closed:
            with reservada as conn:
                yield conn
            return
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
            self._asegurar_esquema(conn, cur)

    def _asegurar_esquema(self, conn: psycopg.Connection, cur: psycopg.Cursor) -> None:
        """Crea las tablas solo si faltan, en la conexion que ya esta abierta.

        Medido el 2026-12-16 contra Neon: abrir una conexion cuesta 2 a 3 s,
        ESQUEMA 0,7 a 1,4 s y ESQUEMA_RECUERDOS 1,4 s. Correrlos en cada
        arranque del proceso, en una conexion aparte, demoraba el primer
        saludo unos 5 s. `recuerdos` es la ultima tabla que se crea: si esta,
        estan todas, y alcanza con una consulta.
        """
        if self._url in _ESQUEMAS_LISTOS:
            return
        cur.execute("SELECT to_regclass('recuerdos') IS NOT NULL AS hay")
        if cur.fetchone()["hay"]:
            _RECUERDOS_LISTOS.add(self._url)
        else:
            cur.execute(ESQUEMA)
            conn.commit()
            # Si la extension vector no se puede crear, la memoria de siempre
            # sigue andando.
            try:
                cur.execute(ESQUEMA_RECUERDOS)
                conn.commit()
                _RECUERDOS_LISTOS.add(self._url)
            except psycopg.Error:
                conn.rollback()
                logger.exception("no se pudo crear la tabla de recuerdos")
        _ESQUEMAS_LISTOS.add(self._url)
        logger.info("esquema de memoria listo")

    def precalentar(self) -> None:
        """Abre la conexion antes de necesitarla y la deja reservada.

        Se llama apenas llega el trabajo, en paralelo con entrar a la sala y
        esperar al participante: conectar a Neon cuesta ~1,2 s desde esta red
        (y mas si la base estaba dormida). `cargar_contexto` la usa si sigue
        viva. Si falla, no pasa nada: `_conn` abre otra y ahi sale el error.
        """
        try:
            self._reservada = psycopg.connect(self._url, row_factory=dict_row)
        except psycopg.Error:
            logger.warning("no se pudo precalentar la conexion a Neon", exc_info=True)

    def cargar_contexto(
        self,
        identidad: str,
        nombre_usuario: str | None = None,
        sala: str = "",
        limite_mensajes: int = 20,
        con_recuerdos: bool = False,
    ) -> Contexto:
        """Trae lo que el agente necesita para arrancar la conversacion.

        Crea el usuario y su agente default la primera vez que aparece una
        identidad nueva. Nunca falla por "usuario no encontrado": si falta,
        lo da de alta.

        Va todo en UNA consulta. Eran siete idas y vueltas a Neon antes del
        saludo (esquema, usuario, agente, conversacion, estrategias, recuerdos,
        commit); a ~0,2 s cada una desde esta red, mas la conexion.
        """
        t0 = time.perf_counter()
        with self._conn() as conn, conn.cursor() as cur:
            t_conexion = time.perf_counter() - t0
            hay_recuerdos = con_recuerdos
            try:
                cur.execute(_consulta_contexto(hay_recuerdos), (identidad, nombre_usuario, sala))
            except (psycopg.errors.UndefinedTable, psycopg.errors.UndefinedObject):
                # Base nueva: se crea el esquema y se repite. Pasa una vez.
                conn.rollback()
                _ESQUEMAS_LISTOS.discard(self._url)
                self._asegurar_esquema(conn, cur)
                hay_recuerdos = con_recuerdos and self._url in _RECUERDOS_LISTOS
                cur.execute(_consulta_contexto(hay_recuerdos), (identidad, nombre_usuario, sala))
            fila = cur.fetchone()
            if hay_recuerdos:
                _RECUERDOS_LISTOS.add(self._url)
            _ESQUEMAS_LISTOS.add(self._url)
            agente_id: int = fila["agente_id"]
            conversacion_id: int = fila["conversacion_id"]

            # Ultimos mensajes de conversaciones anteriores. El agente ya no
            # los pide (limite 0): volvian con basura incluida, y lo que vale
            # de la persona ahora sale de `recuerdos`.
            ultimos: list[dict[str, str]] = []
            if limite_mensajes > 0:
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

            conn.commit()

        recuerdos = [{**r, "vector": _de_vector(r["vector"])} for r in (fila.get("recuerdos") or [])]
        logger.info(
            "contexto de Neon en %.2f s (conexion %.2f s)", time.perf_counter() - t0, t_conexion
        )
        return Contexto(
            agente_id=agente_id,
            usuario_id=fila["usuario_id"],
            conversacion_id=conversacion_id,
            prompt_personalizado=fila["prompt_personalizado"],
            ultimos_mensajes=ultimos,
            estrategias=list(fila["estrategias"] or []),
            recuerdos=recuerdos,
            hay_recuerdos=hay_recuerdos,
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

    def inicializar_recuerdos(self) -> None:
        if self._url in _RECUERDOS_LISTOS:
            return
        with self._conn() as conn, conn.cursor() as cur:
            cur.execute(ESQUEMA_RECUERDOS)
            conn.commit()
        _RECUERDOS_LISTOS.add(self._url)

    def cargar_recuerdos(self, agente_id: int, limite: int = 500) -> list[dict[str, Any]]:
        with self._conn() as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, categoria, texto, confirmaciones, vector::text AS vector
                FROM recuerdos
                WHERE agente_id = %s AND vencido_en IS NULL
                ORDER BY confirmaciones DESC, id DESC
                LIMIT %s
                """,
                (agente_id, limite),
            )
            filas = cur.fetchall()
        return [{**f, "vector": _de_vector(f["vector"])} for f in filas]

    def agregar_recuerdo(
        self, agente_id: int, categoria: str, texto: str, evidencia: str, vector: list[float]
    ) -> int:
        with self._conn() as conn, conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO recuerdos (agente_id, categoria, texto, evidencia, vector)
                VALUES (%s, %s, %s, %s, %s::vector)
                RETURNING id
                """,
                (agente_id, categoria, texto, evidencia, _como_vector(vector)),
            )
            id_: int = cur.fetchone()["id"]
            conn.commit()
        return id_

    def confirmar_recuerdo(self, id_: int) -> None:
        with self._conn() as conn, conn.cursor() as cur:
            cur.execute(
                "UPDATE recuerdos SET confirmaciones = confirmaciones + 1, actualizado_en = NOW() WHERE id = %s",
                (id_,),
            )
            conn.commit()

    def reemplazar_recuerdo(
        self, id_viejo: int, agente_id: int, categoria: str, texto: str, evidencia: str, vector: list[float]
    ) -> int:
        """Agrega el nuevo y deja el viejo vencido, apuntando al que lo reemplazo."""
        with self._conn() as conn, conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO recuerdos (agente_id, categoria, texto, evidencia, vector)
                VALUES (%s, %s, %s, %s, %s::vector)
                RETURNING id
                """,
                (agente_id, categoria, texto, evidencia, _como_vector(vector)),
            )
            id_nuevo: int = cur.fetchone()["id"]
            cur.execute(
                """
                UPDATE recuerdos SET vencido_en = NOW(), reemplazado_por = %s
                WHERE id = %s AND agente_id = %s AND vencido_en IS NULL
                """,
                (id_nuevo, id_viejo, agente_id),
            )
            conn.commit()
        return id_nuevo

    def leer_kv(self, agente_id: int, clave: str) -> Any | None:
        with self._conn() as conn, conn.cursor() as cur:
            cur.execute(
                "SELECT valor FROM memoria_kv WHERE agente_id = %s AND clave = %s",
                (agente_id, clave.strip()),
            )
            fila = cur.fetchone()
            return fila["valor"] if fila else None


def _consulta_contexto(con_recuerdos: bool) -> str:
    """Usuario, agente, conversacion nueva, estrategias y recuerdos en una consulta.

    Parametros: identidad, nombre del usuario, sala.
    """
    recuerdos = (
        """,
        (SELECT COALESCE(json_agg(json_build_object(
                    'id', r.id, 'categoria', r.categoria, 'texto', r.texto,
                    'confirmaciones', r.confirmaciones, 'vector', r.vector::text)
                ORDER BY r.confirmaciones DESC, r.id DESC), '[]'::json)
           FROM (SELECT * FROM recuerdos
                  WHERE agente_id = a.id AND vencido_en IS NULL
                  ORDER BY confirmaciones DESC, id DESC LIMIT 500) r) AS recuerdos"""
        if con_recuerdos
        else ""
    )
    return f"""
        WITH u AS (
            INSERT INTO usuarios (identidad, nombre)
            VALUES (%s, %s)
            ON CONFLICT (identidad) DO UPDATE
                SET nombre = COALESCE(EXCLUDED.nombre, usuarios.nombre)
            RETURNING id
        ), a AS (
            INSERT INTO agentes (usuario_id, nombre)
            SELECT id, 'trader' FROM u
            ON CONFLICT (usuario_id, nombre) DO UPDATE SET nombre = EXCLUDED.nombre
            RETURNING id, usuario_id, prompt_personalizado
        ), c AS (
            INSERT INTO conversaciones (agente_id, sala)
            SELECT id, %s FROM a
            RETURNING id
        )
        SELECT a.id AS agente_id, a.usuario_id, a.prompt_personalizado,
               c.id AS conversacion_id,
               (SELECT COALESCE(json_agg(json_build_object(
                           'nombre', e.nombre, 'descripcion', e.descripcion)
                       ORDER BY e.actualizada_en DESC), '[]'::json)
                  FROM estrategias e WHERE e.agente_id = a.id) AS estrategias{recuerdos}
        FROM a, c
    """
