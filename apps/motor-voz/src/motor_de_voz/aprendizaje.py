"""Estado de Modo Aprendizaje para una sesión del agente.

No importa LiveKit a propósito: recibe el payload RPC como texto y agrega una
instrucción a cualquier mensaje que exponga una lista ``content``.
"""

from __future__ import annotations

import json
from typing import Any


INSTRUCCION_MODO_APRENDIZAJE = (
    "MODO APRENDIZAJE ACTIVO. Cargá la habilidad modo_aprendizaje antes de "
    "responder y seguí ese procedimiento mientras la persona enseña su estrategia."
)


class ModoAprendizaje:
    def __init__(self) -> None:
        self._activo = False

    @property
    def activo(self) -> bool:
        return self._activo

    def recibir(self, payload: str) -> str:
        try:
            datos = json.loads(payload)
        except json.JSONDecodeError as error:
            raise ValueError("Payload de Modo Aprendizaje inválido.") from error
        if not isinstance(datos, dict) or not isinstance(datos.get("modo_aprendizaje"), bool):
            raise ValueError("Falta modo_aprendizaje como booleano.")
        self._activo = datos["modo_aprendizaje"]
        return json.dumps({"ok": True, "modo_aprendizaje": self._activo})

    def inyectar_en(self, mensaje: Any) -> None:
        if not self._activo:
            return
        contenido = getattr(mensaje, "content", None)
        if isinstance(contenido, list):
            contenido.append(INSTRUCCION_MODO_APRENDIZAJE)
