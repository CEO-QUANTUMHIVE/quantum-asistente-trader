"""Lo que hay en el grafico, leido de los datos y no de una foto.

Tres herramientas para el modelo:

- `trader_estructura_precio`: fractales (el ultimo alcista y el ultimo
  bajista), swings, tendencia y Fibonacci del ultimo tramo, calculados con las
  velas del grafico de TradingView que la persona tiene abierto, o con velas
  de MT5 si se pide un simbolo y una temporalidad.
- `trader_leer_dibujos`: lo que la persona dibujo en TradingView, con sus
  puntos (precio y hora) y, si es un Fibonacci, sus niveles y su 50 %.
- `trader_fibonacci`: los niveles entre dos precios.

Ademas, `cambios` arma la nota de "desde tu ultimo mensaje dibujaste..." que
el agente pega en cada turno mientras se comparte la pantalla.

Los dibujos de MT5 (objetos del grafico) no se pueden leer: el paquete
MetaTrader5 de Python no tiene funciones de objetos, solo MQL5. Si hace falta,
va un indicador MQL5 que los exporte (pendiente).
"""

from __future__ import annotations

import json
import logging
from datetime import datetime, timezone
from typing import Any

from motor_de_voz.analisis_tecnico import estructura

logger = logging.getLogger("motor-de-voz.vista-grafico")

# Dias de velas de MT5 por temporalidad: unas 300 velas, sin pedir de mas.
DIAS_MT5 = {"M1": 1, "M5": 2, "M15": 4, "M30": 7, "H1": 14, "H4": 50, "D1": 300}
VELAS_TV = 120  # el RPC con la app no pasa de 15 KB
MAX_VELAS = 300
MAX_DIBUJOS_EN_NOTA = 5


def hora(t: Any) -> Any:
    """Unix (segundos o ms) a texto UTC; lo demas queda como vino."""
    if isinstance(t, (int, float)) and t > 1e9:
        segundos = t / 1000 if t > 1e12 else t
        return datetime.fromtimestamp(segundos, tz=timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    return t


def _con_horas(resumen: dict[str, Any]) -> dict[str, Any]:
    for clave in ("fractal_alcista", "fractal_bajista"):
        if resumen.get(clave):
            resumen[clave]["time"] = hora(resumen[clave]["time"])
    for s in resumen.get("swings", []):
        s["time"] = hora(s["time"])
    fib = resumen.get("fibonacci_ultimo_tramo")
    if fib:
        fib["desde_time"], fib["hasta_time"] = hora(fib["desde_time"]), hora(fib["hasta_time"])
    resumen["ultima_vela"] = hora(resumen.get("ultima_vela"))
    return resumen


# --- Dibujos de TradingView -------------------------------------------------


def _es_fibonacci(tipo: str) -> bool:
    return "fib" in (tipo or "").lower()


def describir_dibujos(respuesta: Any) -> list[dict[str, Any]]:
    """Normaliza la respuesta de la app; a un Fibonacci le suma sus niveles."""
    if not isinstance(respuesta, dict) or respuesta.get("success") is not True:
        raise ValueError(
            (respuesta or {}).get("error") if isinstance(respuesta, dict) else "respuesta ilegible"
        )
    salida = []
    for d in respuesta.get("dibujos") or []:
        if not isinstance(d, dict):
            continue
        puntos = []
        for p in d.get("puntos") or []:
            if isinstance(p, dict) and isinstance(p.get("price"), (int, float)):
                puntos.append({"precio": float(p["price"]), "time": hora(p.get("time"))})
        item: dict[str, Any] = {"id": str(d.get("id", "")), "tipo": str(d.get("type") or "?"), "puntos": puntos}
        if d.get("text"):
            item["texto"] = str(d["text"])[:60]
        if _es_fibonacci(item["tipo"]) and len(puntos) >= 2 and puntos[0]["precio"] != puntos[1]["precio"]:
            fib = estructura.fibonacci(puntos[0]["precio"], puntos[1]["precio"])
            item["niveles"] = fib["niveles"]
            item["50%"] = fib["50%"]
        salida.append(item)
    return salida


def texto_dibujo(d: dict[str, Any]) -> str:
    puntos = d.get("puntos") or []
    if not puntos:
        return f"un {d['tipo']}"
    if len(puntos) == 1:
        base = f"un {d['tipo']} en {puntos[0]['precio']:g}"
    else:
        a, b = puntos[0], puntos[-1]
        base = f"un {d['tipo']} de {a['precio']:g} ({a['time']}) a {b['precio']:g} ({b['time']})"
    if "50%" in d:
        base += f", con el 50 % en {d['50%']:g}"
    return base


def cambios(previos: dict[str, dict[str, Any]] | None, actuales: list[dict[str, Any]]) -> list[str]:
    """Lo que cambio en los dibujos desde la lectura anterior, en frases cortas."""
    ahora = {d["id"]: d for d in actuales}
    if previos is None:
        if not actuales:
            return []
        lista = "; ".join(texto_dibujo(d) for d in actuales[-MAX_DIBUJOS_EN_NOTA:])
        return [f"En el gráfico de TradingView hay {len(actuales)} dibujo(s): {lista}."]
    frases = []
    for id_, d in ahora.items():
        if id_ not in previos:
            frases.append(f"La persona dibujó {texto_dibujo(d)}.")
        elif previos[id_].get("puntos") != d.get("puntos"):
            frases.append(f"La persona movió {texto_dibujo(d)}.")
    for id_, d in previos.items():
        if id_ not in ahora:
            frases.append(f"La persona borró {texto_dibujo(d)}.")
    return frases[:MAX_DIBUJOS_EN_NOTA]


# --- Velas -----------------------------------------------------------------


def velas_de_tradingview(respuesta: Any) -> list[dict[str, Any]]:
    if not isinstance(respuesta, dict) or respuesta.get("success") is not True:
        raise ValueError(
            (respuesta or {}).get("error", "TradingView no devolvió velas")
            if isinstance(respuesta, dict)
            else "TradingView no devolvió velas"
        )
    velas = respuesta.get("bars")
    if not isinstance(velas, list) or not velas:
        raise ValueError("TradingView no devolvió velas")
    return velas


def _json(datos: dict[str, Any]) -> str:
    return json.dumps(datos, ensure_ascii=False, default=str)


def registrar(participante: Any, destino: str) -> list[Any]:
    from livekit.agents import llm

    from motor_de_voz.fabrica import datos as datos_fabrica
    from motor_de_voz.superherramientas import _rpc

    async def _velas(simbolo: str, temporalidad: str) -> tuple[list[Any], str]:
        if simbolo.strip() and temporalidad.strip():
            tf = temporalidad.strip().upper()
            if tf not in DIAS_MT5:
                raise ValueError(f"temporalidad: una de {', '.join(DIAS_MT5)}")
            respuesta = await _rpc(participante, destino, "trader_exportar_velas", {
                "simbolo": simbolo.strip(), "temporalidad": tf, "dias": DIAS_MT5[tf],
            })
            ruta = respuesta.get("ruta") if isinstance(respuesta, dict) else None
            if not ruta:
                raise ValueError(f"MT5 no entregó las velas: {str(respuesta)[:200]}")
            h = datos_fabrica.leer_csv(ruta)
            return list(h.velas[-MAX_VELAS:]), f"MT5 {h.simbolo or simbolo} {tf}"
        respuesta = await _rpc(participante, destino, "trader_obtener_ohlcv", {"limite": VELAS_TV})
        return velas_de_tradingview(respuesta), "TradingView, el gráfico abierto"

    @llm.function_tool(
        description=(
            "Estructura del precio CALCULADA con velas reales: ultimo fractal alcista y bajista (Bill Williams, "
            "como el indicador Fractals de MT5), swings, tendencia (maximos y minimos mas altos o mas bajos) y "
            "Fibonacci del ultimo tramo con su 50 %. Sin simbolo usa el grafico de TradingView que la persona "
            "tiene abierto; con simbolo y temporalidad (M1 M5 M15 M30 H1 H4 D1) usa velas de MT5. Usala SIEMPRE "
            "que hablen de fractales, swings, tendencia, maximos, minimos, retrocesos o el 50 %: nunca los leas "
            "de una imagen ni los supongas."
        )
    )
    async def trader_estructura_precio(simbolo: str = "", temporalidad: str = "", fractal_velas: int = 2) -> str:
        try:
            velas, fuente = await _velas(simbolo, temporalidad)
            resumen = estructura.resumir(velas, n=min(max(int(fractal_velas), 1), 5))
        except (ValueError, TypeError) as error:
            return _json({"success": False, "error": str(error)})
        return _json({"success": True, "fuente": fuente, **_con_horas(resumen)})

    @llm.function_tool(
        description=(
            "Lee los dibujos que la persona hizo en el grafico de TradingView (lineas, niveles, rectangulos, "
            "Fibonacci...) con sus puntos reales: precio y hora de cada punta. A un Fibonacci le calcula sus "
            "niveles y el 50 %. Usala antes de decir que ves o no ves un dibujo. Los dibujos de MT5 no se pueden "
            "leer todavia."
        )
    )
    async def trader_leer_dibujos() -> str:
        respuesta = await _rpc(participante, destino, "trader_leer_dibujos")
        try:
            dibujos = describir_dibujos(respuesta)
        except ValueError as error:
            return _json({"success": False, "error": str(error) or "No pude leer los dibujos."})
        return _json({"success": True, "fuente": "TradingView", "cantidad": len(dibujos), "dibujos": dibujos})

    @llm.function_tool(
        description=(
            "Niveles de Fibonacci entre dos precios: desde_precio es el inicio del tramo y hasta_precio el final "
            "(el retroceso se mide desde el final, como en TradingView). Devuelve 0, 23.6, 38.2, 50, 61.8, 78.6, "
            "100, 127.2 y 161.8 %. El 50 % es el punto medio."
        )
    )
    async def trader_fibonacci(desde_precio: float, hasta_precio: float) -> str:
        try:
            return _json({"success": True, **estructura.fibonacci(desde_precio, hasta_precio)})
        except (ValueError, TypeError) as error:
            return _json({"success": False, "error": str(error)})

    return [trader_estructura_precio, trader_leer_dibujos, trader_fibonacci]


async def leer_dibujos_crudo(participante: Any, destino: str) -> list[dict[str, Any]] | None:
    """Para la nota del turno: los dibujos actuales, o None si no se pudieron leer."""
    from motor_de_voz.superherramientas import _rpc

    try:
        return describir_dibujos(await _rpc(participante, destino, "trader_leer_dibujos"))
    except Exception:  # noqa: BLE001 - sin TradingView no hay nota, la charla sigue
        logger.debug("no se pudieron leer los dibujos para la nota del turno", exc_info=True)
        return None
