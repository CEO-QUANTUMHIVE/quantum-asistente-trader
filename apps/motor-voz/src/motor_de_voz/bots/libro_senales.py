"""Libro de senales: cada propuesta de operacion queda guardada antes de actuar.

Lo que repiten los foros de MT5 (blog de MQL5 "Connecting Python AI Models to
MT5 Without Losing Control"):

- La senal es un contrato estricto: id, estrategia, version, simbolo exacto,
  hora UTC y un vencimiento corto. Nunca el lote: el lote lo pone el riesgo,
  no la "confianza" del modelo. Un campo desconocido se rechaza.
- Se guarda ANTES de mandar la orden, con su estado, fuera de la memoria del
  proceso (SQLite). Asi un reinicio en medio de una orden no la duplica.
- Una senal vieja o repetida se rechaza con motivo y nunca se reprocesa.
- Si no se sabe que paso con una orden enviada, queda INCIERTA: se concilia
  contra las posiciones de MT5 antes de cualquier reintento.

Este modulo no habla con MT5: lo usa `modo_sombra.py`, que recibe la funcion
que envia la orden.
"""

from __future__ import annotations

import json
import pathlib
import sqlite3
import threading
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

# Estados. Los de la segunda linea son finales.
VALIDADA, ENVIADA, INCIERTA = "validada", "enviada", "incierta"
EJECUTADA, FALLIDA, RECHAZADA, VENCIDA, SOMBRA = (
    "ejecutada",
    "fallida",
    "rechazada",
    "vencida",
    "sombra",
)
FINALES = frozenset({EJECUTADA, FALLIDA, RECHAZADA, VENCIDA, SOMBRA})

TRANSICIONES: dict[str, frozenset[str]] = {
    VALIDADA: frozenset({ENVIADA, SOMBRA, VENCIDA, RECHAZADA}),
    ENVIADA: frozenset({EJECUTADA, FALLIDA, INCIERTA}),
    INCIERTA: frozenset({EJECUTADA, FALLIDA}),
}

OBLIGATORIOS = (
    "id",
    "estrategia",
    "version",
    "simbolo",
    "lado",
    "creada_utc",
    "vence_utc",
)
OPCIONALES = ("tipo", "precio", "stop", "tp", "motivo")
PROHIBIDOS = ("lote", "lotes", "volumen", "volume", "lot")
LADOS = ("compra", "venta")
TIPOS = ("mercado", "limite", "stop")

# Cuanto se tolera que la senal venga "del futuro" por relojes desfasados.
TOLERANCIA_RELOJ = timedelta(seconds=5)
# Vigencia maxima de una senal. Mas larga que esto ya no es una senal, es un plan.
VIGENCIA_MAXIMA = timedelta(minutes=15)


class TransicionInvalida(ValueError):
    pass


@dataclass(frozen=True)
class Resultado:
    aceptada: bool
    id: str | None
    estado: str
    motivo: str = ""


def ahora_utc() -> datetime:
    return datetime.now(UTC)


def _fecha(valor: Any, campo: str) -> datetime:
    if not isinstance(valor, str):
        raise ValueError(f"{campo}: tiene que ser una fecha ISO con zona horaria")  # noqa: TRY004 - el libro guarda el motivo
    try:
        fecha = datetime.fromisoformat(valor.replace("Z", "+00:00"))
    except ValueError as error:
        raise ValueError(f"{campo}: fecha invalida") from error
    if fecha.tzinfo is None:
        raise ValueError(f"{campo}: falta la zona horaria (usar UTC)")
    return fecha.astimezone(UTC)


def _texto(datos: dict[str, Any], campo: str, largo: int = 80) -> str:
    valor = datos.get(campo)
    if not isinstance(valor, str) or not valor.strip() or len(valor) > largo:
        raise ValueError(f"{campo}: texto obligatorio de hasta {largo} caracteres")
    return valor.strip()


def _numero(datos: dict[str, Any], campo: str) -> float | None:
    valor = datos.get(campo)
    if valor is None:
        return None
    if isinstance(valor, bool) or not isinstance(valor, (int, float)) or valor <= 0:
        raise ValueError(f"{campo}: tiene que ser un numero positivo")
    return float(valor)


def validar(datos: Any, ahora: datetime | None = None) -> dict[str, Any]:
    """La senal normalizada, o ValueError con el motivo para el registro."""
    if not isinstance(datos, dict):
        raise ValueError("la senal tiene que ser un objeto")  # noqa: TRY004 - el libro guarda el motivo
    prohibidos = [c for c in PROHIBIDOS if c in datos]
    if prohibidos:
        raise ValueError("la senal no lleva lote: lo calcula el riesgo")
    desconocidos = sorted(set(datos) - set(OBLIGATORIOS) - set(OPCIONALES))
    if desconocidos:
        raise ValueError(f"campos desconocidos: {', '.join(desconocidos)}")

    senal: dict[str, Any] = {
        c: _texto(datos, c) for c in ("id", "estrategia", "version", "simbolo")
    }
    lado = datos.get("lado")
    if lado not in LADOS:
        raise ValueError("lado: 'compra' o 'venta'")
    tipo = datos.get("tipo", "mercado")
    if tipo not in TIPOS:
        raise ValueError("tipo: 'mercado', 'limite' o 'stop'")
    senal.update(lado=lado, tipo=tipo)

    precio, stop, tp = (_numero(datos, c) for c in ("precio", "stop", "tp"))
    if tipo != "mercado" and precio is None:
        raise ValueError("una orden limite o stop necesita precio")
    if (
        precio is not None
        and stop is not None
        and (stop >= precio if lado == "compra" else stop <= precio)
    ):
        raise ValueError("el stop esta del lado equivocado del precio")
    if (
        precio is not None
        and tp is not None
        and (tp <= precio if lado == "compra" else tp >= precio)
    ):
        raise ValueError("el objetivo esta del lado equivocado del precio")
    senal.update(precio=precio, stop=stop, tp=tp)
    if "motivo" in datos:
        senal["motivo"] = _texto(datos, "motivo", 500)

    creada, vence = (
        _fecha(datos["creada_utc"], "creada_utc"),
        _fecha(datos["vence_utc"], "vence_utc"),
    )
    if vence <= creada:
        raise ValueError("vence_utc tiene que ser posterior a creada_utc")
    if vence - creada > VIGENCIA_MAXIMA:
        raise ValueError(
            f"la vigencia pasa de {int(VIGENCIA_MAXIMA.total_seconds() // 60)} minutos"
        )
    momento = ahora or ahora_utc()
    if creada > momento + TOLERANCIA_RELOJ:
        raise ValueError("la senal viene del futuro: revisar el reloj")
    if vence <= momento:
        raise ValueError("vencida al llegar")
    senal.update(creada_utc=creada.isoformat(), vence_utc=vence.isoformat())
    return senal


class LibroSenales:
    """El registro durable. Cada cambio de estado se guarda antes de seguir."""

    def __init__(self, ruta: str | pathlib.Path):
        self.ruta = pathlib.Path(ruta)
        self.ruta.parent.mkdir(parents=True, exist_ok=True)
        self._candado = threading.Lock()
        self._db = sqlite3.connect(
            str(self.ruta), check_same_thread=False, isolation_level=None
        )
        self._db.row_factory = sqlite3.Row
        self._db.execute("PRAGMA journal_mode=WAL")
        self._db.execute("PRAGMA synchronous=FULL")
        self._db.executescript(
            """
            CREATE TABLE IF NOT EXISTS senales (
                id TEXT PRIMARY KEY,
                estrategia TEXT NOT NULL,
                simbolo TEXT NOT NULL,
                datos TEXT NOT NULL,
                estado TEXT NOT NULL,
                motivo TEXT NOT NULL DEFAULT '',
                ticket TEXT,
                vence_utc TEXT NOT NULL,
                recibida_utc TEXT NOT NULL,
                actualizada_utc TEXT NOT NULL,
                historial TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS senales_estado ON senales(estado);
            CREATE TABLE IF NOT EXISTS sombra (
                estrategia TEXT PRIMARY KEY,
                activa INTEGER NOT NULL
            );
            """
        )

    def cerrar(self) -> None:
        self._db.close()

    # --- entrada ---------------------------------------------------------

    def recibir(self, datos: Any, ahora: datetime | None = None) -> Resultado:
        """Valida y guarda. Una senal rechazada tambien queda, con su motivo."""
        momento = ahora or ahora_utc()
        id_ = (
            datos.get("id")
            if isinstance(datos, dict) and isinstance(datos.get("id"), str)
            else None
        )
        with self._candado:
            if id_ is not None and self._fila(id_) is not None:
                return Resultado(
                    False,
                    id_,
                    RECHAZADA,
                    "repetida: ya se recibio una senal con este id",
                )
            try:
                senal = validar(datos, momento)
            except ValueError as error:
                motivo = str(error)
                if id_ is not None and id_.strip():
                    self._insertar(id_, datos, RECHAZADA, motivo, momento)
                return Resultado(False, id_, RECHAZADA, motivo)
            self._insertar(senal["id"], senal, VALIDADA, "", momento)
            return Resultado(True, senal["id"], VALIDADA)

    def _insertar(
        self, id_: str, datos: Any, estado: str, motivo: str, momento: datetime
    ) -> None:
        cuando = momento.isoformat()
        datos = datos if isinstance(datos, dict) else {}
        self._db.execute(
            "INSERT INTO senales VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            (
                id_,
                str(datos.get("estrategia", "")),
                str(datos.get("simbolo", "")),
                json.dumps(datos, ensure_ascii=False, default=str),
                estado,
                motivo,
                None,
                str(datos.get("vence_utc", cuando)),
                cuando,
                cuando,
                json.dumps(
                    [{"estado": estado, "cuando": cuando, "motivo": motivo}],
                    ensure_ascii=False,
                ),
            ),
        )

    # --- estados ---------------------------------------------------------

    def marcar(
        self,
        id_: str,
        estado: str,
        motivo: str = "",
        ticket: str | int | None = None,
        detalle: dict[str, Any] | None = None,
        ahora: datetime | None = None,
    ) -> dict[str, Any]:
        cuando = (ahora or ahora_utc()).isoformat()
        with self._candado:
            fila = self._fila(id_)
            if fila is None:
                raise KeyError(id_)
            if estado not in TRANSICIONES.get(fila["estado"], frozenset()):
                raise TransicionInvalida(
                    f"{id_}: no se pasa de {fila['estado']} a {estado}"
                )
            historial = json.loads(fila["historial"])
            paso: dict[str, Any] = {
                "estado": estado,
                "cuando": cuando,
                "motivo": motivo,
            }
            if detalle:
                paso["detalle"] = detalle
            historial.append(paso)
            self._db.execute(
                "UPDATE senales SET estado=?, motivo=?, ticket=COALESCE(?, ticket), actualizada_utc=?, historial=? WHERE id=?",
                (
                    estado,
                    motivo,
                    None if ticket is None else str(ticket),
                    cuando,
                    json.dumps(historial, ensure_ascii=False),
                    id_,
                ),
            )
            return self._como_dict(self._fila(id_))

    def _fila(self, id_: str) -> sqlite3.Row | None:
        return self._db.execute("SELECT * FROM senales WHERE id=?", (id_,)).fetchone()

    @staticmethod
    def _como_dict(fila: sqlite3.Row | None) -> dict[str, Any]:
        if fila is None:
            return {}
        salida = dict(fila)
        salida["datos"] = json.loads(salida["datos"])
        salida["historial"] = json.loads(salida["historial"])
        return salida

    def ver(self, id_: str) -> dict[str, Any] | None:
        with self._candado:
            fila = self._fila(id_)
        return self._como_dict(fila) if fila is not None else None

    def listar(
        self,
        estado: str | None = None,
        desde: datetime | None = None,
        limite: int = 200,
    ) -> list[dict[str, Any]]:
        consulta, args = "SELECT * FROM senales WHERE 1=1", []
        if estado:
            consulta += " AND estado=?"
            args.append(estado)
        if desde:
            consulta += " AND recibida_utc>=?"
            args.append(desde.astimezone(UTC).isoformat())
        consulta += " ORDER BY recibida_utc DESC LIMIT ?"
        args.append(limite)
        with self._candado:
            filas = self._db.execute(consulta, args).fetchall()
        return [self._como_dict(f) for f in filas]

    # --- mantenimiento -----------------------------------------------------

    def vencer(self, ahora: datetime | None = None) -> list[str]:
        """Las validadas que pasaron su vencimiento quedan vencidas, sin enviarse."""
        momento = ahora or ahora_utc()
        vencidas = [
            f["id"]
            for f in self.listar(VALIDADA, limite=10_000)
            if datetime.fromisoformat(f["vence_utc"]) <= momento
        ]
        for id_ in vencidas:
            self.marcar(id_, VENCIDA, "vencio antes de enviarse", ahora=momento)
        return vencidas

    def al_arrancar(self, ahora: datetime | None = None) -> dict[str, list[str]]:
        """Despues de un reinicio: nada se reenvia.

        Lo enviado sin respuesta queda INCIERTO (conciliar con MT5 antes de
        reintentar) y lo validado que vencio queda vencido.
        """
        momento = ahora or ahora_utc()
        inciertas = [f["id"] for f in self.listar(ENVIADA, limite=10_000)]
        for id_ in inciertas:
            self.marcar(
                id_,
                INCIERTA,
                "el proceso se reinicio con la orden en vuelo",
                ahora=momento,
            )
        return {"inciertas": inciertas, "vencidas": self.vencer(momento)}

    def por_conciliar(self) -> list[dict[str, Any]]:
        return self.listar(INCIERTA, limite=10_000)

    # --- interruptor de sombra por estrategia ------------------------------

    def poner_en_sombra(self, estrategia: str, activa: bool = True) -> None:
        with self._candado:
            self._db.execute(
                "INSERT INTO sombra VALUES (?, ?) ON CONFLICT(estrategia) DO UPDATE SET activa=excluded.activa",
                (estrategia, int(activa)),
            )

    def en_sombra(self, estrategia: str) -> bool:
        with self._candado:
            fila = self._db.execute(
                "SELECT activa FROM sombra WHERE estrategia=?", (estrategia,)
            ).fetchone()
        return bool(fila and fila["activa"])
