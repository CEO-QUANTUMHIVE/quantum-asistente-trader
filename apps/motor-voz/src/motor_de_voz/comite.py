"""El comite: dos cerebros (Anthropic y OpenAI) que analizan lo mismo por separado.

Pedido de Sergio (19/12/2026): que la IA que opera plata real no sea una sola,
sino dos de las mejores, que analicen juntas. El agente de voz sigue siendo el
que conversa y usa las herramientas; antes de operar le pasa al comite los
datos que leyo (velas, indicadores, la estrategia activa) y los dos cerebros
dan su veredicto cada uno por su lado, sin ver el del otro. Solo hay consenso
si los dos dicen lo mismo (comprar o vender); cualquier otra cosa es esperar.

Las claves son las de siempre: ``ANTHROPIC_API_KEY`` y ``OPENAI_API_KEY``. Los
modelos se eligen con ``COMITE_ANTHROPIC_MODELO`` y ``COMITE_OPENAI_MODELO``.
El de OpenAI no tiene valor por defecto a proposito: que lo elija quien paga.

Con ``COMITE_OBLIGATORIO=1``, ``trader_confirmar_orden`` no manda una orden
que no tenga consenso reciente del comite para ese simbolo y ese lado.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import time
from dataclasses import dataclass, field
from typing import Any

logger = logging.getLogger("motor-voz.comite")

MODELO_ANTHROPIC_DEFECTO = "claude-opus-5-5"
# Lo que dura un consenso para habilitar una orden: el precio se mueve.
VIGENCIA_CONSENSO_S = 10 * 60

ESQUEMA_VEREDICTO: dict[str, Any] = {
    "type": "object",
    "properties": {
        "decision": {"type": "string", "enum": ["comprar", "vender", "esperar"]},
        "confianza": {"type": "number", "description": "0 a 1"},
        "entrada": {"type": ["number", "null"]},
        "stop": {"type": ["number", "null"]},
        "objetivo": {"type": ["number", "null"]},
        "razones": {"type": "array", "items": {"type": "string"}},
        "contra": {
            "type": "array",
            "items": {"type": "string"},
            "description": "Lo que haria fallar la operacion",
        },
    },
    "required": ["decision", "confianza", "entrada", "stop", "objetivo", "razones", "contra"],
    "additionalProperties": False,
}

INSTRUCCIONES = """Sos uno de dos analistas independientes de un comite de trading que \
opera dinero real. Recibis los datos de mercado que leyo el asistente y la estrategia \
activa del trader. Decidi solo con esos datos: si falta algo para decidir, la respuesta \
es esperar. No inventes precios: entrada, stop y objetivo salen de los datos o van en \
null. Opera solo si la estrategia del trader lo permite con lo que ves. Decí en "contra" \
lo que haria fallar la operacion. Respondé en español."""


@dataclass
class Veredicto:
    cerebro: str
    modelo: str
    decision: str = "esperar"
    confianza: float = 0.0
    entrada: float | None = None
    stop: float | None = None
    objetivo: float | None = None
    razones: list[str] = field(default_factory=list)
    contra: list[str] = field(default_factory=list)
    error: str | None = None

    @classmethod
    def de_json(cls, cerebro: str, modelo: str, texto: str) -> Veredicto:
        datos = json.loads(texto)
        decision = datos.get("decision")
        if decision not in ("comprar", "vender", "esperar"):
            raise ValueError(f"decision invalida: {decision!r}")
        return cls(
            cerebro=cerebro,
            modelo=modelo,
            decision=decision,
            confianza=max(0.0, min(1.0, float(datos.get("confianza") or 0))),
            entrada=datos.get("entrada"),
            stop=datos.get("stop"),
            objetivo=datos.get("objetivo"),
            razones=[str(r) for r in datos.get("razones") or []],
            contra=[str(r) for r in datos.get("contra") or []],
        )

    @classmethod
    def fallido(cls, cerebro: str, modelo: str, motivo: str) -> Veredicto:
        return cls(cerebro=cerebro, modelo=modelo, error=motivo)

    def como_dict(self) -> dict[str, Any]:
        return {k: v for k, v in self.__dict__.items() if v not in (None, [])}


def _mensaje(simbolo: str, contexto: str) -> str:
    return f"Simbolo: {simbolo}\n\nDatos y estrategia:\n{contexto}"


async def _anthropic(simbolo: str, contexto: str, modelo: str) -> Veredicto:
    from anthropic import AsyncAnthropic

    async with AsyncAnthropic() as cliente:
        respuesta = await cliente.beta.messages.create(
            model=modelo,
            max_tokens=16000,
            system=INSTRUCCIONES,
            messages=[{"role": "user", "content": _mensaje(simbolo, contexto)}],
            output_config={
                "effort": "high",
                "format": {"type": "json_schema", "schema": ESQUEMA_VEREDICTO},
            },
            # Si un filtro de seguridad rechaza el pedido, la API lo reintenta
            # con otro modelo adentro de la misma llamada.
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
        )
    if respuesta.stop_reason == "refusal":
        return Veredicto.fallido("anthropic", modelo, "el modelo no quiso analizar este pedido")
    texto = next((b.text for b in respuesta.content if b.type == "text"), None)
    if texto is None:
        return Veredicto.fallido("anthropic", modelo, f"sin respuesta ({respuesta.stop_reason})")
    return Veredicto.de_json("anthropic", respuesta.model, texto)


async def _openai(simbolo: str, contexto: str, modelo: str) -> Veredicto:
    from openai import AsyncOpenAI

    async with AsyncOpenAI() as cliente:
        respuesta = await cliente.chat.completions.create(
            model=modelo,
            messages=[
                {"role": "system", "content": INSTRUCCIONES},
                {"role": "user", "content": _mensaje(simbolo, contexto)},
            ],
            response_format={
                "type": "json_schema",
                "json_schema": {"name": "veredicto", "schema": ESQUEMA_VEREDICTO, "strict": True},
            },
        )
    texto = respuesta.choices[0].message.content if respuesta.choices else None
    if not texto:
        return Veredicto.fallido("openai", modelo, "sin respuesta")
    return Veredicto.de_json("openai", respuesta.model or modelo, texto)


async def _seguro(cerebro: str, modelo: str, tarea: Any) -> Veredicto:
    try:
        return await tarea
    except Exception as error:  # noqa: BLE001 - un cerebro caido no tira el comite
        logger.warning("comite | %s fallo: %s", cerebro, error)
        return Veredicto.fallido(cerebro, modelo, str(error)[:300])


def consenso(veredictos: list[Veredicto]) -> dict[str, Any]:
    """Solo hay consenso si todos los cerebros respondieron y dicen lo mismo."""
    validos = [v for v in veredictos if v.error is None]
    decisiones = {v.decision for v in validos}
    if len(validos) < len(veredictos) or len(validos) < 2:
        return {"hay": False, "decision": "esperar", "motivo": "no respondieron los dos cerebros"}
    if decisiones == {"comprar"} or decisiones == {"vender"}:
        return {"hay": True, "decision": decisiones.pop()}
    if decisiones == {"esperar"}:
        return {"hay": True, "decision": "esperar"}
    return {"hay": False, "decision": "esperar", "motivo": "los cerebros no coinciden"}


class Comite:
    def __init__(self, env: dict[str, str] | None = None) -> None:
        self.env = os.environ if env is None else env
        # simbolo -> (lado, momento) del ultimo consenso para operar
        self._consensos: dict[str, tuple[str, float]] = {}

    @property
    def obligatorio(self) -> bool:
        return (self.env.get("COMITE_OBLIGATORIO") or "").strip() in {"1", "true", "si"}

    @property
    def encendido(self) -> bool:
        """Con las dos claves y el modelo de OpenAI, o si es obligatorio (y entonces avisa)."""
        c = self.configuracion()
        return self.obligatorio or bool(c["clave_anthropic"] and c["clave_openai"] and c["openai"])

    def configuracion(self) -> dict[str, Any]:
        return {
            "anthropic": (self.env.get("COMITE_ANTHROPIC_MODELO") or MODELO_ANTHROPIC_DEFECTO).strip(),
            "openai": (self.env.get("COMITE_OPENAI_MODELO") or "").strip(),
            "clave_anthropic": bool((self.env.get("ANTHROPIC_API_KEY") or "").strip()),
            "clave_openai": bool((self.env.get("OPENAI_API_KEY") or "").strip()),
        }

    async def deliberar(self, simbolo: str, contexto: str, cerebros: dict[str, Any] | None = None) -> dict[str, Any]:
        """Corre los dos cerebros a la vez y devuelve los dos veredictos y el consenso.

        `cerebros` reemplaza las llamadas reales en los tests.
        """
        conf = self.configuracion()
        llamadas = cerebros or {"anthropic": _anthropic, "openai": _openai}
        tareas = []
        for nombre in ("anthropic", "openai"):
            modelo = conf[nombre]
            if not cerebros and not conf[f"clave_{nombre}"]:
                tareas.append(asyncio.sleep(0, Veredicto.fallido(nombre, modelo, f"falta la clave de {nombre}")))
            elif not modelo:
                tareas.append(asyncio.sleep(0, Veredicto.fallido(nombre, modelo, "falta COMITE_OPENAI_MODELO")))
            else:
                tareas.append(_seguro(nombre, modelo, llamadas[nombre](simbolo, contexto, modelo)))
        veredictos: list[Veredicto] = list(await asyncio.gather(*tareas))
        resultado = consenso(veredictos)
        if resultado["hay"] and resultado["decision"] in ("comprar", "vender"):
            self._consensos[simbolo.strip().upper()] = (
                "compra" if resultado["decision"] == "comprar" else "venta",
                time.monotonic(),
            )
        return {
            "simbolo": simbolo,
            "consenso": resultado,
            "veredictos": [v.como_dict() for v in veredictos],
            "obligatorio": self.obligatorio,
        }

    def habilita(self, simbolo: str, lado: str, ahora: float | None = None) -> str | None:
        """None si la orden puede salir; si no, el motivo. Solo mira con COMITE_OBLIGATORIO."""
        if not self.obligatorio:
            return None
        registro = self._consensos.get(simbolo.strip().upper())
        momento = time.monotonic() if ahora is None else ahora
        if registro is None or momento - registro[1] > VIGENCIA_CONSENSO_S:
            return f"el comite no dio consenso para {simbolo} en los ultimos 10 minutos"
        if registro[0] != lado:
            return f"el consenso del comite para {simbolo} fue {registro[0]}, no {lado}"
        return None
