"""Las herramientas de bots para el modelo: crear un EA, probarlo y ponerlo a operar.

El codigo del EA se arma aca (`mql5.py`); todo lo que toca MetaTrader 5 lo hace
la app de escritorio (`bots-mt5.ts`): guardarlo en MQL5/Experts, compilarlo,
correr el probador de estrategias y ponerlo en un grafico.

- `trader_generar_ea`: arma el EA, lo instala y lo compila.
- `trader_probar_ea`: backtest en el probador de MT5. Es el que vale.
- `trader_operar_ea`: lo pone a operar en la cuenta demo, con cartel de Windows.
- `trader_detener_ea` y `trader_estado_ea`.
- `trader_backtest`: aproximacion rapida sobre las velas de TradingView.

`generar` y `backtest_sobre` no importan livekit: el test las ejercita sin red.
"""

from __future__ import annotations

import asyncio
import base64
import gzip
import json
import logging
import re
import time
import zlib
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

from motor_de_voz import evaluar_backtest
from motor_de_voz.bots import backtest, mql5
from motor_de_voz.bots.especificacion import EspecificacionInvalida, coherencia, validar

logger = logging.getLogger("motor-de-voz.bots")

MAX_VELAS = 500  # el tope de trader_obtener_ohlcv en servicio.ts

# A nivel de modulo: con `from __future__ import annotations` livekit resuelve
# las anotaciones con get_type_hints, que no ve alias locales de una funcion.
Tipo = Literal["cruce_medias", "rsi", "ruptura", "bollinger_rebote"]
Lado = Literal["compra", "venta", "ambos"]
Temporalidad = Literal["M1", "M5", "M15", "M30", "H1", "H4", "D1"]
TipoMedia = Literal["ema", "sma"]
# Groq valida contra el esquema: el modelo a veces manda "false" como texto y la
# llamada se rechaza entera (prueba en la PC, 20/12/2026). Se aceptan las dos.
SiNo = bool | Literal["si", "no", "true", "false"]


def si_no(valor: Any) -> bool:
    if isinstance(valor, str):
        return valor.strip().lower() in ("si", "sí", "true", "1")
    return bool(valor)


# Probar o poner a operar reinicia MetaTrader y espera el clic de la persona.
# La herramienta contesta enseguida, asi la charla no queda muda, y una tarea
# en segundo plano pregunta como va y le pasa el final al agente.
ESPERA_TRABAJO_S = 20 * 60
CADA_CUANTO_S = 3
FALLOS_SEGUIDOS = 3
RECORDAR_CARTEL_S = 20


_HORARIO = re.compile(
    r"(?:\bde|\bentre|\bdesde)\s+(?:las\s+)?(\d{1,2})(?:[:.]\d{2})?\s*(?:hs|h|horas)?\s*"
    r"(?:a|y|hasta)\s+(?:las\s+)?(\d{1,2})(?:[:.]\d{2})?\b",
    re.IGNORECASE,
)


def horario_pedido(texto: str) -> tuple[int, int] | None:
    """"de 16 a 18", "entre las 9 y las 11": el horario que dijo la persona."""
    m = _HORARIO.search(texto or "")
    if not m:
        return None
    a, b = int(m.group(1)), int(m.group(2))
    return (a, b) if a <= 23 and b <= 24 and a != b else None


def a_hora_servidor(hora: int, diferencia_persona: int, diferencia_servidor: int) -> int:
    """Hora de la persona a hora del servidor (diferencias con UTC, en horas)."""
    return (hora - diferencia_persona + diferencia_servidor) % 24


def diferencia_servidor(respuesta: Any) -> int | None:
    """Horas entre el servidor del broker y UTC, de get_time_information.

    El servidor da la hora del ultimo tick: con el mercado cerrado puede estar
    vieja. Si no cae cerca de una hora justa, no se usa.
    """
    dato = respuesta.get("resultado", respuesta) if isinstance(respuesta, dict) else None
    if not isinstance(dato, dict):
        return None

    def _momento(valor: Any) -> datetime | None:
        if isinstance(valor, (int, float)) and valor > 0:
            return datetime.fromtimestamp(float(valor), UTC)
        if isinstance(valor, str) and valor.strip():
            try:
                d = datetime.fromisoformat(valor.strip().replace("Z", "+00:00"))
            except ValueError:
                return None
            return d if d.tzinfo else d.replace(tzinfo=UTC)
        return None

    utc = _momento(dato.get("utc_time"))
    servidor = _momento(dato.get("trade_server_last_known_time") or dato.get("trade_server_time"))
    if utc is None or servidor is None:
        return None
    horas = (servidor - utc).total_seconds() / 3600
    redondo = round(horas)
    if abs(horas - redondo) > 0.25 or abs(redondo) > 14:
        return None
    return redondo


def para_rpc(pedido: dict[str, Any]) -> dict[str, Any]:
    """El codigo del EA va comprimido: un pedido por RPC no pasa de 15 KB y el EA
    generado ya andaba por 13 KB. La app lo descomprime (`codigoDelPedido`)."""
    codigo = pedido.get("codigo")
    if not isinstance(codigo, str):
        return pedido
    sin_codigo = {k: v for k, v in pedido.items() if k != "codigo"}
    return {**sin_codigo, "codigo_gz": base64.b64encode(gzip.compress(codigo.encode("utf-8"))).decode("ascii")}


def generar(datos: dict[str, Any], pedido: str = "") -> dict[str, Any]:
    """El pedido para la app: el codigo y lo que hay que saber del bot.

    `pedido`: lo que pidio la persona, en sus palabras. Si pide algo que el
    generador no sabe (o el nombre dice otra regla), no se genera nada.
    """
    # Un numero magico por bot: con el mismo se mezclarian sus resultados.
    datos = {"magic": zlib.crc32(str(datos.get("nombre")).encode()) % 2_147_483_646 + 1, **datos}
    try:
        e = validar(datos)
    except EspecificacionInvalida as error:
        return {"ok": False, "tipo": "VALIDATION_ERROR", "mensaje": str(error)}
    motivo = coherencia(e, pedido)
    if motivo:
        return {"ok": False, "tipo": "NO_SE_GENERAR", "mensaje": motivo}
    pedido_horario = horario_pedido(pedido)
    if pedido_horario and not e.con_horario:
        return {"ok": False, "tipo": "FALTA_HORARIO",
                "mensaje": f"la persona pidio operar de {pedido_horario[0]} a {pedido_horario[1]}: pasa "
                           "hora_desde y hora_hasta; sin horario no se genera."}
    return {
        "ok": True,
        "nombre": e.nombre,
        "codigo": mql5.generar(e),
        "simbolo": e.simbolo,
        "temporalidad": e.temporalidad,
        "lote": e.lote,
        "stop_puntos": e.stop_puntos,
        "tp_puntos": e.tp_puntos,
        "estrategia": e.describir(),
    }


async def esperar_trabajo(preguntar: Any, recordar: Any = None) -> dict[str, Any] | None:
    """El trabajo terminado, o None si se corto la comunicacion o el tiempo.

    `recordar()` se llama UNA vez si el cartel de Windows sigue sin respuesta
    despues de RECORDAR_CARTEL_S: el 20/12/2026 una prueba parecio tardar 5
    minutos y era el cartel esperando detras de MetaTrader.
    """
    vence = time.monotonic() + ESPERA_TRABAJO_S
    recordar_en = time.monotonic() + RECORDAR_CARTEL_S
    fallos = 0
    while time.monotonic() < vence:
        trabajo = (await preguntar()).get("trabajo")
        if isinstance(trabajo, dict):
            fallos = 0
            if trabajo.get("fase") == "esperando_confirmacion" and recordar is not None and time.monotonic() >= recordar_en:
                recordar()
                recordar = None
            if trabajo.get("fase") not in ("esperando_confirmacion", "corriendo"):
                return trabajo
        else:
            fallos += 1
            if fallos >= FALLOS_SEGUIDOS:
                return None
        await asyncio.sleep(CADA_CUANTO_S)
    return None


def agregar_veredicto(trabajo: dict[str, Any]) -> dict[str, Any]:
    """Suma si el resultado pudo ser suerte, leido del informe de MT5."""
    resultado = trabajo.get("resultado")
    informe = resultado.get("informe") if isinstance(resultado, dict) else None
    if not informe:
        return trabajo
    limpio = {k: v for k, v in resultado.items() if k != "informe"}
    try:
        r = evaluar_backtest.evaluar_archivo(informe)
        limpio |= {"veredicto": r["veredicto"], "probabilidad_azar": r["probabilidad_azar"]}
    except (evaluar_backtest.InformeIlegible, OSError) as error:
        logger.warning("no pude evaluar el informe del probador: %s", error)
    return {**trabajo, "resultado": limpio}


def aviso_final(trabajo: dict[str, Any]) -> str:
    """La instruccion para que el agente cuente como termino."""
    nombre = trabajo.get("nombre")
    que = "La prueba" if trabajo.get("tipo") == "backtest" else "Poner a operar"
    fase = trabajo.get("fase")
    if fase == "cancelado":
        return f"{que} del bot {nombre}: la persona lo cancelo en el cartel. Decilo en una frase, sin insistir."
    if fase == "error":
        return f"{que} del bot {nombre} fallo. Conta el motivo tal cual, sin adornar: {trabajo.get('motivo')}"
    datos = json.dumps(trabajo.get("resultado"), ensure_ascii=False)
    if trabajo.get("tipo") == "backtest":
        return (
            f"Termino la prueba del bot {nombre} en MetaTrader 5. Resultado: {datos}. Contalo corto: si gano o "
            "perdio y cuanto, cuantas operaciones, factor de beneficio y caida maxima. Si perdio, decilo sin "
            "suavizarlo. Si viene un veredicto, decilo tal cual, sin hacerlo sonar mejor."
        )
    return (
        f"Termino de ponerse el bot {nombre} en MetaTrader 5. Resultado: {datos}. Solo esta operando si "
        "puede_abrir_operaciones es true; si hay un aviso, leelo. Deci en que cuenta y que si cierra "
        "MetaTrader el bot deja de operar."
    )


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


def registrar(participante: Any, destino: str, avisar: Any = None) -> list[Any]:
    """`avisar(instruccion)` hace hablar al agente cuando termina un trabajo largo."""
    from livekit.agents import llm

    from motor_de_voz.superherramientas import _rpc

    def _datos(**valores: Any) -> dict[str, Any]:
        return {k: v for k, v in valores.items() if v is not None}

    @llm.function_tool(
        description=(
            "Crea un bot (Expert Advisor) para MetaTrader 5 a partir de una estrategia simple: arma el "
            "codigo, lo instala en el MetaTrader de la persona y lo compila. SOLO sabe estos tipos: "
            "cruce_medias (cruce de medias rapida/lenta), rsi (sale de sobreventa compra, de sobrecompra "
            "vende), ruptura (cierre fuera del rango de las ultimas N velas) y bollinger_rebote (la vela "
            "pincha una Banda de Bollinger con la mecha y cierra adentro: compra abajo, vende arriba). "
            "Si la persona pide otra cosa, NO la reemplaces por uno de estos tipos: decile que no sabes "
            "generarla. regla_pedida: lo que pidio la persona, en sus palabras; si no coincide con el "
            "tipo, no se genera. stop_puntos y tp_puntos en PUNTOS del simbolo: sacalos de la estrategia "
            "activa (trader_cargar_estrategia) o preguntaselos a la persona; nunca los inventes. Un stop "
            "menor a 3 veces el spread se rechaza. No opera. Devuelve la regla exacta del EA, el simbolo "
            "del broker y cuanta plata es el stop y el take profit: decilo todo. Repetir el nombre "
            "reemplaza el bot anterior. Si la persona dijo un horario (ej. de 16 a 18), pasalo en "
            "hora_desde y hora_hasta, en su hora (horario_en=persona): el codigo lo pasa a la hora del "
            "servidor; sin eso el bot no se genera."
        )
    )
    async def trader_generar_ea(
        nombre: str,
        simbolo: str,
        temporalidad: Temporalidad,
        tipo: Tipo,
        regla_pedida: str,
        stop_puntos: int,
        tp_puntos: int,
        lado: Lado = "ambos",
        lote: float = 0.01,
        bollinger_periodo: int = 20,
        bollinger_desviaciones: float = 2.0,
        media_rapida: int = 9,
        media_lenta: int = 21,
        tipo_media: TipoMedia = "ema",
        rsi_periodo: int = 14,
        rsi_sobreventa: float = 30.0,
        rsi_sobrecompra: float = 70.0,
        ruptura_velas: int = 20,
        hora_desde: int = -1,
        hora_hasta: int = -1,
        horario_en: Literal["persona", "servidor"] = "persona",
    ) -> str:
        if hora_desde >= 0 and hora_hasta >= 0 and horario_en == "persona":
            dif_servidor = diferencia_servidor(await _rpc(participante, destino, "trader_mt5", {
                "herramienta": "get_time_information", "argumentos": {}}))
            if dif_servidor is None:
                return json.dumps({"ok": False, "tipo": "SIN_HORA_SERVIDOR", "mensaje": (
                    "No pude leer la hora del servidor del broker (con el mercado cerrado puede estar vieja). "
                    "Pedile a la persona el horario en hora del servidor de MT5 y usa horario_en=servidor.")},
                    ensure_ascii=False)
            dif_persona = round((datetime.now().astimezone().utcoffset() or timedelta()).total_seconds() / 3600)
            hora_desde = a_hora_servidor(hora_desde, dif_persona, dif_servidor)
            hora_hasta = a_hora_servidor(hora_hasta, dif_persona, dif_servidor)
        datos = _datos(
            nombre=nombre, simbolo=simbolo, temporalidad=temporalidad, tipo=tipo, lado=lado, lote=lote,
            stop_puntos=stop_puntos, tp_puntos=tp_puntos, media_rapida=media_rapida,
            media_lenta=media_lenta, tipo_media=tipo_media, rsi_periodo=rsi_periodo,
            rsi_sobreventa=rsi_sobreventa, rsi_sobrecompra=rsi_sobrecompra, ruptura_velas=ruptura_velas,
            bollinger_periodo=bollinger_periodo, bollinger_desviaciones=bollinger_desviaciones,
            hora_desde=hora_desde if hora_desde >= 0 else None, hora_hasta=hora_hasta if hora_hasta >= 0 else None,
        )
        pedido = generar(datos, regla_pedida)
        if pedido.pop("ok") is not True:
            return json.dumps({"ok": False, **pedido}, ensure_ascii=False)
        respuesta = await _rpc(participante, destino, "trader_instalar_ea", para_rpc(pedido))
        if isinstance(respuesta, dict) and respuesta.get("ok"):
            respuesta = {**respuesta, "regla_del_ea": pedido["estrategia"],
                         "decir": "Contale a la persona la regla exacta que usa el EA."}
        return json.dumps(respuesta, ensure_ascii=False)

    @llm.function_tool(
        description=(
            "Carga en MetaTrader 5 un EA que la persona ya tiene como archivo .mq5 (de cualquier estrategia), "
            "lo compila y lo deja listo para trader_probar_ea. Necesita la ruta completa del archivo, el "
            "simbolo y la temporalidad: si falta algo, pedilo, o decile que lo cargue desde el panel, en la "
            "pestana Trading algoritmico. No opera. Si no compila, deci los errores tal cual."
        )
    )
    async def trader_cargar_ea(
        archivo: str, simbolo: str, temporalidad: Temporalidad, nombre: str | None = None
    ) -> str:
        datos = _datos(archivo=archivo, simbolo=simbolo, temporalidad=temporalidad, nombre=nombre)
        return json.dumps(await _rpc(participante, destino, "trader_cargar_ea", datos), ensure_ascii=False)

    async def _preguntar() -> dict[str, Any]:
        return await _rpc(participante, destino, "trader_estado_ea")

    # asyncio guarda las tareas con referencia debil: sin esto se pueden perder.
    tareas: set[asyncio.Task[None]] = set()

    async def _contar_al_terminar() -> None:
        def _recordar() -> None:
            if avisar is not None:
                avisar(
                    "El cartel de Windows para el bot sigue esperando respuesta. Decile en una frase que lo "
                    "acepte o lo cancele: puede estar detras de MetaTrader."
                )

        trabajo = await esperar_trabajo(_preguntar, _recordar)
        if trabajo is None:
            logger.warning("perdi de vista el trabajo del bot: no puedo avisar como termino")
        elif avisar is not None:
            avisar(aviso_final(await asyncio.to_thread(agregar_veredicto, trabajo)))

    def _arranco(inicio: dict[str, Any]) -> str:
        if "fase" in inicio:
            tarea = asyncio.create_task(_contar_al_terminar())
            tareas.add(tarea)
            tarea.add_done_callback(tareas.discard)
            inicio = {
                **inicio,
                "que_decir": "Pedile que acepte el cartel de Windows. Todavia no hay resultado: no lo "
                "inventes ni consultes el estado, te va a llegar un aviso cuando termine.",
            }
        return json.dumps(inicio, ensure_ascii=False)

    @llm.function_tool(
        description=(
            "Backtest de un bot ya creado en el probador de estrategias de MetaTrader 5, con la historia "
            "del broker. Es el resultado que vale. Abre un cartel de Windows porque MetaTrader se cierra y "
            "se vuelve a abrir: avisale a la persona que lo acepte. Fechas AAAA-MM-DD; sin fechas, el "
            "ultimo ano. ticks_reales solo si la persona lo pide: es lento y baja mucho al disco. Arranca la prueba y vuelve "
            "enseguida SIN el resultado: ese llega despues como aviso."
        )
    )
    async def trader_probar_ea(
        nombre: str,
        desde: str | None = None,
        hasta: str | None = None,
        deposito: float = 10_000,
        ticks_reales: SiNo = False,
    ) -> str:
        datos = _datos(nombre=nombre, desde=desde, hasta=hasta, deposito=deposito, ticks_reales=si_no(ticks_reales))
        return _arranco(await _rpc(participante, destino, "trader_probar_ea", datos))

    @llm.function_tool(
        description=(
            "Pone un bot ya creado a operar SOLO en la cuenta demo abierta en MetaTrader 5. Usala siempre que la "
            "persona lo pida, y solo si lo pide en este turno. Abre un cartel de Windows con cuenta, simbolo y lote, y sin esa "
            "confirmacion no pasa nada. Cuentas con dinero real: no se puede. Vuelve enseguida: si quedo "
            "operando o no llega despues como aviso."
        )
    )
    async def trader_operar_ea(nombre: str) -> str:
        return _arranco(await _rpc(participante, destino, "trader_operar_ea", {"nombre": nombre}))

    @llm.function_tool(
        description=(
            "Saca un bot del grafico: deja de abrir operaciones. No cierra la posicion que tenga abierta, "
            "que sigue con su stop loss y su take profit; si quedo una, decilo."
        )
    )
    async def trader_detener_ea(nombre: str) -> str:
        return json.dumps(
            await _rpc(participante, destino, "trader_detener_ea", {"nombre": nombre}), ensure_ascii=False
        )

    @llm.function_tool(
        description=(
            "Los bots que hay en MetaTrader 5: estrategia, ultimo backtest, si esta operando ahora y en que "
            "cuenta, y como va la prueba en curso. Usala antes de afirmar que un bot opera o dejo de operar."
        )
    )
    async def trader_estado_ea() -> str:
        return json.dumps(await _preguntar(), ensure_ascii=False)

    @llm.function_tool(
        description=(
            "Aproximacion rapida, solo si la persona la pide o no hay MetaTrader; para probar un bot usa "
            "trader_probar_ea. Corre una estrategia (mismos tipos que trader_generar_ea) sobre las "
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
        bollinger_periodo: int = 20,
        bollinger_desviaciones: float = 2.0,
        velas: int = MAX_VELAS,
        punto: float | None = None,
        spread_puntos: float = 0.0,
    ) -> str:
        datos = _datos(
            nombre=nombre, simbolo=simbolo, temporalidad=temporalidad, tipo=tipo, lado=lado,
            stop_puntos=stop_puntos, tp_puntos=tp_puntos, media_rapida=media_rapida,
            media_lenta=media_lenta, tipo_media=tipo_media, rsi_periodo=rsi_periodo,
            rsi_sobreventa=rsi_sobreventa, rsi_sobrecompra=rsi_sobrecompra, ruptura_velas=ruptura_velas,
            bollinger_periodo=bollinger_periodo, bollinger_desviaciones=bollinger_desviaciones,
        )
        cantidad = max(3, min(int(velas), MAX_VELAS))
        estado = await _rpc(participante, destino, "trader_estado_grafico")
        ohlcv = await _rpc(participante, destino, "trader_obtener_ohlcv", {"limite": cantidad})
        return json.dumps(
            backtest_sobre(datos, estado, ohlcv, punto, max(0.0, float(spread_puntos))),
            ensure_ascii=False,
        )

    return [
        trader_generar_ea,
        trader_cargar_ea,
        trader_probar_ea,
        trader_operar_ea,
        trader_detener_ea,
        trader_estado_ea,
        trader_backtest,
    ]
