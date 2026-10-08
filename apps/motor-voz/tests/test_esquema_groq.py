"""Groq rechaza con 400 los esquemas de tools que no son estrictos, y el agente
no contesta. Bedrock era permisivo, Groq no: por eso esto andaba antes.

Las dos reglas de abajo NO se dedujeron de la especificacion: salieron de
llamar a la API de Groq real con cada tool de a uno y leer el 400 que devolvio:

1. TODO objeto necesita ``additionalProperties: false`` literal. Ni ``true``
   ni un ``additionalProperties: {schema}`` (mapa libre) lo cumplen: los
   mapas ``dict[str, X]`` directamente no existen para Groq, y van como
   lista de pares con el cuerpo rearmando el objeto.
2. un ``anyOf`` con ``integer`` y ``number`` juntos -> rechazado con
   ``union of 'integer' and 'number' is ambiguous``. ``float | int`` produce
   exactamente eso; ``float`` solo no.

Trampa que ya costio un ciclo: Groq reporta SOLO el primer error de cada
tool. Con ``float | int`` en ``inputs``, el error2 aparecia primero y
escondia al error1 -- el esquema seguia rechazado aunque el2 desapareciera.
Por eso la verificacion final es contra la API real, no contra estos tests.

El esquema se arma con ``build_strict_openai_schema``, el mismo code path que
viaja a Groq.
"""

from __future__ import annotations

import json

from livekit.agents.llm import utils as llm_utils

from motor_de_voz.herramientas_escritorio import para


def _objetos_sin_forbid(nodo, ruta: str = "$") -> list[str]:
    """Caminos de todo objeto sin additionalProperties:false literal.

    Esta es la regla literal de Groq: no alcanza con cerrar el objeto de otra
    forma. Un mapa libre con ``additionalProperties: {schema}`` tambien cae --
    y de hecho es el error que costio descubrir, porque el 400 de
    integer/number aparecia primero y lo tapaba.
    """
    malos: list[str] = []
    if isinstance(nodo, dict):
        if _es_objeto(nodo) and nodo.get("additionalProperties") is not False:
            malos.append(ruta)
        for clave, valor in nodo.items():
            if clave == "type":
                continue
            malos += _objetos_sin_forbid(valor, f"{ruta}.{clave}")
    elif isinstance(nodo, list):
        for indice, valor in enumerate(nodo):
            malos += _objetos_sin_forbid(valor, f"{ruta}[{indice}]")
    return malos


def _es_objeto(nodo: dict) -> bool:
    tipo = nodo.get("type")
    if isinstance(tipo, str):
        return tipo == "object"
    if isinstance(tipo, list):
        return "object" in tipo
    return False


def _union_ambigua(nodo, ruta: str = "$") -> list[str]:
    """Caminos de todo anyOf que mezcle integer con number."""
    malos: list[str] = []
    if isinstance(nodo, dict):
        alternativas = nodo.get("anyOf")
        if isinstance(alternativas, list) and not ruta.endswith("$defs"):
            tipos = {
                alt.get("type")
                for alt in alternativas
                if isinstance(alt, dict) and isinstance(alt.get("type"), str)
            }
            if {"integer", "number"} <= tipos:
                malos.append(ruta)
        for clave, valor in nodo.items():
            malos += _union_ambigua(valor, f"{ruta}.{clave}")
    elif isinstance(nodo, list):
        for indice, valor in enumerate(nodo):
            malos += _union_ambigua(valor, f"{ruta}[{indice}]")
    return malos


def test_todo_objeto_cierra_additional_properties() -> None:
    herramientas = para(None, "destino-de-prueba", trader=True)
    assert len(herramientas) > 60, "el catalogo trader deberia traer sus herramientas"

    invalidos: dict[str, list[str]] = {}
    for herramienta in herramientas:
        esquema = llm_utils.build_strict_openai_schema(herramienta)["function"]["parameters"]
        malos = _objetos_sin_forbid(esquema)
        if malos:
            invalidos[herramienta.info.name] = malos

    assert not invalidos, "Groq rechaza estos esquemas con 400: " + json.dumps(
        invalidos, indent=2, ensure_ascii=False
    )


def test_ningun_tipo_es_integer_y_number_a_la_vez() -> None:
    herramientas = para(None, "destino-de-prueba", trader=True)

    ambiguos: dict[str, list[str]] = {}
    for herramienta in herramientas:
        esquema = llm_utils.build_strict_openai_schema(herramienta)["function"]["parameters"]
        malos = _union_ambigua(esquema)
        if malos:
            ambiguos[herramienta.info.name] = malos

    assert not ambiguos, "Groq rechaza estas uniones con 400: " + json.dumps(
        ambiguos, indent=2, ensure_ascii=False
    )
