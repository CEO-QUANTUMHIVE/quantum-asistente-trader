"""La memoria de las charlas: de que se hablo, no cada palabra.

Pedido de Sergio, 18/12/2026: que no guarde la charla entera, sino que vaya
armando un contexto de lo que se va hablando, "como un humano, que selecciona
que recuerda de cada charla y no se acuerda de toda su vida para contestar
una sola cosa". Que si le habla de algo que ya hablaron, sepa de que se trata
sin repetirle todo.

Hay dos memorias y no se pisan:

- `recuerdos.py`: hechos sobre la PERSONA (como opera, que prefiere, que
  errores reconoce). Solo con el boton Aprender.
- este modulo: TEMAS de las charlas (que se reviso, que se decidio, que quedo
  pendiente). Va siempre, con o sin Aprender: es el contexto de la charla.

Como funciona:

1. La charla vive en memoria del proceso (`Transcripcion`), nunca en Neon.
2. Cada tanto (cada `TURNOS_POR_RESUMEN` mensajes del usuario) y al cerrar la
   sesion, un modelo lee el tramo nuevo y saca 0 a `MAXIMO_TEMAS` temas, una
   frase cada uno. Lo normal en una charla corta es 0 o 1.
3. Cada tema se guarda con su vector. Si ya habia uno casi igual, se actualiza
   ese en vez de duplicarlo: hablar tres veces del mismo setup es un tema.
4. En cada pedido van solo los temas que se parecen al mensaje, mas los dos
   ultimos de la charla anterior. Nunca el historial entero.

Las mismas reglas que los recuerdos: ningun numero del momento (precios,
saldos, tickets) y lo que dijo el asistente es contexto, no fuente: el
2026-12-14 invento una cuenta de MT5 entera y eso no puede volver como
"tema".

Este modulo no importa livekit ni psycopg: se prueba sin red.
"""

from __future__ import annotations

import asyncio
import logging
import re
import unicodedata
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

from motor_de_voz.recuerdos import NUMERO_DEL_MOMENTO, PUNTOS_POR_PALABRA, _coseno, _json_de, _raices, vale_la_pena

logger = logging.getLogger("motor-de-voz.episodios")

# Cada cuantos mensajes del usuario se resume el tramo nuevo. Resumir solo al
# final perderia la charla entera si el proceso se cae a la mitad.
TURNOS_POR_RESUMEN = 8
# Temas por tramo. Mas que esto ya no es seleccionar.
MAXIMO_TEMAS = 4
# Mas parecido que esto a un tema guardado es el mismo tema.
UMBRAL_MISMO_TEMA = 0.88
# Menos parecido que esto no tiene que ver con el mensaje.
UMBRAL_TEMA_RELACIONADO = 0.50
# Temas que se mandan por turno por parecido, y los ultimos que van siempre.
TEMAS_POR_TURNO = 3
TEMAS_RECIENTES = 2
# Cuanto de cada mensaje entra al pedido del resumen.
CARACTERES_POR_MENSAJE = 700
# La cita que respalda cada tema: largo maximo guardado y mostrado.
CARACTERES_CITA = 160
CARACTERES_CITA_EN_PROMPT = 80
# Cuanto de la cita tiene que aparecer en lo que dijo el usuario.
COBERTURA_CITA = 0.8
# Cuantos temas se cargan al abrir la sesion (los mas nuevos).
TEMAS_CARGADOS = 300


@dataclass
class Tema:
    id: int
    texto: str
    vector: list[float]
    fecha: datetime
    veces: int = 1
    # Lo que dijo el usuario que respalda el tema, textual. De ahi sale.
    cita: str = ""


@dataclass
class Transcripcion:
    """La charla de esta sesion, en memoria del proceso. No se guarda en ningun lado."""

    mensajes: list[tuple[str, str]] = field(default_factory=list)
    resumido_hasta: int = 0

    def agregar(self, rol: str, texto: str) -> None:
        texto = " ".join(texto.split())
        if rol in {"user", "assistant"} and texto:
            self.mensajes.append((rol, texto[:CARACTERES_POR_MENSAJE]))

    def pendientes(self) -> list[tuple[str, str]]:
        return self.mensajes[self.resumido_hasta :]

    def del_usuario_pendientes(self) -> int:
        return sum(1 for rol, _ in self.pendientes() if rol == "user")

    def toca_resumir(self) -> bool:
        return self.del_usuario_pendientes() >= TURNOS_POR_RESUMEN

    def marcar(self, hasta: int) -> None:
        self.resumido_hasta = max(self.resumido_hasta, hasta)


def hay_algo_que_resumir(tramo: list[tuple[str, str]]) -> bool:
    """Un tramo hecho solo de "hola", "dale" y "ok" no tiene tema."""
    return any(rol == "user" and vale_la_pena(texto) for rol, texto in tramo)


class BancoTemas:
    """Los temas de un usuario, en memoria del proceso. La busqueda es local."""

    def __init__(self, temas: list[Tema] | None = None) -> None:
        self._temas: dict[int, Tema] = {t.id: t for t in temas or []}

    def __len__(self) -> int:
        return len(self._temas)

    def obtener(self, id_: int) -> Tema | None:
        return self._temas.get(id_)

    def poner(self, tema: Tema) -> None:
        self._temas[tema.id] = tema

    def parecidos(self, vector: list[float], k: int = 5, minimo: float = UMBRAL_TEMA_RELACIONADO) -> list[tuple[Tema, float]]:
        puntajes = [(t, _coseno(vector, t.vector)) for t in self._temas.values()]
        return sorted((p for p in puntajes if p[1] >= minimo), key=lambda p: -p[1])[:k]

    def relacionados(self, texto: str, vector: list[float] | None, k: int = TEMAS_POR_TURNO,
                     minimo: float = UMBRAL_TEMA_RELACIONADO) -> list[tuple[Tema, float]]:
        """Parecido del vector mas palabras en comun, como los recuerdos.

        Solo por vector, "¿como iba el bot de Bollinger?" daba 0,41 contra el
        tema de BollingerRebote y quedaba afuera (prueba de la 0.7.1). Sin
        vector, cuentan solo las palabras.
        """
        raices = {t.id: _raices(t.texto) for t in self._temas.values()}
        tope = max(2, len(raices) // 5)
        del_mensaje = {p for p in _raices(texto) if sum(p in rs for rs in raices.values()) <= tope}
        puntajes = []
        for t in self._temas.values():
            base = _coseno(vector, t.vector) if vector is not None else 0.0
            comunes = min(2, len(del_mensaje & raices[t.id]))
            if vector is None and not comunes:
                continue
            puntaje = base + PUNTOS_POR_PALABRA * comunes if vector is not None else 0.25 * comunes + minimo
            puntajes.append((t, puntaje))
        return sorted((p for p in puntajes if p[1] >= minimo), key=lambda p: -p[1])[:k]

    def recientes(self, n: int = TEMAS_RECIENTES, antes_de: datetime | None = None) -> list[Tema]:
        """Los ultimos temas guardados antes de `antes_de` (por defecto, todos)."""
        candidatos = [t for t in self._temas.values() if antes_de is None or t.fecha < antes_de]
        return sorted(candidatos, key=lambda t: (t.fecha, t.id), reverse=True)[:n]


def cuando(fecha: datetime, ahora: datetime) -> str:
    """'hoy', 'ayer', 'hace 5 dias', 'hace 3 semanas'. Lo que diria una persona."""
    dias = (ahora.date() - fecha.astimezone(ahora.tzinfo or timezone.utc).date()).days
    if dias <= 0:
        return "hoy"
    if dias == 1:
        return "ayer"
    if dias < 14:
        return f"hace {dias} días"
    if dias < 60:
        return f"hace {dias // 7} semanas"
    return f"hace {dias // 30} meses"


def para_el_turno(
    banco: BancoTemas,
    vector: list[float] | None,
    ahora: datetime,
    inicio_sesion: datetime,
    texto: str = "",
) -> list[str]:
    """Los temas que van en este pedido: los parecidos al mensaje y los ultimos.

    Los ultimos son de antes de esta sesion: lo de hoy ya esta en el
    historial de la charla y repetirlo no suma. Van siempre porque "lo que
    hablamos la otra vez" no se parece a nada por vector.
    """
    elegidos: dict[int, Tema] = {}
    if texto.strip():
        for tema, _ in banco.relacionados(texto, vector):
            elegidos[tema.id] = tema
    elif vector is not None:
        for tema, _ in banco.parecidos(vector, k=TEMAS_POR_TURNO):
            elegidos[tema.id] = tema
    for tema in banco.recientes(antes_de=inicio_sesion):
        elegidos.setdefault(tema.id, tema)
    ordenados = sorted(elegidos.values(), key=lambda t: t.fecha, reverse=True)
    return [_linea_tema(t, ahora) for t in ordenados]


CARACTERES_TEMA_EN_PROMPT = 300
"""Tope por tema en el pedido: con 3 parecidos y 2 recientes, unos 400 tokens como mucho."""


def _linea_tema(tema: Tema, ahora: datetime) -> str:
    texto = tema.texto if len(tema.texto) <= CARACTERES_TEMA_EN_PROMPT else tema.texto[:CARACTERES_TEMA_EN_PROMPT] + "…"
    linea = f"({cuando(tema.fecha, ahora)}) {texto}"
    if tema.cita:
        cita = tema.cita if len(tema.cita) <= CARACTERES_CITA_EN_PROMPT else tema.cita[:CARACTERES_CITA_EN_PROMPT] + "…"
        linea += f' [el usuario dijo: "{cita}"]'
    return linea


INSTRUCCIONES_RESUMEN = """Sos la memoria de charlas de un asistente de trading. Leés un tramo de conversación y anotás de qué se habló, como lo recordaría una persona al día siguiente: no todo, solo lo que vale la pena recordar para retomar el tema otro día.

Un tema es una frase corta, en tercera persona y en castellano, que se entiende sola sin la charla. Por ejemplo:
- "Revisaron un setup de ruptura del rango asiático en XAUUSD en H1 y quedó pendiente probarlo en demo."
- "El usuario preguntó cómo se calcula el lote según el riesgo y se le explicó con el 1% de la cuenta."
- "Armaron un EA de cruce de medias 9/21 para EURUSD; el usuario lo va a compilar en MetaEditor."

Anotá: qué se analizó, qué se decidió, qué quedó pendiente, qué dudas tuvo el usuario.

NO anotes nunca:
- Números del momento: precios, saldos, profits, tickets, niveles exactos de una operación.
- Lo que el asistente afirmó sobre la cuenta, el mercado o la plataforma como si fuera un hecho. Lo que dijo el asistente es contexto para entender, no algo a recordar; si inventó algo, no se guarda.
- Saludos, pruebas de audio, "¿me escuchás?", quejas sobre la app, charla sin contenido.
- Datos personales del usuario (eso lo guarda otra memoria).

Temas ya guardados parecidos (con su id):
{existentes}

Si el tramo sigue un tema que ya está, devolvé ese id con el texto actualizado en vez de uno nuevo. Si no hay nada que valga la pena, devolvé una lista vacía: es lo normal en charlas cortas. Como máximo {maximo} temas.

Cada tema lleva una "cita": un fragmento COPIADO TEXTUAL de lo que dijo el USUARIO en este tramo (no el asistente), que muestre de dónde sale el tema. Si no encontrás algo dicho por el usuario que lo respalde, ese tema no va.

Respondé SOLO con JSON, así:
{{"temas": [{{"tipo": "nuevo", "texto": "...", "cita": "..."}}, {{"tipo": "actualiza", "id": 12, "texto": "...", "cita": "..."}}]}}"""


def armar_pedido(tramo: list[tuple[str, str]], existentes: list[Tema]) -> list[dict[str, str]]:
    lista = "\n".join(f"[{t.id}] {t.texto}" for t in existentes) or "(ninguno)"
    charla = "\n".join(f"{'USUARIO' if rol == 'user' else 'asistente'}: {texto}" for rol, texto in tramo)
    return [
        {"role": "system", "content": INSTRUCCIONES_RESUMEN.format(existentes=lista, maximo=MAXIMO_TEMAS)},
        {"role": "user", "content": f"Tramo de la charla:\n{charla}"},
    ]


@dataclass(frozen=True)
class AccionTema:
    tipo: str  # "nuevo" | "actualiza"
    texto: str
    id: int | None = None
    cita: str = ""


def _normal(texto: str) -> str:
    sin_tildes = unicodedata.normalize("NFKD", texto)
    sin_tildes = "".join(c for c in sin_tildes if not unicodedata.combining(c))
    return " ".join(re.sub(r"[^\w]+", " ", sin_tildes.lower()).split())


def cita_respaldada(cita: str, del_usuario: str) -> bool:
    """La cita tiene que estar en lo que dijo el usuario.

    Textual es lo ideal; se tolera que el modelo cambie alguna palabra (la voz
    llega transcrita y a veces la "corrige"), pero al menos el 80% de las
    palabras de la cita tienen que estar en lo dicho. Una cita sacada de lo que
    dijo el asistente, o inventada, no pasa.
    """
    c, u = _normal(cita), _normal(del_usuario)
    if len(c) < 8 or not u:
        return False
    if c in u:
        return True
    palabras = [p for p in c.split() if len(p) >= 3]
    if len(palabras) < 3:
        return False
    dichas = set(u.split())
    return sum(p in dichas for p in palabras) / len(palabras) >= COBERTURA_CITA


def interpretar(respuesta: str, ids_validos: set[int], del_usuario: str) -> list[AccionTema]:
    """El modelo propone; aca se valida. Lo que no pasa se descarta.

    `del_usuario` es lo que dijo el usuario en el tramo: contra eso se
    verifica la cita de cada tema.
    """
    datos = _json_de(respuesta)
    if not isinstance(datos, dict) or not isinstance(datos.get("temas"), list):
        logger.info("resumen de charla: respuesta sin temas legibles")
        return []
    acciones: list[AccionTema] = []
    for crudo in datos["temas"][: MAXIMO_TEMAS * 2]:
        if not isinstance(crudo, dict):
            continue
        tipo = str(crudo.get("tipo", "")).strip()
        texto = " ".join(str(crudo.get("texto", "")).split())
        id_ = crudo.get("id")
        id_ = int(id_) if isinstance(id_, (int, str)) and str(id_).isdigit() else None
        if tipo not in ("nuevo", "actualiza") or not (15 <= len(texto) <= 300):
            continue
        if NUMERO_DEL_MOMENTO.search(texto):
            logger.info("resumen de charla: descarto un numero del momento: %r", texto[:60])
            continue
        cita = " ".join(str(crudo.get("cita", "")).split())[:CARACTERES_CITA]
        if not cita_respaldada(cita, del_usuario):
            logger.info("resumen de charla: descarto un tema sin cita del usuario: %r", texto[:60])
            continue
        if tipo == "actualiza" and id_ not in ids_validos:
            tipo, id_ = "nuevo", None
        acciones.append(AccionTema(tipo, texto, id_ if tipo == "actualiza" else None, cita))
        if len(acciones) >= MAXIMO_TEMAS:
            break
    return acciones


class Cronista:
    """Resume la charla en temas y los guarda. Corre en segundo plano.

    Dependencias inyectadas:
    - `vectorizar(texto) -> vector`
    - `preguntar(mensajes) -> texto` (el LLM del resumen)
    - `guardar` con `agregar(texto, vector, cita=) -> id` y `actualizar(id, texto, vector, cita=)`
    - `ahora() -> datetime`
    """

    def __init__(
        self,
        banco: BancoTemas,
        vectorizar: Callable[[str], Awaitable[list[float]]],
        preguntar: Callable[[list[dict[str, str]]], Awaitable[str]],
        guardar: Any,
        ahora: Callable[[], datetime] = lambda: datetime.now(timezone.utc),
    ) -> None:
        self.banco = banco
        self._vectorizar = vectorizar
        self._preguntar = preguntar
        self._guardar = guardar
        self._ahora = ahora
        self._lock = asyncio.Lock()

    async def resumir(self, charla: Transcripcion) -> list[AccionTema]:
        """Resume lo pendiente de la charla. Si falla, el tramo queda pendiente."""
        async with self._lock:
            hasta = len(charla.mensajes)
            tramo = charla.mensajes[charla.resumido_hasta : hasta]
            if not hay_algo_que_resumir(tramo):
                charla.marcar(hasta)
                return []
            del_usuario = " ".join(texto for rol, texto in tramo if rol == "user")
            vector = await self._vectorizar(del_usuario[:2000])
            existentes = [t for t, _ in self.banco.parecidos(vector, k=5, minimo=0.35)]
            respuesta = await self._preguntar(armar_pedido(tramo, existentes))
            acciones = interpretar(respuesta, {t.id for t in existentes}, del_usuario)
            for accion in acciones:
                await self._aplicar(accion)
            charla.marcar(hasta)
            return acciones

    async def _aplicar(self, accion: AccionTema) -> None:
        vector = await self._vectorizar(accion.texto)
        id_ = accion.id
        veces = 1
        if id_ is None:
            # El modelo a veces trae como nuevo algo que ya esta dicho de otra
            # forma: si el vector es casi igual, se actualiza el viejo.
            mismo = self.banco.parecidos(vector, k=1, minimo=UMBRAL_MISMO_TEMA)
            if mismo:
                id_ = mismo[0][0].id
        if id_ is None:
            id_ = await self._guardar.agregar(accion.texto, vector, cita=accion.cita)
        else:
            await self._guardar.actualizar(id_, accion.texto, vector, cita=accion.cita)
            previo = self.banco.obtener(id_)
            veces = previo.veces + 1 if previo else 1
        self.banco.poner(Tema(id_, accion.texto, vector, self._ahora(), veces, accion.cita))
        logger.info("tema %s: %s", "nuevo" if veces == 1 else "actualizado", accion.texto)

