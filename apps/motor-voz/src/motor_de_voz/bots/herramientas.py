"""Las herramientas de bots para el modelo: generar un EA y hacerle backtest.

- `trader_generar_ea`: arma el .mq5 y lo guarda en la carpeta de EAs de la
  PC (EAS_DIR). Copiarlo a MQL5/Experts y compilarlo es un paso aparte.
- `trader_backtest`: lee las velas del grafico activo de TradingView
  (`trader_obtener_ohlcv`, hasta 500) y corre la estrategia sobre ellas.

Ninguna de las dos opera: generar un archivo y medir sobre historia no toca
la cuenta. Las funciones de abajo (`generar_y_guardar`, `backtest_sobre`)
no importan livekit: el test las ejercita sin red.
"""

from __future__ import annotations

import json
import pathlib
from typing import Any, Literal

from motor_de_voz.bots import backtest, mql5
from motor_de_voz.bots.especificacion import EspecificacionInvalida, validar

MAX_VELAS = 500  # el tope de trader_obtener_ohlcv en servicio.ts

# A nivel de modulo: con `from __future__ import annotations` livekit resuelve
# las anotaciones con get_type_hints, que no ve alias locales de una funcion.
Tipo = Literal["cruce_medias", "rsi", "ruptura"]
Lado = Literal["compra", "venta", "ambos"]
Temporalidad = Literal["M1", "M5", "M15", "M30", "H1", "H4", "D1"]
TipoMedia = Literal["ema", "sma"]


def generar_y_guardar(datos: dict[str, Any], carpeta: pathlib.Path) -> dict[str, Any]:
    try:
        especificacion = validar(datos)
    except EspecificacionInvalida as error:
        return {"ok": False, "tipo": "VALIDATION_ERROR", "mensaje": str(error)}
    codigo = mql5.generar(especificacion)
    try:
        carpeta.mkdir(parents=True, exist_ok=True)
        archivo = carpeta / f"{especificacion.nombre}.mq5"
        archivo.write_text(codigo, encoding="utf-8")
    except OSError as error:
        return {"ok": False, "tipo": "ESCRITURA_ERROR", "mensaje": f"No se pudo guardar el EA: {error}"}
    return {
        "ok": True,
        "archivo": str(archivo),
        "estrategia": especificacion.describir(),
        "lineas": codigo.count("\n") + 1,
        "siguiente_paso": "Copiarlo a la carpeta MQL5/Experts del terminal, compilarlo en "
        "MetaEditor y probarlo en el probador de estrategias de MT5 antes de una cuenta demo. "
        "Solo arranca en cuentas demo (InpSoloDemo).",
    }


def _simbolo_sin_prefijo(simbolo: str) -> str:
    return simbolo.split(":")[-1].upper()


def backtest_sobre(
    datos: dict[str, Any],
    estado_grafico: dict[str, Any],
    ohlcv: dict[str, Any],
    punto: float | None,
    spread_puntos: float,
) -> dict[str, Any]:
    """Corre el backtest con lo que devolvio TradingView. Nunca inventa velas."""
    try:
        especificacion = validar(datos)
    except EspecificacionInvalida as error:
        return {"ok": False, "tipo": "VALIDATION_ERROR", "mensaje": str(error)}
    if ohlcv.get("success") is not True:
        return {
            "ok": False,
            "tipo": "TRADINGVIEW_ERROR",
            "mensaje": ohlcv.get("error") or ohlcv.get("mensaje") or "TradingView no devolvio velas.",
        }
    try:
        velas = backtest.velas_desde(ohlcv.get("bars") or [])
        resultado = backtest.correr(especificacion, velas, punto=punto, spread_puntos=spread_puntos)
    except ValueError as error:
        return {"ok": False, "tipo": "VALIDATION_ERROR", "mensaje": str(error)}

    advertencias = resultado["advertencias"]
    simbolo_grafico = str(estado_grafico.get("symbol") or "")
    resolucion = str(estado_grafico.get("resolution") or "")
    if not simbolo_grafico or not resolucion:
        advertencias.insert(
            0,
            "No se pudo confirmar el simbolo y la temporalidad del grafico: las velas son las del "
            "grafico activo de TradingView, sea cual sea.",
        )
    else:
        esperado = _simbolo_sin_prefijo(especificacion.simbolo)
        if esperado not in _simbolo_sin_prefijo(simbolo_grafico):
            advertencias.insert(
                0,
                f"El grafico activo es {simbolo_grafico} y la estrategia es para "
                f"{especificacion.simbolo}: el backtest corrio sobre {simbolo_grafico}.",
            )
        if resolucion.upper() not in {
            especificacion.resolucion_tradingview.upper(),
            especificacion.resolucion_tradingview.upper().lstrip("1"),
        }:
            advertencias.insert(
                0,
                f"El grafico activo esta en {resolucion} y la estrategia es {especificacion.temporalidad}: "
                "cambia la temporalidad del grafico y repeti el backtest.",
            )
    if len(velas) < MAX_VELAS:
        advertencias.append(
            f"Se usaron {len(velas)} velas (TradingView entrega hasta {MAX_VELAS}): para algo serio, "
            "el probador de estrategias de MT5 con mas historia."
        )
    return {"ok": True, "fuente": "tradingview", "grafico": simbolo_grafico, "resolucion": resolucion, **resultado}


def registrar(participante: Any, destino: str, carpeta_eas: str) -> list[Any]:
    from livekit.agents import llm

    from motor_de_voz.superherramientas import _rpc

    carpeta = pathlib.Path(carpeta_eas)

    def _datos(**valores: Any) -> dict[str, Any]:
        return {k: v for k, v in valores.items() if v is not None}

    @llm.function_tool(
        description=(
            "Genera un Expert Advisor (codigo MQL5) para MetaTrader 5 a partir de una estrategia "
            "simple y lo guarda como archivo .mq5 en la PC. Tipos: cruce_medias (cruce de medias "
            "rapida/lenta), rsi (sale de sobreventa compra, de sobrecompra vende), ruptura (cierre "
            "fuera del rango de las ultimas N velas). Sale por SL/TP en puntos. No opera ni compila: "
            "deja el archivo. El EA solo arranca en cuentas demo. Antes de generarlo confirma con la "
            "persona los parametros; no inventes stops ni lotes."
        )
    )
    async def trader_generar_ea(
        nombre: str,
        simbolo: str,
        temporalidad: Temporalidad,
        tipo: Tipo,
        lado: Lado = "ambos",
        lote: float = 0.01,
        stop_puntos: int = 300,
        tp_puntos: int = 600,
        media_rapida: int = 9,
        media_lenta: int = 21,
        tipo_media: TipoMedia = "ema",
        rsi_periodo: int = 14,
        rsi_sobreventa: float = 30.0,
        rsi_sobrecompra: float = 70.0,
        ruptura_velas: int = 20,
    ) -> str:
        datos = _datos(
            nombre=nombre, simbolo=simbolo, temporalidad=temporalidad, tipo=tipo, lado=lado, lote=lote,
            stop_puntos=stop_puntos, tp_puntos=tp_puntos, media_rapida=media_rapida,
            media_lenta=media_lenta, tipo_media=tipo_media, rsi_periodo=rsi_periodo,
            rsi_sobreventa=rsi_sobreventa, rsi_sobrecompra=rsi_sobrecompra, ruptura_velas=ruptura_velas,
        )
        return json.dumps(generar_y_guardar(datos, carpeta), ensure_ascii=False)

    @llm.function_tool(
        description=(
            "Backtest rapido de una estrategia simple (mismos tipos que trader_generar_ea) sobre las "
            "velas del grafico ACTIVO de TradingView (hasta 500). Devuelve operaciones, tasa de "
            "acierto, puntos netos, factor de beneficio, drawdown y advertencias. Es una aproximacion "
            "sin ticks ni comisiones: decilo, y deci las advertencias. El grafico tiene que estar en "
            "el simbolo y la temporalidad de la estrategia. punto: tamano del punto del simbolo en MT5 "
            "(si no lo sabes, dejalo vacio y avisa que se dedujo)."
        )
    )
    async def trader_backtest(
        nombre: str,
        simbolo: str,
        temporalidad: Temporalidad,
        tipo: Tipo,
        lado: Lado = "ambos",
        stop_puntos: int = 300,
        tp_puntos: int = 600,
        media_rapida: int = 9,
        media_lenta: int = 21,
        tipo_media: TipoMedia = "ema",
        rsi_periodo: int = 14,
        rsi_sobreventa: float = 30.0,
        rsi_sobrecompra: float = 70.0,
        ruptura_velas: int = 20,
        velas: int = MAX_VELAS,
        punto: float | None = None,
        spread_puntos: float = 0.0,
    ) -> str:
        datos = _datos(
            nombre=nombre, simbolo=simbolo, temporalidad=temporalidad, tipo=tipo, lado=lado,
            stop_puntos=stop_puntos, tp_puntos=tp_puntos, media_rapida=media_rapida,
            media_lenta=media_lenta, tipo_media=tipo_media, rsi_periodo=rsi_periodo,
            rsi_sobreventa=rsi_sobreventa, rsi_sobrecompra=rsi_sobrecompra, ruptura_velas=ruptura_velas,
        )
        cantidad = max(3, min(int(velas), MAX_VELAS))
        estado = await _rpc(participante, destino, "trader_estado_grafico")
        ohlcv = await _rpc(participante, destino, "trader_obtener_ohlcv", {"limite": cantidad})
        return json.dumps(
            backtest_sobre(datos, estado, ohlcv, punto, max(0.0, float(spread_puntos))),
            ensure_ascii=False,
        )

    return [trader_generar_ea, trader_backtest]
