"""Donde queda cada estrategia de la fabrica, en que etapa esta y por que.

SQLite en la PC de quien opera (al lado del libro de senales), fuera del repo.
Cada cambio de etapa queda en el historial con el motivo y los numeros, asi se
puede reconstruir por que una estrategia subio o bajo.

La tabla `pruebas` es solo de agregar: cada vez que una estrategia mira los
datos no vistos suma una fila. Ese total es el que corrige por pruebas
multiples. Borrarla haria parecer significativo lo que no es.
"""

from __future__ import annotations

import hashlib
import json
import os
import pathlib
import sqlite3
import threading
from datetime import UTC, datetime
from typing import Any

from motor_de_voz.bots.especificacion import Especificacion

PROPUESTA = "propuesta"
DESCARTADA = "descartada"
APROBADA_BACKTEST = "aprobada_backtest"  # espera el probador de MT5
SOMBRA = "sombra"
DEMO = "demo"
ESPERANDO_OK_REAL = "esperando_ok_real"
REAL = "real"

ETAPAS = (PROPUESTA, APROBADA_BACKTEST, SOMBRA, DEMO, ESPERANDO_OK_REAL, REAL, DESCARTADA)
TRANSICIONES: dict[str, frozenset[str]] = {
    PROPUESTA: frozenset({DESCARTADA, APROBADA_BACKTEST}),
    APROBADA_BACKTEST: frozenset({SOMBRA, DESCARTADA}),
    SOMBRA: frozenset({DEMO, DESCARTADA}),
    DEMO: frozenset({ESPERANDO_OK_REAL, SOMBRA, DESCARTADA}),
    ESPERANDO_OK_REAL: frozenset({REAL, DEMO, SOMBRA, DESCARTADA}),
    REAL: frozenset({SOMBRA, DESCARTADA}),
    DESCARTADA: frozenset(),
}
# propia: la armó la persona con el asistente; sus parámetros los eligieron ellos.
ORIGENES = ("ia", "youtube", "manual", "propia")

# Lo que define la estrategia (sin nombre, magic ni lote): dos iguales con
# otro nombre son la misma prueba y no se vuelven a gastar datos no vistos.
_CLAVES_IDENTIDAD = (
    "simbolo", "temporalidad", "tipo", "lado", "stop_puntos", "tp_puntos",
    "media_rapida", "media_lenta", "tipo_media", "rsi_periodo", "rsi_sobreventa",
    "rsi_sobrecompra", "ruptura_velas", "hora_desde", "hora_hasta",
)


class EtapaInvalida(ValueError):
    pass


def ahora_utc() -> datetime:
    return datetime.now(UTC)


def ruta_registro(env: dict[str, str] | None = None) -> pathlib.Path:
    entorno = os.environ if env is None else env
    explicita = (entorno.get("QH_FABRICA") or "").strip()
    if explicita:
        return pathlib.Path(explicita)
    base = (entorno.get("LOCALAPPDATA") or "").strip()
    carpeta = pathlib.Path(base) / "QuantumTrader" if base else pathlib.Path.home() / ".quantum-trader"
    return carpeta / "fabrica-estrategias.sqlite"


def especificacion_a_dict(e: Especificacion) -> dict[str, Any]:
    datos = {k: getattr(e, k) for k in e.__dataclass_fields__ if k != "extras"}
    return datos


def identidad(e: Especificacion) -> str:
    datos = especificacion_a_dict(e)
    clave = {k: datos[k] for k in _CLAVES_IDENTIDAD}
    clave["simbolo"] = str(clave["simbolo"]).upper()
    texto = json.dumps(clave, sort_keys=True)
    return hashlib.sha256(texto.encode()).hexdigest()[:16]


class Registro:
    def __init__(self, ruta: str | pathlib.Path):
        self.ruta = pathlib.Path(ruta)
        if str(ruta) != ":memory:":
            self.ruta.parent.mkdir(parents=True, exist_ok=True)
        self._db = sqlite3.connect(str(ruta), check_same_thread=False)
        self._db.row_factory = sqlite3.Row
        self._cerrojo = threading.Lock()
        with self._db:
            self._db.executescript(
                """
                CREATE TABLE IF NOT EXISTS candidatas (
                    id TEXT PRIMARY KEY,
                    nombre TEXT UNIQUE NOT NULL,
                    origen TEXT NOT NULL,
                    fuente TEXT NOT NULL DEFAULT '',
                    especificacion TEXT NOT NULL,
                    riesgo TEXT NOT NULL DEFAULT '{}',
                    etapa TEXT NOT NULL,
                    etapa_desde TEXT NOT NULL,
                    creada TEXT NOT NULL,
                    referencia TEXT NOT NULL DEFAULT '{}',
                    entrenamiento TEXT NOT NULL DEFAULT '{}',
                    historial TEXT NOT NULL DEFAULT '[]'
                );
                CREATE TABLE IF NOT EXISTS pruebas (
                    n INTEGER PRIMARY KEY AUTOINCREMENT,
                    candidata TEXT NOT NULL,
                    cuando TEXT NOT NULL
                );
                """
            )

    def cerrar(self) -> None:
        self._db.close()

    # --- lectura -----------------------------------------------------------

    @staticmethod
    def _dict(fila: sqlite3.Row | None) -> dict[str, Any] | None:
        if fila is None:
            return None
        d = dict(fila)
        for clave in ("especificacion", "riesgo", "referencia", "entrenamiento", "historial"):
            d[clave] = json.loads(d[clave])
        return d

    def ver(self, nombre_o_id: str) -> dict[str, Any] | None:
        fila = self._db.execute(
            "SELECT * FROM candidatas WHERE nombre = ? OR id = ?", (nombre_o_id, nombre_o_id)
        ).fetchone()
        return self._dict(fila)

    def listar(self, etapa: str | None = None, simbolo: str | None = None) -> list[dict[str, Any]]:
        filas = self._db.execute(
            "SELECT * FROM candidatas WHERE (? IS NULL OR etapa = ?) ORDER BY creada", (etapa, etapa)
        ).fetchall()
        salida = [self._dict(f) for f in filas]
        if simbolo:
            salida = [c for c in salida if c["especificacion"]["simbolo"].upper() == simbolo.upper()]
        return salida

    def pruebas(self) -> int:
        """Cuantas veces se miraron datos no vistos, en total y de cualquier origen."""
        return int(self._db.execute("SELECT COUNT(*) FROM pruebas").fetchone()[0])

    def resumen(self) -> dict[str, int]:
        filas = self._db.execute("SELECT etapa, COUNT(*) FROM candidatas GROUP BY etapa").fetchall()
        return {etapa: n for etapa, n in filas}

    # --- escritura ---------------------------------------------------------

    def agregar(
        self,
        e: Especificacion,
        origen: str,
        fuente: str = "",
        riesgo: dict[str, Any] | None = None,
        ahora: datetime | None = None,
    ) -> tuple[dict[str, Any], bool]:
        """La candidata y si es nueva. Repetida: se devuelve la que ya estaba."""
        if origen not in ORIGENES:
            raise ValueError(f"origen: uno de {', '.join(ORIGENES)}")
        id_ = identidad(e)
        existente = self.ver(id_)
        if existente:
            return existente, False
        if self.ver(e.nombre):
            raise ValueError(f"ya hay otra estrategia llamada {e.nombre}")
        momento = (ahora or ahora_utc()).isoformat()
        historial = [{"cuando": momento, "etapa": PROPUESTA, "motivo": f"propuesta ({origen})"}]
        with self._cerrojo, self._db:
            self._db.execute(
                "INSERT INTO candidatas (id, nombre, origen, fuente, especificacion, riesgo, etapa,"
                " etapa_desde, creada, historial) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    id_, e.nombre, origen, fuente[:4000], json.dumps(especificacion_a_dict(e)),
                    json.dumps(riesgo or {}), PROPUESTA, momento, momento, json.dumps(historial),
                ),
            )
        return self.ver(id_), True

    def contar_prueba(self, id_: str, ahora: datetime | None = None) -> None:
        with self._cerrojo, self._db:
            self._db.execute(
                "INSERT INTO pruebas (candidata, cuando) VALUES (?, ?)",
                (id_, (ahora or ahora_utc()).isoformat()),
            )

    def guardar(self, id_: str, **campos: Any) -> None:
        permitidos = {"referencia", "entrenamiento", "riesgo"}
        for clave, valor in campos.items():
            if clave not in permitidos:
                raise ValueError(clave)
            with self._cerrojo, self._db:
                self._db.execute(f"UPDATE candidatas SET {clave} = ? WHERE id = ?", (json.dumps(valor), id_))

    def mover(
        self,
        id_: str,
        etapa: str,
        motivo: str,
        datos: dict[str, Any] | None = None,
        ahora: datetime | None = None,
    ) -> dict[str, Any]:
        fila = self.ver(id_)
        if fila is None:
            raise EtapaInvalida("no hay estrategia con ese nombre")
        if etapa not in TRANSICIONES[fila["etapa"]]:
            raise EtapaInvalida(f"no se puede pasar de {fila['etapa']} a {etapa}")
        momento = (ahora or ahora_utc()).isoformat()
        historial = fila["historial"] + [
            {"cuando": momento, "etapa": etapa, "motivo": motivo[:500], "datos": datos or {}}
        ]
        with self._cerrojo, self._db:
            self._db.execute(
                "UPDATE candidatas SET etapa = ?, etapa_desde = ?, historial = ? WHERE id = ?",
                (etapa, momento, json.dumps(historial, default=str), fila["id"]),
            )
        return self.ver(fila["id"])
