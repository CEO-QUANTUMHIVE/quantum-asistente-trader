"""La IA propone estrategias nuevas. Groq (el cerebro de desarrollo), con un azar de respaldo.

A la IA se le da: el activo, la temporalidad, el horario, los tipos de regla
que el sistema sabe convertir en EA y, de lo ya probado en esa familia, SOLO
los numeros del entrenamiento. Nunca los datos no vistos: si los viera,
terminaria eligiendo para ellos y el filtro dejaria de valer.

Para no gastar tokens: pocas estrategias por llamada, el historial resumido
en una linea por prueba, razonamiento bajo y respuesta en JSON.
"""

from __future__ import annotations

import json
import logging
import os
import random
from typing import Any

from motor_de_voz.bots.especificacion import EspecificacionInvalida, Especificacion, validar
from motor_de_voz.fabrica.registro import identidad

logger = logging.getLogger("motor-de-voz.fabrica")

GROQ_URL = "https://api.groq.com/openai/v1"
MAX_POR_LLAMADA = 5
MAX_HISTORIAL = 25

INSTRUCCIONES = """Sos un investigador cuantitativo escéptico. Proponés reglas de trading INTRADÍA \
simples y distintas entre sí para un activo, que después se prueban con costos y con datos que vos no vas \
a ver. Casi todas las ideas fallan: no repitas variantes de lo que ya falló en entrenamiento; si algo \
funcionó, probá UNA variación cercana y el resto ideas nuevas. Usá solo estos tipos y campos:
- cruce_medias: media_rapida (2-200), media_lenta (mayor que la rapida, hasta 400), tipo_media ema|sma
- rsi: rsi_periodo (2-50), rsi_sobreventa (5-45), rsi_sobrecompra (55-95)
- ruptura: ruptura_velas (2-200)
- bollinger_rebote: bollinger_periodo (5-100), bollinger_desviaciones (1.0-4.0); compra si la vela \
pincha la banda inferior y cierra adentro, vende si pincha la superior y cierra adentro
Comunes: lado compra|venta|ambos, stop_puntos y tp_puntos (enteros, en puntos del simbolo), \
hora_desde y hora_hasta (hora del servidor, enteros, dentro del horario permitido; -1 y -1 = el horario \
entero). Para intradía el stop y el TP tienen que poder tocarse en pocas horas.
Respondé SOLO JSON: {"estrategias":[{"tipo":...,"lado":...,"stop_puntos":...,"tp_puntos":...,\
"hora_desde":...,"hora_hasta":...,<campos del tipo>,"idea":"una frase"}]}"""


def _historial(probadas: list[dict[str, Any]]) -> str:
    lineas = []
    for c in probadas[-MAX_HISTORIAL:]:
        e = c["especificacion"]
        ent = (c.get("entrenamiento") or {}).get("entrenamiento") or {}
        regla = {k: e[k] for k in ("tipo", "lado", "stop_puntos", "tp_puntos", "hora_desde", "hora_hasta",
                                   "media_rapida", "media_lenta", "tipo_media", "rsi_periodo",
                                   "rsi_sobreventa", "rsi_sobrecompra", "ruptura_velas",
                                   "bollinger_periodo", "bollinger_desviaciones")
                 if k in e}
        if e.get("tipo") != "cruce_medias":
            for k in ("media_rapida", "media_lenta", "tipo_media"):
                regla.pop(k, None)
        if e.get("tipo") != "rsi":
            for k in ("rsi_periodo", "rsi_sobreventa", "rsi_sobrecompra"):
                regla.pop(k, None)
        if e.get("tipo") != "ruptura":
            regla.pop("ruptura_velas", None)
        if e.get("tipo") != "bollinger_rebote":
            regla.pop("bollinger_periodo", None)
            regla.pop("bollinger_desviaciones", None)
        lineas.append(
            f"{json.dumps(regla, separators=(',', ':'))} -> ops {ent.get('operaciones')}, "
            f"R {ent.get('r_neto')}, FB {ent.get('factor_beneficio')}"
        )
    return "\n".join(lineas) or "(nada probado todavia)"


def _armar(cruda: dict[str, Any], base: dict[str, Any]) -> Especificacion | None:
    datos = {k: v for k, v in cruda.items() if k != "idea"}
    datos = {**datos, **{k: base[k] for k in ("simbolo", "temporalidad", "lote")}}
    # El horario permitido manda: la IA no puede abrir fuera de el.
    hd, hh = base.get("hora_desde", -1), base.get("hora_hasta", -1)
    if hd >= 0 and (datos.get("hora_desde", -1) < 0 or not _adentro(datos, hd, hh)):
        datos["hora_desde"], datos["hora_hasta"] = hd, hh
    datos["nombre"] = "tmp"
    try:
        provisoria = validar(datos)
    except (EspecificacionInvalida, TypeError):
        return None
    datos["nombre"] = f"IA_{base['simbolo'][:8]}_{provisoria.tipo[:6]}_{identidad(provisoria)[:6]}"
    datos["nombre"] = "".join(ch if ch.isalnum() or ch == "_" else "_" for ch in datos["nombre"])
    try:
        return validar(datos)
    except EspecificacionInvalida:
        return None


def _adentro(datos: dict[str, Any], hd: int, hh: int) -> bool:
    d, h = int(datos.get("hora_desde", -1)), int(datos.get("hora_hasta", -1))
    if hd < hh:
        return hd <= d < hh and hd < h <= hh and d < h
    return False


async def con_groq(base: dict[str, Any], probadas: list[dict[str, Any]], cantidad: int,
                   modelo: str | None = None, api_key: str | None = None) -> list[Especificacion]:
    """Pide `cantidad` estrategias a Groq. Las que no validan se tiran sin reintentar."""
    from openai import AsyncOpenAI

    clave = api_key or os.environ.get("GROQ_API_KEY", "")
    if not clave:
        raise RuntimeError("falta GROQ_API_KEY")
    modelo = modelo or os.environ.get("FABRICA_MODELO") or os.environ.get("GROQ_LLM_MODEL", "openai/gpt-oss-20b")
    cantidad = max(1, min(cantidad, MAX_POR_LLAMADA))
    horario = (f"{base['hora_desde']} a {base['hora_hasta']} (hora del servidor)"
               if base.get("hora_desde", -1) >= 0 else "todo el dia")
    pedido = (
        f"Activo {base['simbolo']}, velas {base['temporalidad']}, punto {base.get('punto')}, "
        f"costo por operacion ~{base.get('costo_puntos')} puntos, horario permitido {horario}.\n"
        f"Ya probadas (solo entrenamiento):\n{_historial(probadas)}\n\n"
        f"Propone {cantidad} estrategias nuevas."
    )
    extra: dict[str, Any] = {}
    if modelo.startswith("openai/gpt-oss"):
        extra["reasoning_effort"] = "low"
    # json_validate_failed (prueba de la 0.7.1): Groq corta cuando el modelo no
    # cierra el JSON, casi siempre por falta de tokens. Mas tokens, menos
    # temperatura y un reintento; si vuelve a fallar, el error sube y la vuelta
    # se frena (no sigue al azar).
    async with AsyncOpenAI(api_key=clave, base_url=GROQ_URL) as cliente:
        for intento in (1, 2):
            try:
                respuesta = await cliente.chat.completions.create(
                    model=modelo,
                    messages=[{"role": "system", "content": INSTRUCCIONES}, {"role": "user", "content": pedido}],
                    response_format={"type": "json_object"},
                    temperature=0.6,
                    max_tokens=4000,
                    **extra,
                )
                break
            except Exception as error:  # noqa: BLE001 - solo se reintenta el JSON roto
                if intento == 2 or "json_validate_failed" not in str(error):
                    raise
                logger.warning("fabrica | Groq devolvio JSON invalido, reintento")
    texto = respuesta.choices[0].message.content if respuesta.choices else ""
    return interpretar(texto or "", base)


def interpretar(texto: str, base: dict[str, Any]) -> list[Especificacion]:
    try:
        datos = json.loads(texto)
    except ValueError:
        logger.warning("fabrica | la IA no devolvio JSON")
        return []
    crudas = datos.get("estrategias") if isinstance(datos, dict) else None
    salida: list[Especificacion] = []
    vistas: set[str] = set()
    for cruda in crudas or []:
        if not isinstance(cruda, dict):
            continue
        e = _armar(cruda, base)
        if e and identidad(e) not in vistas:
            vistas.add(identidad(e))
            salida.append(e)
    return salida


def al_azar(base: dict[str, Any], cantidad: int, semilla: int | None = None) -> list[Especificacion]:
    """Sin IA (sin clave, sin red, o para tests): ideas al azar dentro de los rangos."""
    azar = random.Random(semilla)
    stop_base = int(base.get("stop_base") or 300)
    salida = []
    for _ in range(cantidad * 3):
        tipo = azar.choice(("cruce_medias", "rsi", "ruptura", "bollinger_rebote"))
        cruda: dict[str, Any] = {
            "tipo": tipo,
            "lado": azar.choice(("compra", "venta", "ambos")),
            "stop_puntos": int(stop_base * azar.choice((0.5, 0.75, 1, 1.5, 2))),
        }
        cruda["tp_puntos"] = int(cruda["stop_puntos"] * azar.choice((1, 1.5, 2, 3)))
        if tipo == "cruce_medias":
            rapida = azar.randint(3, 30)
            cruda |= {"media_rapida": rapida, "media_lenta": rapida + azar.randint(5, 100),
                      "tipo_media": azar.choice(("ema", "sma"))}
        elif tipo == "rsi":
            cruda |= {"rsi_periodo": azar.randint(2, 21), "rsi_sobreventa": azar.choice((10, 20, 25, 30)),
                      "rsi_sobrecompra": azar.choice((70, 75, 80, 90))}
        elif tipo == "bollinger_rebote":
            cruda |= {"bollinger_periodo": azar.choice((14, 20, 30, 50)),
                      "bollinger_desviaciones": azar.choice((1.5, 2.0, 2.5, 3.0))}
        else:
            cruda["ruptura_velas"] = azar.randint(5, 120)
        e = _armar(cruda, base)
        if e and all(identidad(e) != identidad(x) for x in salida):
            salida.append(e)
        if len(salida) >= cantidad:
            break
    return salida
