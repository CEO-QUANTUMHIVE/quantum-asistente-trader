"""La memoria que aprende: decide que vale la pena recordar del usuario.

Antes la memoria era un volcado: se guardaba cada mensaje y al abrir la
sesion se cargaban los ultimos 20 en el contexto. Con eso volvia todo, la
basura incluida. El 2026-12-14 el agente invento una cuenta de MT5 entera y esa
respuesta quedo en el historial que se recargaba en cada sesion.

Ahora hay recuerdos: frases cortas sobre la persona, cada una con su vector,
su categoria y cuantas veces se confirmo. Las reglas que la hacen "racional":

- Se aprende SOLO de lo que dice el usuario. Lo que dijo el agente se usa para
  entender el contexto, nunca como fuente: si invento algo, no se guarda.
- Nunca se guarda un numero del momento (saldo, precio, ticket, profit). Eso
  se consulta a MT5 cada vez. `interpretar` lo rechaza aunque el modelo lo
  proponga.
- Las estrategias no entran aca: van por su tabla (trader_guardar_estrategia).
- Solo se aprende con el boton Aprender prendido; sin el boton no entra
  ningun recuerdo nuevo, aunque la charla se siga registrando (ver
  `aprendizaje.que_guardar`).
- Lo nuevo que contradice algo viejo lo reemplaza, y lo viejo queda vencido
  (no se borra). Lo que repite algo ya sabido lo confirma, no lo duplica.

Este modulo no importa livekit ni psycopg: las piezas con red (LLM, Neon,
modelo de vectores) se inyectan, asi se prueba sin nada real.
"""

from __future__ import annotations

import asyncio
import json
import logging
import math
import re
import unicodedata
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any

logger = logging.getLogger("motor-de-voz.recuerdos")

CATEGORIAS = ("perfil", "preferencia", "habito", "error_reconocido")

# Mas parecido que esto a un recuerdo vivo es el mismo recuerdo dicho de otra
# forma: se confirma en vez de duplicarse.
UMBRAL_MISMO = 0.90
# Menos parecido que esto no tiene que ver con lo que se pregunta.
UMBRAL_RELACIONADO = 0.45
# Lo que suma cada palabra compartida (hasta dos). El modelo de vectores es
# chico y solo encontraba 11 de 26 preguntas reales; con esto, 14, y trae algun recuerdo de mas (13 contra 10).
PUNTOS_POR_PALABRA = 0.12
# Cuantos recuerdos van fijos en el prompt al arrancar. Con 40 delante, qwen3.6
# uso el que correspondia en 20 de 26 preguntas; con la busqueda sola, en 17
# (medido el 2026-12-18). Cuestan unos 400 tokens y no demoran la respuesta. La
# busqueda por turno queda para quien junta mas de 40.
FIJOS_EN_PROMPT = 40
# Mensajes mas cortos que esto ("si", "dale", "ahora ves?") no dicen nada de
# la persona: no se gasta un pedido al modelo en ellos.
PALABRAS_MINIMAS = 4

# Un numero de 4 cifras o mas, o con decimales: precios, saldos, tickets,
# profits. "Opero de 9 a 11" pasa; "el saldo es 101.461" no.
NUMERO_DEL_MOMENTO = re.compile(r"\d[\d.,]{3,}|\d+[.,]\d+")


@dataclass
class Recuerdo:
    id: int
    categoria: str
    texto: str
    confirmaciones: int
    vector: list[float] = field(repr=False)


@dataclass(frozen=True)
class Accion:
    """Lo que el filtro decidio hacer con un mensaje."""

    tipo: str  # "nuevo" | "confirma" | "reemplaza"
    categoria: str = ""
    texto: str = ""
    id: int | None = None


def vale_la_pena(texto: str) -> bool:
    return len(texto.split()) >= PALABRAS_MINIMAS


def _coseno(a: list[float], b: list[float]) -> float:
    num = sum(x * y for x, y in zip(a, b))
    den = math.sqrt(sum(x * x for x in a)) * math.sqrt(sum(y * y for y in b))
    return num / den if den else 0.0


_PALABRAS_VACIAS = frozenset(
    "algo aunque cada como cuando cuanto cuanta cual desde despues donde ella ellos entonces entre esta este estan "
    "estas estos estoy hace hacer hacia hasta hago igual luego mucho mucha muchos muchas nada para pero poco "
    "porque pues quiero siempre sobre solo suele tambien tanto tanta tantos tengo tiene todo toda todos usuario "
    "prefiere reconoce".split()
)


def _raices(texto: str) -> set[str]:
    """Las palabras con contenido, sin acentos y cortadas a 5 letras.

    El corte junta "operacion" con "operaciones" sin cargar un diccionario.
    """
    # "BollingerRebote" o "PropiaCruce" son dos palabras: se separan antes de bajar a minusculas.
    separado = re.sub(r"(?<=[a-z])(?=[A-Z])|(?<=[A-Za-z])(?=[0-9])|(?<=[0-9])(?=[A-Za-z])", " ", texto)
    plano = unicodedata.normalize("NFKD", separado.lower()).encode("ascii", "ignore").decode("ascii")
    return {p[:5] for p in re.findall(r"[a-z0-9]{4,}", plano) if p not in _PALABRAS_VACIAS}


class Banco:
    """Los recuerdos vivos de un usuario, en memoria del proceso.

    Se cargan una vez al abrir la sesion y la busqueda es local: comparar un
    vector contra unos cientos es instantaneo, y asi cada turno no suma una
    ida y vuelta a Neon.
    """

    def __init__(self, recuerdos: list[Recuerdo] | None = None) -> None:
        self._vivos: dict[int, Recuerdo] = {r.id: r for r in recuerdos or []}

    def __len__(self) -> int:
        return len(self._vivos)

    def todos(self) -> list[Recuerdo]:
        return list(self._vivos.values())

    def fijos(self, n: int = FIJOS_EN_PROMPT) -> list[Recuerdo]:
        """Los mas confirmados primero; a igual confirmacion, el mas nuevo."""
        return sorted(self._vivos.values(), key=lambda r: (-r.confirmaciones, -r.id))[:n]

    def parecidos(self, vector: list[float], k: int = 5, minimo: float = UMBRAL_RELACIONADO) -> list[tuple[Recuerdo, float]]:
        puntajes = [(r, _coseno(vector, r.vector)) for r in self._vivos.values()]
        puntajes = [p for p in puntajes if p[1] >= minimo]
        return sorted(puntajes, key=lambda p: -p[1])[:k]

    def relacionados(self, texto: str, vector: list[float], k: int = 5) -> list[tuple[Recuerdo, float]]:
        """Los que tienen que ver con un mensaje: parecido del vector mas palabras en comun.

        Solo para buscar en la charla. `parecidos` sigue siendo el vector puro,
        que es lo que decide si dos recuerdos son el mismo.
        """
        raices = {r.id: _raices(r.texto) for r in self._vivos.values()}
        # Una palabra que esta en muchos recuerdos ("opera") no distingue ninguno.
        tope = max(2, len(raices) // 5)
        del_mensaje = {p for p in _raices(texto) if sum(p in rs for rs in raices.values()) <= tope}
        puntajes = [
            (r, parecido + PUNTOS_POR_PALABRA * min(2, len(del_mensaje & raices[r.id])))
            for r, parecido in self.parecidos(vector, k=len(raices), minimo=-1.0)
        ]
        return sorted((p for p in puntajes if p[1] >= UMBRAL_RELACIONADO), key=lambda p: -p[1])[:k]

    def agregar(self, recuerdo: Recuerdo) -> None:
        self._vivos[recuerdo.id] = recuerdo

    def confirmar(self, id_: int) -> None:
        if id_ in self._vivos:
            self._vivos[id_].confirmaciones += 1

    def vencer(self, id_: int) -> None:
        self._vivos.pop(id_, None)


def bloque_para_prompt(recuerdos: list[Recuerdo]) -> str:
    """El bloque de memoria del prompt. Va aunque todavia no haya recuerdos.

    La primera linea existe porque el 2026-12-16 el agente preguntaba "¿te lo
    guardo como tu perfil?" despues de cada dato: no sabia que se guarda solo.
    """
    bloque = (
        "\n\n## Tu memoria de este usuario\n"
        "Lo que el usuario cuenta de sí mismo (cómo opera, qué prefiere, errores "
        "que reconoce) se guarda en tu memoria SOLO mientras el botón Ver y aprender "
        "está prendido, y ahí se guarda solo: no preguntes si lo anotás. Con "
        "Ver y aprender apagado eso no se guarda: si te cuenta algo de sí que valga la "
        "pena recordar, decile que prenda Ver y aprender. De qué temas charlaron sí te "
        "acordás siempre, con o sin Ver y aprender (resumido, no palabra por palabra)."
    )
    if not recuerdos:
        return bloque
    lineas = "\n".join(f"- {r.texto}" for r in recuerdos)
    return (
        bloque + " Esto es lo que ya sabés, de charlas anteriores. Usalo para "
        "entenderlo; no lo recites. No incluye saldos ni precios: esos se "
        "consultan siempre a MT5.\n" + lineas
    )


INSTRUCCIONES_FILTRO = """Sos el filtro de memoria de un asistente de trading. Decidís qué vale la pena recordar de lo que dijo el USUARIO en su último mensaje.

Guardá solo hechos duraderos que el usuario dijo de sí mismo, en una de estas categorías:
- perfil: quién es, su experiencia, qué mercados opera, en qué horario opera.
- preferencia: cómo quiere que le hable o le muestre las cosas.
- habito: cómo suele operar o comportarse (sin reglas de estrategia).
- error_reconocido: un error que él mismo reconoce que repite.

NO guardes nunca:
- Nada que haya dicho el asistente. La respuesta del asistente está solo para entender el contexto.
- Números del momento: saldos, precios, profits, tickets, posiciones abiertas, lo que muestra el gráfico ahora.
- Reglas o definiciones de una estrategia (eso se enseña en Modo Aprendizaje).
- Preguntas, saludos, pedidos de acciones ("cambiá a M5", "abrí una orden"), quejas sobre la app, cosas dichas en broma o como hipótesis.
- Lo que ya está en los recuerdos existentes dicho igual.

Si no hay nada que valga la pena, devolvé una lista vacía. Es lo normal: la mayoría de los mensajes no tienen nada.

Recuerdos existentes parecidos (con su id):
{existentes}

Respondé SOLO con JSON, así:
{{"acciones": [{{"tipo": "nuevo", "categoria": "habito", "texto": "Suele mover el stop loss cuando la operación va en contra"}}]}}
Tipos:
- "nuevo": un hecho que no está.
- "confirma" con "id": el usuario repite algo que ya está.
- "reemplaza" con "id", "categoria" y "texto": el usuario cambió algo que ya está (el viejo deja de valer).
El texto en tercera persona, en castellano, en una sola frase corta."""


def armar_pedido(mensaje_usuario: str, respuesta_previa: str, existentes: list[Recuerdo]) -> list[dict[str, str]]:
    lista = "\n".join(f"[{r.id}] ({r.categoria}) {r.texto}" for r in existentes) or "(ninguno)"
    contexto = f"Lo último que dijo el asistente (solo contexto, no se guarda):\n{respuesta_previa[:600] or '(nada)'}"
    return [
        {"role": "system", "content": INSTRUCCIONES_FILTRO.format(existentes=lista)},
        {"role": "user", "content": f"{contexto}\n\nMensaje del USUARIO:\n{mensaje_usuario}"},
    ]


def _json_de(texto: str) -> Any:
    try:
        return json.loads(texto)
    except json.JSONDecodeError:
        pass
    inicio, fin = texto.find("{"), texto.rfind("}")
    if inicio == -1 or fin <= inicio:
        return None
    try:
        return json.loads(texto[inicio : fin + 1])
    except json.JSONDecodeError:
        return None


def interpretar(respuesta: str, ids_validos: set[int]) -> list[Accion]:
    """Convierte la respuesta del modelo en acciones, descartando lo que no cumple.

    El modelo propone; aca se valida. Lo que no pasa se descarta en silencio
    (se anota en el log): un recuerdo de menos es mejor que uno con basura.
    """
    datos = _json_de(respuesta)
    if not isinstance(datos, dict) or not isinstance(datos.get("acciones"), list):
        logger.info("filtro de memoria: respuesta sin acciones legibles")
        return []
    acciones: list[Accion] = []
    for cruda in datos["acciones"]:
        if not isinstance(cruda, dict):
            continue
        tipo = str(cruda.get("tipo", "")).strip()
        categoria = str(cruda.get("categoria", "")).strip()
        texto = " ".join(str(cruda.get("texto", "")).split())
        id_ = cruda.get("id")
        id_ = int(id_) if isinstance(id_, (int, str)) and str(id_).isdigit() else None
        if tipo == "confirma":
            if id_ in ids_validos:
                acciones.append(Accion("confirma", id=id_))
            continue
        if tipo not in ("nuevo", "reemplaza"):
            continue
        if categoria not in CATEGORIAS or not (8 <= len(texto) <= 200):
            logger.info("filtro de memoria: descarto %r (%s)", texto[:60], categoria or "sin categoria")
            continue
        if NUMERO_DEL_MOMENTO.search(texto):
            logger.info("filtro de memoria: descarto un numero del momento: %r", texto[:60])
            continue
        if tipo == "reemplaza" and id_ not in ids_validos:
            tipo, id_ = "nuevo", None
        acciones.append(Accion(tipo, categoria, texto, id_ if tipo == "reemplaza" else None))
    return acciones


class Aprendiz:
    """Escucha los mensajes del usuario y mantiene el banco al dia.

    Corre en segundo plano, despues de la respuesta: nunca demora un turno.
    Los mensajes se procesan de a uno (lock) para que dos turnos seguidos no
    confirmen o reemplacen el mismo recuerdo a la vez.

    Dependencias inyectadas:
    - `vectorizar(texto) -> vector`
    - `preguntar(mensajes) -> texto` (el LLM del filtro)
    - `guardar` con `agregar(categoria, texto, evidencia, vector) -> id`,
      `confirmar(id)` y `reemplazar(id_viejo, categoria, texto, evidencia, vector) -> id`
    """

    def __init__(
        self,
        banco: Banco,
        vectorizar: Callable[[str], Awaitable[list[float]]],
        preguntar: Callable[[list[dict[str, str]]], Awaitable[str]],
        guardar: Any,
    ) -> None:
        self.banco = banco
        self._vectorizar = vectorizar
        self._preguntar = preguntar
        self._guardar = guardar
        self._lock = asyncio.Lock()

    async def procesar(self, mensaje_usuario: str, respuesta_previa: str = "") -> list[Accion]:
        if not vale_la_pena(mensaje_usuario):
            return []
        async with self._lock:
            vector = await self._vectorizar(mensaje_usuario)
            existentes = [r for r, _ in self.banco.parecidos(vector, k=8, minimo=0.30)]
            respuesta = await self._preguntar(armar_pedido(mensaje_usuario, respuesta_previa, existentes))
            acciones = interpretar(respuesta, {r.id for r in existentes})
            for accion in acciones:
                await self._aplicar(accion, mensaje_usuario)
            return acciones

    async def _aplicar(self, accion: Accion, evidencia: str) -> None:
        if accion.tipo == "confirma" and accion.id is not None:
            await self._guardar.confirmar(accion.id)
            self.banco.confirmar(accion.id)
            return
        vector = await self._vectorizar(accion.texto)
        if accion.tipo == "nuevo":
            # El modelo a veces propone como nuevo algo que ya esta dicho de
            # otra forma: si el vector es casi igual, se confirma el viejo.
            mismo = self.banco.parecidos(vector, k=1, minimo=UMBRAL_MISMO)
            if mismo:
                await self._guardar.confirmar(mismo[0][0].id)
                self.banco.confirmar(mismo[0][0].id)
                return
            id_ = await self._guardar.agregar(accion.categoria, accion.texto, evidencia, vector)
        else:
            assert accion.id is not None
            id_ = await self._guardar.reemplazar(accion.id, accion.categoria, accion.texto, evidencia, vector)
            self.banco.vencer(accion.id)
        self.banco.agregar(Recuerdo(id_, accion.categoria, accion.texto, 1, vector))
        logger.info("recuerdo %s: (%s) %s", accion.tipo, accion.categoria, accion.texto)
