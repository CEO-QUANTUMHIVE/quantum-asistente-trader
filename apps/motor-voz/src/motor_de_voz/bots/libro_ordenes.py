"""El libro de senales enchufado a las ordenes del asistente.

El camino de una orden queda asi (pedido de Sergio, 19/12/2026: que opere solo,
frenado por los limites de la estrategia de cada trader):

1. ``trader_preparar_orden``: Electron la valida y la mide contra los limites de
   la estrategia activa. Con eso se arma la senal y se guarda en el libro.
2. ``trader_confirmar_orden``: ``modo_sombra.procesar`` decide. Si la estrategia
   esta en sombra, se registra lo que habria hecho y no sale nada. Si no, se
   marca ENVIADA en disco y recien ahi se le pide a Electron que la mande
   (Electron vuelve a medir los limites y el guardian antes de enviar).
3. Sin respuesta clara queda INCIERTA y no se reenvia: se concilia contra MT5.

Este modulo no conoce LiveKit: arma la senal y lee la respuesta, para poder
probarlo sin el motor de voz.
"""

from __future__ import annotations

import json
import os
import pathlib
from datetime import datetime, timedelta
from typing import Any

from motor_de_voz.bots.libro_senales import LibroSenales, ahora_utc

# La senal vale lo mismo que tarda una persona en mirar la orden. El libro
# no acepta mas de 15 minutos.
VIGENCIA_ORDEN = timedelta(minutes=10)
ESTRATEGIA_SIN_NOMBRE = "manual"


def ruta_libro(env: dict[str, str] | None = None) -> pathlib.Path:
    """Donde vive el SQLite: en la PC de quien opera, fuera del repo."""
    entorno = os.environ if env is None else env
    explicita = (entorno.get("QH_LIBRO_SENALES") or "").strip()
    if explicita:
        return pathlib.Path(explicita)
    base = (entorno.get("LOCALAPPDATA") or "").strip()
    carpeta = pathlib.Path(base) / "QuantumTrader" if base else pathlib.Path.home() / ".quantum-trader"
    return carpeta / "libro-senales.sqlite"


def _json(texto: str) -> Any:
    try:
        return json.loads(texto)
    except (TypeError, ValueError):
        return None


def senal_de_preparada(respuesta: str, ahora: datetime | None = None) -> dict[str, Any] | None:
    """La senal de una orden que Electron devolvio preparada, o None si no hay orden."""
    datos = _json(respuesta)
    if not isinstance(datos, dict) or not isinstance(datos.get("id"), str):
        return None
    momento = ahora or ahora_utc()
    limites = datos.get("limites") if isinstance(datos.get("limites"), dict) else {}
    estrategia = limites.get("estrategia") or ESTRATEGIA_SIN_NOMBRE
    senal: dict[str, Any] = {
        "id": datos["id"],
        "estrategia": str(estrategia),
        "version": "1",
        "simbolo": str(datos.get("simbolo", "")),
        "lado": datos.get("lado"),
        "tipo": datos.get("tipo", "mercado"),
        "creada_utc": momento.isoformat(),
        "vence_utc": (momento + VIGENCIA_ORDEN).isoformat(),
    }
    for origen, destino in (("precio", "precio"), ("stopLoss", "stop"), ("takeProfit", "tp")):
        if isinstance(datos.get(origen), (int, float)):
            senal[destino] = datos[origen]
    return senal


def leer_envio(respuesta: str) -> dict[str, Any]:
    """Traduce lo que contesto Electron al formato de ``modo_sombra.Enviar``.

    Levanta ``RuntimeError`` cuando no se puede saber si la orden salio: un
    error de RPC, un timeout o una respuesta sin forma. Eso la deja INCIERTA,
    que es lo honesto: puede haber salido.
    """
    datos = _json(respuesta)
    if not isinstance(datos, dict):
        raise RuntimeError("respuesta sin formato")
    if datos.get("estado") == "bloqueada_por_estrategia":
        motivos = datos.get("violaciones") or []
        return {"ok": False, "mensaje": "bloqueada por la estrategia: " + " ".join(map(str, motivos))}
    if datos.get("ok") is False and datos.get("tipo") in {"RPC_TIMEOUT", "RPC_ERROR"}:
        raise RuntimeError(f"{datos.get('tipo')}: {datos.get('mensaje', '')}")
    if "ejecutada" in datos:
        detalle = datos.get("detalle") if isinstance(datos.get("detalle"), dict) else {}
        resultado = detalle.get("resultado") if isinstance(detalle.get("resultado"), dict) else {}
        ticket = resultado.get("order") or resultado.get("deal")
        if datos["ejecutada"]:
            return {"ok": True, "ticket": str(ticket) if ticket else None, "mensaje": "ejecutada"}
        return {"ok": False, "mensaje": f"MT5 no la ejecuto (retcode {datos.get('retcode')})"}
    raise RuntimeError("respuesta sin estado de ejecucion")


class LibroOrdenes:
    """Abre el libro una vez por proceso y lo pone al dia al arrancar."""

    def __init__(self, ruta: pathlib.Path | None = None) -> None:
        self._ruta = ruta
        self._libro: LibroSenales | None = None
        self.al_arrancar: dict[str, list[str]] = {}

    @property
    def libro(self) -> LibroSenales:
        if self._libro is None:
            self._libro = LibroSenales(self._ruta or ruta_libro())
            # Lo que quedo enviado sin respuesta en la corrida anterior pasa a
            # incierta, y lo vencido a vencida. Nada se reenvia solo.
            self.al_arrancar = self._libro.al_arrancar()
        return self._libro
