"""Lo que hacen las herramientas y la linea de comandos, sin livekit ni MT5.

Recibe velas ya leidas (CSV del exportador o MCP) y un Registro; devuelve
diccionarios cortos para la voz. Lo comparten `herramientas.py` (el asistente)
y `__main__.py` (correr la fabrica sola en la PC, por ejemplo cada noche).
"""

from __future__ import annotations

import logging
from collections.abc import Awaitable, Callable
from typing import Any

from motor_de_voz import evaluar_backtest
from motor_de_voz.bots import mql5
from motor_de_voz.bots.especificacion import EspecificacionInvalida, coherencia, validar
from motor_de_voz.bots.sinteticos import es_sintetico
from motor_de_voz.fabrica import circuito, evaluacion, orquestador, proponer, resumenes
from motor_de_voz.fabrica.datos import Historial, spread_de
from motor_de_voz.fabrica.registro import PROPUESTA, Registro

logger = logging.getLogger("motor-de-voz.fabrica")


def base_de(h: Historial, hora_desde: int = -1, hora_hasta: int = -1, lote: float = 0.01,
            costo_puntos: float | None = None) -> dict[str, Any]:
    rango = sorted(v.high - v.low for v in h.velas[-2000:])
    tipico = rango[len(rango) // 2] if rango else 0
    # stop base: unas 8 velas tipicas (intradia), en puntos
    stop_base = int(max(10, tipico * 8 / h.punto)) if h.punto else 300
    return {"simbolo": h.simbolo, "temporalidad": h.temporalidad, "lote": lote, "punto": h.punto,
            "hora_desde": hora_desde, "hora_hasta": hora_hasta, "costo_puntos": costo_puntos,
            "stop_base": stop_base}


async def proponer_y_probar(reg: Registro, h: Historial, cantidad: int, *, hora_desde: int = -1,
                            hora_hasta: int = -1, lote: float = 0.01, comision_puntos: float = 0.0,
                            deslizamiento_puntos: float = 0.0, spread_puntos: float | None = None,
                            usar_ia: bool = True, riesgo: dict[str, Any] | None = None) -> dict[str, Any]:
    """Una vuelta de la fabrica: la IA propone `cantidad` y se filtran todas."""
    if not h.punto:
        return {"ok": False, "mensaje": "falta el punto del simbolo (SYMBOL_POINT)"}
    base = base_de(h, hora_desde, hora_hasta, lote)
    probadas = [c for c in reg.listar(simbolo=h.simbolo) if c["especificacion"]["temporalidad"] == h.temporalidad]
    via = "azar"
    nuevas = []
    if usar_ia:
        # Si la IA falla (por ejemplo json_validate_failed de Groq) la vuelta se
        # frena y se avisa: antes seguia con estrategias al azar sin decirlo
        # claro (prueba de la 0.7.1). Al azar solo si se pide (--sin-ia).
        try:
            nuevas = await proponer.con_groq(base, probadas, cantidad)
        except Exception as error:  # noqa: BLE001 - se informa tal cual
            logger.warning("fabrica | Groq no respondio: %s", error)
            return {"ok": False, "tipo": "IA_FALLO", "probadas": 0,
                    "mensaje": f"la IA no pudo proponer estrategias: {str(error)[:200]}. No se probo nada al azar."}
        if not nuevas:
            return {"ok": False, "tipo": "IA_FALLO", "probadas": 0,
                    "mensaje": "la IA no devolvio ninguna estrategia valida. No se probo nada al azar."}
        via = "ia"
    else:
        nuevas = proponer.al_azar(base, cantidad)
    resultados = []
    for e in nuevas:
        c, nueva = reg.agregar(e, "ia", fuente=via, riesgo=riesgo)
        if nueva:
            resultados.append(probar_una(reg, c["nombre"], h, spread_puntos, comision_puntos, deslizamiento_puntos))
    return {"ok": True, "propuestas_por": via, "probadas": len(resultados),
            "pasaron": [r["nombre"] for r in resultados if r.get("pasa")],
            "descartadas": len([r for r in resultados if r.get("ok") and not r.get("pasa")]),
            "pruebas_totales": reg.pruebas(), "detalle": [_corto(r) for r in resultados]}


def probar_una(reg: Registro, nombre: str, h: Historial, spread_puntos: float | None,
               comision_puntos: float = 0.0, deslizamiento_puntos: float = 0.0) -> dict[str, Any]:
    c = reg.ver(nombre)
    if c is None:
        return {"ok": False, "mensaje": f"no hay estrategia {nombre}"}
    e = circuito.especificacion_de(c)
    spread = spread_puntos if spread_puntos else spread_de(h, e)
    if not spread:
        return {"ok": False, "nombre": nombre,
                "mensaje": "sin spread real: exporta las velas con QH_ExportarVelas o pasa spread_puntos"}
    costos = evaluacion.Costos(spread, comision_puntos, deslizamiento_puntos)
    try:
        return circuito.probar(reg, nombre, h.velas, h.punto, costos)
    except ValueError as error:
        return {"ok": False, "nombre": nombre, "mensaje": str(error)}


def registrar_propia(reg: Registro, regla: dict[str, Any], h: Historial, *, autor: str = "",
                     spread_puntos: float | None = None, comision_puntos: float = 0.0,
                     deslizamiento_puntos: float = 0.0, riesgo: dict[str, Any] | None = None) -> dict[str, Any]:
    """Una estrategia que armaron la persona y el asistente: entra con sus parametros.

    Nada se completa por defecto: tipo, stop y TP tienen que venir dichos. Sirve
    para cualquier activo, sinteticos de Deriv incluidos (24/7, nombres largos).
    """
    faltan = [k for k in ("nombre", "tipo", "stop_puntos", "tp_puntos") if regla.get(k) in (None, "")]
    if faltan:
        return {"ok": False, "mensaje": f"faltan {', '.join(faltan)}: no se completan solos"}
    if not h.punto:
        return {"ok": False, "mensaje": "falta el punto del simbolo (SYMBOL_POINT)"}
    datos = {"simbolo": h.simbolo, "temporalidad": h.temporalidad, **{k: v for k, v in regla.items() if v not in (None, "")}}
    try:
        e = validar(datos)
    except EspecificacionInvalida as error:
        return {"ok": False, "mensaje": str(error)}
    motivo = coherencia(e)
    if motivo:
        return {"ok": False, "mensaje": motivo}
    try:
        c, nueva = reg.agregar(e, "propia", fuente=f"armada con el asistente por {autor or 'la persona'}", riesgo=riesgo)
    except ValueError as error:
        return {"ok": False, "mensaje": str(error)}
    if not nueva:
        return {"ok": True, "nueva": False, "nombre": c["nombre"], "etapa": c["etapa"],
                "mensaje": "esa misma regla ya estaba registrada"}
    spread = spread_puntos if spread_puntos else spread_de(h, e)
    if not spread:
        return {"ok": False, "nombre": c["nombre"],
                "mensaje": "sin spread real: exporta las velas con QH_ExportarVelas o pasa spread_puntos"}
    costos = evaluacion.Costos(spread, comision_puntos, deslizamiento_puntos)
    try:
        r = circuito.probar_propia(reg, c["nombre"], h.velas, h.punto, costos)
    except ValueError as error:
        return {"ok": False, "nombre": c["nombre"], "mensaje": str(error)}
    return {**r, "estrategia": e.describir(), "sintetico_24_7": es_sintetico(e.simbolo)}


def _corto(r: dict[str, Any]) -> dict[str, Any]:
    if not r.get("ok"):
        return {"nombre": r.get("nombre"), "error": r.get("mensaje")}
    corto = {"nombre": r["nombre"], "pasa": r["pasa"], "motivos": r["motivos"][:3], "p": r.get("p"),
             "alfa": r.get("alfa_corregido")}
    if r.get("sobreajuste"):
        corto["sobreajuste"] = r["sobreajuste"]["veredicto"]
        corto["sobreajuste_motivos"] = r["sobreajuste"]["motivos"][:3]
    return corto


async def cargar_resumen(reg: Registro, ruta: str,
                         obtener_historial: Callable[[str, str], Awaitable[Historial]] | None = None, *,
                         spread_puntos: float | None = None, comision_puntos: float = 0.0,
                         deslizamiento_puntos: float = 0.0) -> dict[str, Any]:
    """Lee el resumen y, si se puede traducir, lo pasa por el mismo filtro que las de la IA.

    Antes quedaba registrado en `propuesta` y nadie lo probaba (prueba de la 0.7.1).
    `obtener_historial(simbolo, temporalidad)` trae las velas; sin eso solo se registra.
    """
    try:
        r = resumenes.leer_archivo(ruta)
    except resumenes.ResumenInvalido as error:
        return {"ok": False, "mensaje": str(error)}
    t = await resumenes.traducir(r)
    if not t.ok:
        return {"ok": True, "traducible": False, "por_que": t.por_que, "falta": t.falta,
                "siguiente": "escribir el EA a mano (trader_cargar_ea) y entrar por el probador de MT5"}
    c, nueva = reg.agregar(t.especificacion, "youtube", fuente=r.fuente, riesgo=r.riesgo)
    salida = {"ok": True, "traducible": True, "nombre": c["nombre"], "nueva": nueva, "via": t.via,
              "supuestos": t.supuestos, "estrategia": t.especificacion.describir(), "etapa": c["etapa"]}
    if c["etapa"] != PROPUESTA or obtener_historial is None:
        return salida
    try:
        h = await obtener_historial(t.especificacion.simbolo, t.especificacion.temporalidad)
    except Exception as error:  # noqa: BLE001 - se informa y queda en propuesta
        return {**salida, "filtro": {"ok": False, "mensaje": f"sin velas para el filtro: {error}"}}
    prueba = probar_una(reg, c["nombre"], h, spread_puntos, comision_puntos, deslizamiento_puntos)
    return {**salida, "etapa": (reg.ver(c["nombre"]) or c)["etapa"], "filtro": _corto(prueba) if prueba.get("ok") else prueba}


def confirmar_mt5(reg: Registro, nombre: str, ruta_informe: str, forzar_sobreajuste: bool = False) -> dict[str, Any]:
    try:
        informe = evaluar_backtest.evaluar_archivo(ruta_informe)
    except (evaluar_backtest.InformeIlegible, OSError) as error:
        return {"ok": False, "mensaje": str(error)}
    return circuito.confirmar_mt5(reg, nombre, informe, forzar_sobreajuste=forzar_sobreajuste)


def probar_sobreajuste(reg: Registro, nombre: str, h: Historial, spread_puntos: float | None,
                       comision_puntos: float = 0.0, deslizamiento_puntos: float = 0.0) -> dict[str, Any]:
    c = reg.ver(nombre)
    if c is None:
        return {"ok": False, "mensaje": f"no hay estrategia {nombre}"}
    if not h.punto:
        return {"ok": False, "mensaje": "falta el punto del simbolo (SYMBOL_POINT)"}
    spread = spread_puntos if spread_puntos else spread_de(h, circuito.especificacion_de(c))
    if not spread:
        return {"ok": False, "nombre": nombre,
                "mensaje": "sin spread real: exporta las velas con QH_ExportarVelas o pasa spread_puntos"}
    costos = evaluacion.Costos(spread, comision_puntos, deslizamiento_puntos)
    try:
        return circuito.probar_sobreajuste(reg, nombre, h.velas, h.punto, costos)
    except ValueError as error:
        return {"ok": False, "nombre": nombre, "mensaje": str(error)}


def codigo_ea(reg: Registro, nombre: str, cuenta_real: int = 0) -> dict[str, Any]:
    """El .mq5 para la etapa en la que esta: solo demo, salvo aprobada para real."""
    c = reg.ver(nombre)
    if c is None:
        return {"ok": False, "mensaje": f"no hay estrategia {nombre}"}
    e = circuito.especificacion_de(c)
    real = c["etapa"] == "real"
    if real and cuenta_real <= 0:
        for paso in reversed(c["historial"]):
            cuenta_real = int((paso.get("datos") or {}).get("cuenta") or 0)
            if cuenta_real:
                break
    return {"ok": True, "nombre": e.nombre, "etapa": c["etapa"], "solo_demo": not real,
            "codigo": mql5.generar(e, solo_demo=not real, cuenta=cuenta_real if real else 0)}


def estado(reg: Registro) -> dict[str, Any]:
    filas = reg.listar()
    vivas = [
        {"nombre": c["nombre"], "etapa": c["etapa"], "origen": c["origen"],
         "activo": c["especificacion"]["simbolo"], "temporalidad": c["especificacion"]["temporalidad"],
         "ultimo_motivo": (c["historial"][-1].get("motivo") or "")[:160]}
        for c in filas if c["etapa"] not in ("descartada", PROPUESTA)
    ]
    return {"ok": True, "por_etapa": reg.resumen(), "pruebas_totales": reg.pruebas(),
            "vivas": vivas, "esperan_ok_real": [v["nombre"] for v in vivas if v["etapa"] == "esperando_ok_real"]}


def plan(reg: Registro, puestos: dict[str, str] | None = None) -> dict[str, Any]:
    return {"ok": True, **orquestador.planificar(reg.listar(), puestos or {})}
