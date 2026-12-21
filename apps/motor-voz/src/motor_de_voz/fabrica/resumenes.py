"""Estrategias de traders de YouTube: del resumen de NotebookLM a una candidata.

Un archivo .md por estrategia (formato en docs/fabrica/resumenes/FORMATO.md):

    ---
    nombre: Ruptura_Apertura_NY
    autor: <canal>
    fuente: <link del video>
    activo: US30
    temporalidad: M5
    horario: 16-18            # hora del servidor de MT5
    tipo: ruptura             # opcional: si esta, no hace falta la IA
    ruptura_velas: 6
    lado: ambos
    stop_puntos: 400
    tp_puntos: 800
    riesgo_pct: 0.5
    operaciones_max_dia: 2
    ---
    ## Reglas
    texto libre del resumen...

Con `tipo` y sus parametros, se convierte directo. Sin `tipo`, la IA (Groq)
intenta llevar las reglas a uno de los tipos que el sistema sabe convertir en
EA. Si no entra (la mayoria de las estrategias de YouTube son discrecionales o
usan cosas que no estan: velas envolventes, niveles dibujados, volumen,
noticias), lo dice y la estrategia queda marcada para escribir el EA a mano
(`trader_cargar_ea`) y entrar al circuito por el probador de MT5. No se
inventa una regla que el trader no dijo.
"""

from __future__ import annotations

import json
import os
import pathlib
import re
from dataclasses import dataclass, field
from typing import Any

from motor_de_voz.bots.especificacion import EspecificacionInvalida, Especificacion, coherencia, validar

OBLIGATORIOS = ("nombre", "autor", "fuente", "activo", "temporalidad")
RIESGO = ("riesgo_pct", "perdida_diaria_pct", "operaciones_max_dia", "lote_maximo")
_NUMERICOS = {
    "stop_puntos", "tp_puntos", "media_rapida", "media_lenta", "rsi_periodo", "rsi_sobreventa",
    "rsi_sobrecompra", "ruptura_velas", "lote", "bollinger_periodo", "bollinger_desviaciones", *RIESGO,
}

TRADUCIR = """Convertís el resumen de una estrategia de trading en UNA regla de un sistema que solo sabe \
estos tipos: cruce_medias (media_rapida, media_lenta, tipo_media ema|sma), rsi (rsi_periodo, \
rsi_sobreventa, rsi_sobrecompra: compra al salir de sobreventa, vende al salir de sobrecompra), ruptura \
(ruptura_velas: cierre fuera del maximo/minimo de las ultimas N velas), bollinger_rebote \
(bollinger_periodo, bollinger_desviaciones: compra si la vela pincha la banda inferior con la mecha y \
cierra adentro, vende igual en la superior). Salida solo por stop y TP fijos \
en puntos. Si la regla del autor NO se puede expresar fiel con eso (usa patrones de velas, niveles \
dibujados a mano, volumen, noticias, varias temporalidades, gestion activa, salidas por tiempo, juicio \
del trader), NO la aproximes: respondé {"traducible": false, "por_que": "...", "falta": ["..."]}. \
Si se puede: {"traducible": true, "tipo": ..., <campos>, "lado": ..., "stop_puntos": ..., "tp_puntos": ..., \
"supuestos": ["lo que tuviste que suponer"]}. Nunca inventes numeros que el resumen no da: si falta \
el stop o el TP, traducible false. Solo JSON."""


@dataclass
class Resumen:
    campos: dict[str, Any]
    texto: str
    archivo: str = ""

    @property
    def riesgo(self) -> dict[str, Any]:
        return {k: self.campos[k] for k in RIESGO if k in self.campos}

    @property
    def fuente(self) -> str:
        return f"{self.campos.get('autor')} | {self.campos.get('fuente')} | {self.archivo}"


@dataclass
class Traduccion:
    ok: bool
    especificacion: Especificacion | None = None
    por_que: str = ""
    falta: list[str] = field(default_factory=list)
    supuestos: list[str] = field(default_factory=list)
    via: str = ""  # "directo" o "ia"


class ResumenInvalido(ValueError):
    pass


def leer(texto: str, archivo: str = "") -> Resumen:
    partes = re.split(r"^---\s*$", texto.strip(), maxsplit=2, flags=re.M)
    if len(partes) < 3 or partes[0].strip():
        raise ResumenInvalido("el resumen tiene que empezar con un bloque --- clave: valor --- (ver FORMATO.md)")
    campos: dict[str, Any] = {}
    for linea in partes[1].splitlines():
        linea = linea.split("#", 1)[0].strip()
        if not linea:
            continue
        clave, sep, valor = linea.partition(":")
        if not sep:
            raise ResumenInvalido(f"linea sin 'clave: valor': {linea}")
        clave, valor = clave.strip().lower(), valor.strip()
        if clave in _NUMERICOS and valor:
            try:
                campos[clave] = float(valor) if "." in valor else int(valor)
            except ValueError:
                raise ResumenInvalido(f"{clave} tiene que ser un numero") from None
        else:
            campos[clave] = valor
    faltan = [c for c in OBLIGATORIOS if not campos.get(c)]
    if faltan:
        raise ResumenInvalido(f"faltan: {', '.join(faltan)}")
    if campos.get("horario"):
        m = re.fullmatch(r"(\d{1,2})\s*-\s*(\d{1,2})", str(campos["horario"]))
        if not m:
            raise ResumenInvalido("horario: 'desde-hasta' en horas del servidor, por ejemplo 16-18")
        campos["hora_desde"], campos["hora_hasta"] = int(m[1]), int(m[2])
    return Resumen(campos, partes[2].strip(), archivo)


def leer_archivo(ruta: str | pathlib.Path) -> Resumen:
    camino = pathlib.Path(ruta).expanduser()
    if not camino.is_file():
        raise ResumenInvalido(f"no existe {camino}")
    return leer(camino.read_text(encoding="utf-8-sig"), str(camino))


def _base(r: Resumen) -> dict[str, Any]:
    c = r.campos
    base = {"nombre": c["nombre"], "simbolo": c["activo"], "temporalidad": c["temporalidad"]}
    for k in ("lote", "hora_desde", "hora_hasta"):
        if k in c:
            base[k] = c[k]
    return base


_DADOS = ("stop_puntos", "tp_puntos", "lado", "media_rapida", "media_lenta", "tipo_media", "rsi_periodo",
          "rsi_sobreventa", "rsi_sobrecompra", "ruptura_velas", "bollinger_periodo", "bollinger_desviaciones")


def _dados(r: Resumen) -> dict[str, Any]:
    """Los valores que el resumen trae en su bloque de arriba (no se le piden a la IA)."""
    return {k: r.campos[k] for k in _DADOS if r.campos.get(k) not in (None, "")}


def directo(r: Resumen) -> Traduccion | None:
    """Si el resumen ya trae tipo y parametros. None si no trae tipo."""
    if not r.campos.get("tipo"):
        return None
    if "stop_puntos" not in r.campos or "tp_puntos" not in r.campos:
        return Traduccion(False, por_que="faltan stop_puntos y tp_puntos: no se inventan", via="directo")
    datos = {**{k: v for k, v in r.campos.items() if k not in (*OBLIGATORIOS, "horario", *RIESGO)}, **_base(r)}
    try:
        e = validar(datos)
    except EspecificacionInvalida as error:
        return Traduccion(False, por_que=str(error), via="directo")
    motivo = coherencia(e)
    if motivo:
        return Traduccion(False, por_que=motivo, via="directo")
    return Traduccion(True, e, via="directo")


def interpretar_ia(texto: str, r: Resumen) -> Traduccion:
    try:
        datos = json.loads(texto)
    except ValueError:
        return Traduccion(False, por_que="la IA no devolvio JSON", via="ia")
    if not isinstance(datos, dict) or not datos.get("traducible"):
        return Traduccion(False, por_que=str((datos or {}).get("por_que", "no traducible"))[:500],
                          falta=list((datos or {}).get("falta") or [])[:10], via="ia")
    regla = {k: v for k, v in datos.items() if k not in ("traducible", "supuestos", "por_que", "falta")}
    # Lo que la persona puso arriba del resumen manda sobre lo que arme la IA
    # (prueba de la 0.7.2: decia que faltaban stop y TP que estaban en el bloque).
    regla.update(_dados(r))
    try:
        e = validar({**regla, **_base(r)})
    except (EspecificacionInvalida, TypeError) as error:
        return Traduccion(False, por_que=f"la regla que armo la IA no valida: {error}", via="ia")
    motivo = coherencia(e)
    if motivo:
        # El nombre de la estrategia dice otra regla: no se le pone a algo distinto.
        return Traduccion(False, por_que=motivo, via="ia")
    return Traduccion(True, e, supuestos=[str(s)[:200] for s in datos.get("supuestos") or []][:10], via="ia")


async def traducir(r: Resumen, api_key: str | None = None, modelo: str | None = None) -> Traduccion:
    hecho = directo(r)
    if hecho is not None:
        return hecho
    from openai import AsyncOpenAI

    from motor_de_voz.fabrica.proponer import GROQ_URL

    clave = api_key or os.environ.get("GROQ_API_KEY", "")
    if not clave:
        return Traduccion(False, por_que="sin tipo en el resumen y sin GROQ_API_KEY para traducirlo", via="ia")
    modelo = modelo or os.environ.get("FABRICA_MODELO") or os.environ.get("GROQ_LLM_MODEL", "openai/gpt-oss-20b")
    async with AsyncOpenAI(api_key=clave, base_url=GROQ_URL) as cliente:
        respuesta = await cliente.chat.completions.create(
            model=modelo,
            messages=[
                {"role": "system", "content": TRADUCIR},
                {"role": "user", "content": (
                    f"Activo {r.campos['activo']} {r.campos['temporalidad']}.\n"
                    + "".join(f"{k}: {v}\n" for k, v in _dados(r).items())
                    + f"\n{r.texto[:6000]}")},
            ],
            response_format={"type": "json_object"},
            temperature=0,
            max_tokens=2500,
        )
    texto = respuesta.choices[0].message.content if respuesta.choices else ""
    return interpretar_ia(texto or "", r)
