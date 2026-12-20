"""Las herramientas de la fabrica para el asistente: dos, para no inflar el prompt.

- `trader_fabrica`: todo lo de todos los dias (proponer y probar, cargar un
  resumen de YouTube, confirmar con el probador, revisar, estado, plan).
- `trader_fabrica_aprobar_real`: aparte, porque es lo unico que toca plata real.

Las velas salen del CSV del exportador (`ruta_velas`, lo mejor: trae el spread
real de cada vela) o, si no hay, del MCP de MT5 por `trader_mt5`
get_chart_history (SIN PROBAR el formato de la respuesta).
"""

from __future__ import annotations

import json
from typing import Any, Literal

from pydantic import BaseModel

from motor_de_voz.fabrica import circuito, datos, evaluacion, servicio
from motor_de_voz.fabrica.registro import Registro, ruta_registro

class Par(BaseModel):
    clave: str
    valor: str | float | int | bool


Accion = Literal["proponer_y_probar", "cargar_resumen", "confirmar_mt5", "revisar_sombra",
                 "revisar_cuenta", "estado", "plan", "codigo_ea", "registrar_propia", "probar_sobreajuste"]

_registro: Registro | None = None


def registro() -> Registro:
    global _registro
    if _registro is None:
        _registro = Registro(ruta_registro())
    return _registro


def _json(datos_: dict[str, Any]) -> str:
    return json.dumps(datos_, ensure_ascii=False, default=str)


def registrar(participante: Any, destino: str) -> list[Any]:
    from livekit.agents import llm

    from motor_de_voz.superherramientas import _rpc

    async def _historial(ruta_velas: str, simbolo: str, temporalidad: str, dias: int, punto: float) -> datos.Historial:
        if ruta_velas:
            h = datos.leer_csv(ruta_velas)
            h.punto = h.punto or punto or None
            h.simbolo = h.simbolo or simbolo
            h.temporalidad = h.temporalidad or temporalidad
            return h
        # La app baja la historia del MCP en tramos y la deja en un CSV de la PC:
        # por RPC no entran 30 dias de velas (tope de 15 KB por respuesta).
        respuesta = await _rpc(participante, destino, "trader_exportar_velas", {
            "simbolo": simbolo, "temporalidad": temporalidad, "dias": max(1, dias),
        })
        ruta = respuesta.get("ruta") if isinstance(respuesta, dict) else None
        if not ruta:
            error = respuesta.get("error") if isinstance(respuesta, dict) else None
            mensaje = (error or {}).get("mensaje") if isinstance(error, dict) else None
            raise datos.DatosInvalidos(
                f"MT5 no entrego las velas: {mensaje or respuesta.get('mensaje') or str(respuesta)[:200]}"
            )
        h = datos.leer_csv(ruta)
        h.punto = h.punto or punto or None
        return h

    @llm.function_tool(
        description=(
            "Fabrica de estrategias. accion: proponer_y_probar (la IA propone 'cantidad' estrategias para "
            "simbolo/temporalidad/horario y cada una pasa el filtro con costos y datos no vistos); "
            "cargar_resumen (ruta de un .md con el resumen de una estrategia de YouTube; si se traduce pasa "
            "enseguida por el mismo filtro, con ruta_velas o velas de MT5); confirmar_mt5 "
            "(nombre + ruta del informe del probador de MT5; si la prueba de sobreajuste dio sobreajustada "
            "no pasa a sombra: forzar_sobreajuste=true SOLO si la persona lo pide en este turno sabiendo el "
            "veredicto); probar_sobreajuste (nombre, con velas: varia cada parametro y hace walk-forward; "
            "veredicto pasa, dudosa o sobreajustada; corre sola al pasar el backtest); revisar_sombra (nombre, con velas nuevas); "
            "revisar_cuenta (nombre + resultados: plata de cada operacion cerrada del EA en demo o real); "
            "estado; plan (que EA va en que cuenta); codigo_ea (el .mq5 de la etapa, para trader_cargar_ea); "
            "registrar_propia (una estrategia que armaron la persona y vos: nombre, tipo, stop_puntos, "
            "tp_puntos, lado y los parametros del tipo en 'parametros' como pares clave/valor, con los "
            "valores que ustedes eligieron; se mide con costos en toda la historia y sigue a MT5, sombra y "
            "demo como las demas; no la discutas ni le cambies numeros). Sirve para sinteticos de Deriv: "
            "el simbolo va con el nombre largo del broker (ej. Volatility 75 Index) y operan 24/7. "
            "ruta_velas: CSV de QH_ExportarVelas (trae spread real); sin eso se piden velas a MT5 y hace "
            "falta spread_puntos y punto. Horas en hora del servidor de MT5. Sube sola a sombra y demo; a "
            "real NUNCA: eso es trader_fabrica_aprobar_real. Conta los resultados tal cual: si nada paso el "
            "filtro, decilo; casi todas las ideas fallan y es lo esperable."
        )
    )
    async def trader_fabrica(
        accion: Accion,
        simbolo: str = "",
        temporalidad: str = "",
        cantidad: int = 3,
        hora_desde: int = -1,
        hora_hasta: int = -1,
        ruta_velas: str = "",
        dias: int = 365,
        punto: float = 0.0,
        spread_puntos: float = 0.0,
        comision_puntos: float = 0.0,
        deslizamiento_puntos: float = 0.0,
        nombre: str = "",
        ruta: str = "",
        resultados: list[float] | None = None,
        tipo: str = "",
        lado: str = "",
        stop_puntos: int = 0,
        tp_puntos: int = 0,
        lote: float = 0.0,
        parametros: list[Par] | None = None,
        autor: str = "",
        forzar_sobreajuste: bool = False,
    ) -> str:
        reg = registro()
        try:
            if accion == "estado":
                return _json(servicio.estado(reg))
            if accion == "plan":
                return _json(servicio.plan(reg))
            if accion == "codigo_ea":
                return _json(servicio.codigo_ea(reg, nombre))
            if accion == "cargar_resumen":
                async def _velas(simbolo_: str, temporalidad_: str) -> datos.Historial:
                    return await _historial(ruta_velas, simbolo_, temporalidad_, dias, punto)

                return _json(await servicio.cargar_resumen(
                    reg, ruta, _velas, spread_puntos=spread_puntos or None, comision_puntos=comision_puntos,
                    deslizamiento_puntos=deslizamiento_puntos))
            if accion == "confirmar_mt5":
                return _json(servicio.confirmar_mt5(reg, nombre, ruta, forzar_sobreajuste=forzar_sobreajuste))
            if accion == "revisar_cuenta":
                return _json(circuito.revisar_cuenta(reg, nombre, [float(x) for x in resultados or []]))
            h = await _historial(ruta_velas, simbolo, temporalidad, dias, punto)
            if accion == "registrar_propia":
                regla = {**{p.clave: p.valor for p in parametros or []}, "nombre": nombre, "tipo": tipo,
                         "lado": lado or None, "stop_puntos": stop_puntos or None, "tp_puntos": tp_puntos or None,
                         "lote": lote or None, "hora_desde": hora_desde if hora_desde >= 0 else None,
                         "hora_hasta": hora_hasta if hora_hasta >= 0 else None}
                return _json(servicio.registrar_propia(
                    reg, regla, h, autor=autor, spread_puntos=spread_puntos or None,
                    comision_puntos=comision_puntos, deslizamiento_puntos=deslizamiento_puntos))
            if accion == "probar_sobreajuste":
                return _json(servicio.probar_sobreajuste(reg, nombre, h, spread_puntos or None, comision_puntos,
                                                         deslizamiento_puntos))
            if accion == "revisar_sombra":
                c = reg.ver(nombre)
                if c is None:
                    return _json({"ok": False, "mensaje": f"no hay estrategia {nombre}"})
                e = circuito.especificacion_de(c)
                spread = spread_puntos or datos.spread_de(h, e)
                if not spread or not h.punto:
                    return _json({"ok": False, "mensaje": "faltan spread_puntos o punto"})
                costos = evaluacion.Costos(spread, comision_puntos, deslizamiento_puntos)
                return _json(circuito.revisar_sombra(reg, nombre, h.velas, h.punto, costos))
            return _json(await servicio.proponer_y_probar(
                reg, h, max(1, min(int(cantidad), 5)), hora_desde=hora_desde, hora_hasta=hora_hasta,
                comision_puntos=comision_puntos, deslizamiento_puntos=deslizamiento_puntos,
                spread_puntos=spread_puntos or None,
            ))
        except (datos.DatosInvalidos, ValueError, OSError) as error:
            return _json({"ok": False, "tipo": "VALIDATION_ERROR", "mensaje": str(error)})

    @llm.function_tool(
        description=(
            "Pasa a cuenta REAL una estrategia de la fabrica que termino la demo y espera el ok. Usala SOLO "
            "si la persona lo dijo en este turno con el nombre de la estrategia y el numero de la cuenta "
            "real; nunca por iniciativa propia ni porque los numeros son buenos. aprobado_por: el nombre de "
            "quien aprueba. Despues hay que poner el EA con trader_operar_ea, que muestra el cartel REAL."
        )
    )
    async def trader_fabrica_aprobar_real(nombre: str, aprobado_por: str, cuenta_real: int) -> str:
        return _json(circuito.aprobar_real(registro(), nombre, aprobado_por, cuenta_real))

    return [trader_fabrica, trader_fabrica_aprobar_real]
