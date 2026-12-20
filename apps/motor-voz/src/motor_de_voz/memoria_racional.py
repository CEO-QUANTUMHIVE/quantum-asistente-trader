"""Cablea los recuerdos (`recuerdos.py`) con Neon, el modelo de vectores y Groq.

El filtro usa un modelo distinto del que conversa (`MEMORIA_LLM_MODEL`, por
defecto `openai/gpt-oss-20b`): Groq cuenta los limites por modelo, asi el
filtro no le come cupo a la charla.
"""

from __future__ import annotations

import asyncio
import logging
import os
from typing import Any

from motor_de_voz import recuerdos
from motor_de_voz.memoria import Memoria
from motor_de_voz.vectores import Vectorizador

logger = logging.getLogger("motor-de-voz.memoria-racional")

URL_GROQ = "https://api.groq.com/openai/v1"


class GuardadoEnNeon:
    """Lo que `Aprendiz` necesita para escribir, sobre `Memoria` (sincronica) en hilos."""

    def __init__(self, mem: Memoria, agente_id: int) -> None:
        self._mem = mem
        self._agente_id = agente_id

    async def agregar(self, categoria: str, texto: str, evidencia: str, vector: list[float]) -> int:
        return await asyncio.to_thread(self._mem.agregar_recuerdo, self._agente_id, categoria, texto, evidencia, vector)

    async def confirmar(self, id_: int) -> None:
        await asyncio.to_thread(self._mem.confirmar_recuerdo, id_)

    async def reemplazar(self, id_viejo: int, categoria: str, texto: str, evidencia: str, vector: list[float]) -> int:
        return await asyncio.to_thread(
            self._mem.reemplazar_recuerdo, id_viejo, self._agente_id, categoria, texto, evidencia, vector
        )


def preguntador_groq(api_key: str, modelo: str | None = None) -> Any:
    from openai import AsyncOpenAI

    cliente = AsyncOpenAI(api_key=api_key, base_url=URL_GROQ, timeout=20.0, max_retries=1)
    modelo = modelo or os.environ.get("MEMORIA_LLM_MODEL", "openai/gpt-oss-20b")

    async def preguntar(mensajes: list[dict[str, str]]) -> str:
        extra: dict[str, Any] = {}
        if modelo.startswith("openai/gpt-oss"):
            extra["reasoning_effort"] = "low"
        respuesta = await cliente.chat.completions.create(
            model=modelo,
            messages=mensajes,  # type: ignore[arg-type]
            temperature=0,
            max_tokens=600,
            response_format={"type": "json_object"},
            **extra,
        )
        return respuesta.choices[0].message.content or ""

    return preguntar


def armar(
    mem: Memoria,
    agente_id: int,
    filas: list[dict[str, Any]],
    vectorizador: Vectorizador,
    groq_api_key: str,
) -> tuple[recuerdos.Banco, recuerdos.Aprendiz]:
    """Arma el banco con los recuerdos ya leidos (`cargar_contexto`) y el aprendiz.

    No toca la red: los recuerdos vienen en la misma conexion que el resto del
    contexto, asi el saludo no espera una ida y vuelta mas a Neon.
    """
    banco = recuerdos.Banco(
        [recuerdos.Recuerdo(f["id"], f["categoria"], f["texto"], f["confirmaciones"], f["vector"]) for f in filas]
    )
    aprendiz = recuerdos.Aprendiz(
        banco,
        vectorizar=vectorizador.vector,
        preguntar=preguntador_groq(groq_api_key),
        guardar=GuardadoEnNeon(mem, agente_id),
    )
    return banco, aprendiz


ESTRATEGIAS_EN_PROMPT = 8
CARACTERES_ESTRATEGIA = 240


def bloque_estrategias(estrategias: list[dict[str, Any]]) -> str:
    """Las estrategias que enseno la persona, con tope de cantidad y de largo.

    Antes iban todas enteras, sin tope (prueba de la 0.7.1). Las demas se
    nombran, y el detalle sale de trader_consultar_memoria o trader_perfil.
    """
    if not estrategias:
        return ""
    lineas = []
    for e in estrategias[:ESTRATEGIAS_EN_PROMPT]:
        desc = str(e.get("descripcion") or "")
        if len(desc) > CARACTERES_ESTRATEGIA:
            desc = desc[:CARACTERES_ESTRATEGIA] + "…"
        lineas.append(f"- {e.get('nombre')}: {desc}")
    resto = [str(e.get("nombre")) for e in estrategias[ESTRATEGIAS_EN_PROMPT:]]
    if resto:
        lineas.append(f"- Tambien: {', '.join(resto[:30])} (detalle con trader_consultar_memoria).")
    return (
        "\n\n## Estrategias que te enseno este usuario (memoria persistente):\n" + "\n".join(lineas)
        + "\nSi te preguntan por una estrategia, antes de decir que no existe buscala con trader_perfil, "
        "trader_consultar_memoria o trader_fabrica estado, y mira los temas de charlas anteriores."
    )
