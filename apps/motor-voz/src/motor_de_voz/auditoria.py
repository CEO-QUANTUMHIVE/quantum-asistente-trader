"""La charla completa en un archivo local, para auditar lo que dijo e hizo el asistente.

Pedido de Sergio (20/12/2026), para las pruebas: poder revisar despues que
dijo el asistente y que herramientas llamo, con que datos y que le contestaron.
Se prende con QH_GUARDAR_CHARLA=1 en el .env de la PC; apagado no escribe nada.

Un archivo JSONL por sesion en %LOCALAPPDATA%/QuantumTrader/charlas/ (o
QH_CARPETA_CHARLAS). Queda en la PC, no sube a ningun lado. Puede tener datos
de la cuenta: no compartirlo sin mirarlo.
"""

from __future__ import annotations

import json
import os
import pathlib
import threading
from datetime import UTC, datetime
from typing import Any

MAX_TEXTO = 4000


def activa(env: dict[str, str] | None = None) -> bool:
    entorno = os.environ if env is None else env
    return (entorno.get("QH_GUARDAR_CHARLA") or "").strip().lower() in ("1", "si", "true", "on")


def carpeta(env: dict[str, str] | None = None) -> pathlib.Path:
    entorno = os.environ if env is None else env
    explicita = (entorno.get("QH_CARPETA_CHARLAS") or "").strip()
    if explicita:
        return pathlib.Path(explicita)
    base = (entorno.get("LOCALAPPDATA") or "").strip()
    raiz = pathlib.Path(base) / "QuantumTrader" if base else pathlib.Path.home() / ".quantum-trader"
    return raiz / "charlas"


def _corto(valor: Any) -> str:
    texto = valor if isinstance(valor, str) else json.dumps(valor, ensure_ascii=False, default=str)
    return texto if len(texto) <= MAX_TEXTO else texto[:MAX_TEXTO] + f"... (+{len(texto) - MAX_TEXTO})"


class Auditoria:
    def __init__(self, ruta: pathlib.Path):
        self.ruta = ruta
        ruta.parent.mkdir(parents=True, exist_ok=True)
        self._cerrojo = threading.Lock()

    @classmethod
    def nueva(cls, env: dict[str, str] | None = None, ahora: datetime | None = None) -> Auditoria | None:
        if not activa(env):
            return None
        momento = (ahora or datetime.now(UTC)).strftime("%Y-%m-%d_%H%M%S")
        return cls(carpeta(env) / f"charla_{momento}.jsonl")

    def anotar(self, tipo: str, **datos: Any) -> None:
        fila = {"cuando": datetime.now(UTC).isoformat(timespec="seconds"), "tipo": tipo,
                **{k: _corto(v) for k, v in datos.items()}}
        try:
            with self._cerrojo, self.ruta.open("a", encoding="utf-8") as f:
                f.write(json.dumps(fila, ensure_ascii=False) + "\n")
        except OSError:
            pass  # auditar nunca rompe la charla

    def mensaje(self, ev: Any) -> None:
        item = getattr(ev, "item", ev)
        rol = getattr(item, "role", None)
        texto = getattr(item, "text_content", None) or str(getattr(item, "content", "") or "")
        if rol and texto.strip():
            self.anotar("mensaje", rol=str(rol), texto=texto)

    def error(self, ev: Any) -> None:
        self.anotar("error", origen=type(getattr(ev, "source", None)).__name__, detalle=_texto_error(ev))

    def herramientas(self, ev: Any) -> None:
        llamadas = list(getattr(ev, "function_calls", None) or [])
        salidas = list(getattr(ev, "function_call_outputs", None) or [])
        for i, llamada in enumerate(llamadas):
            salida = salidas[i] if i < len(salidas) else None
            self.anotar(
                "herramienta",
                nombre=getattr(llamada, "name", "?"),
                argumentos=getattr(llamada, "arguments", ""),
                respuesta=getattr(salida, "output", "") if salida is not None else "",
                error=bool(getattr(salida, "is_error", False)) if salida is not None else False,
            )


def _texto_error(ev: Any) -> str:
    error = getattr(ev, "error", ev)
    return str(getattr(error, "message", None) or error)


def enganchar(session: Any, env: dict[str, str] | None = None) -> Auditoria | None:
    """Conecta la auditoria a los eventos de la sesion de livekit, si esta prendida."""
    a = Auditoria.nueva(env)
    if a is None:
        return None
    session.on("conversation_item_added", a.mensaje)
    session.on("function_tools_executed", a.herramientas)
    session.on("error", a.error)
    # Las llamadas que el proveedor rechaza (esquema, nombre inventado) no
    # llegan a ejecutarse: se anotan desde llamada_rechazada.
    from motor_de_voz import llamada_rechazada

    llamada_rechazada.OYENTES.append(lambda intento, detalle: a.anotar("rechazo", intento=intento, detalle=detalle))
    a.anotar("inicio", archivo=str(a.ruta))
    return a
