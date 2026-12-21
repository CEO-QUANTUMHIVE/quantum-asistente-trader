"""Estado de Modo Aprendizaje para una sesión del agente.

No importa LiveKit a propósito: recibe el payload RPC como texto y agrega una
instrucción a cualquier mensaje que exponga una lista ``content``.
"""

from __future__ import annotations

import json
from typing import Any


INSTRUCCION_MODO_APRENDIZAJE = (
    "MODO APRENDIZAJE ACTIVO. Cargá la habilidad modo_aprendizaje antes de "
    "responder y seguí ese procedimiento mientras la persona enseña su estrategia. "
    "Con este modo prendido, lo que la persona cuente de sí misma se guarda en tu "
    "memoria y podés usar trader_recordar y trader_guardar_estrategia. "
    "También ves la pantalla compartida: usala para entender lo que la persona "
    "dibuja o señala (líneas, zonas, patrones, flechas). Los números (precios, "
    "niveles, valores de indicadores) sacalos siempre de las herramientas de MT5 "
    "y TradingView, nunca de la imagen."
)

# Diseno de Sergio (19/12/2026): la vision va unida al boton Aprender.
# Prendido = modo ensenanza: modelo con vision y captura de pantalla en cada
# turno, para leer lo que se dibuja. Apagado = modelo comun, sin capturas: todo
# sale de los datos de MT5 y TradingView. Corrige de paso que la vision
# inventara precios leyendolos mal de la imagen.


def usa_vision(aprendiendo: bool) -> bool:
    """Si este turno va con captura de pantalla y modelo de vision."""
    return aprendiendo

# Regla de producto (Sergio, 2026-12-18): "con el boton de Aprender guarda en
# la memoria y sin el boton no guarda". Antes era al reves: sin el boton se
# aprendia de cada mensaje y con el boton no. La bitacora de trading (numeros
# de cada operacion, anotaciones y emociones) NO es memoria: se guarda siempre.
MEMORIA_APAGADA = (
    "La memoria esta apagada: solo se guarda con el boton Ver y aprender prendido. "
    "Decile a la persona que lo prenda si quiere que lo recuerdes."
)


def que_guardar(rol: str, aprendiendo: bool) -> tuple[bool, bool]:
    """(aprender un recuerdo, sumarlo a la charla de la sesion) para un mensaje.

    La charla (usuario y agente) entra siempre a la transcripcion de la
    sesion, con o sin el boton: de ahi salen los temas (`episodios.py`). No se
    guarda cruda en ningun lado: pedido de Sergio, 18/12/2026, "que no guarde
    toda la charla entera, sino un contexto de lo que vamos hablando".

    Lo que depende del boton es aprender: sin el, ningun recuerdo nuevo. Con
    el, se aprende solo de lo que dice el usuario: lo que dijo el agente no es
    fuente (ver recuerdos.py).
    """
    return (aprendiendo and rol == "user", rol in {"user", "assistant"})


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
