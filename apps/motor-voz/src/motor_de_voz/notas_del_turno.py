"""Lo que el modelo tiene que tener presente en ESTE turno, pegado al mensaje.

Las reglas ya estan en el prompt: "corto y directo", "nunca inventes un
precio", "si no te llego imagen, no describas el grafico". Con qwen3.6-27b y
un prompt de 18 mil tokens no alcanzan. El 2026-12-14, en una sola
conversacion, el agente:

- contesto "ahora si, me llega la pantalla" sin que hubiera pantalla
  compartida, y describio botones que la app no tiene;
- invento una cuenta entera de MT5 (otro numero, otro broker, 10.000 USD)
  sin llamar a la herramienta;
- leyo en voz alta una respuesta de 72 segundos, con saldo, ticket y take
  profit con todos sus decimales.

Una regla a 15 mil tokens de distancia pierde contra el ultimo mensaje. Por
eso la nota va pegada al mensaje del usuario, en cada pedido al LLM, y dice
lo que corresponde a ese turno: si la respuesta se va a escuchar y si hay o
no imagen de la pantalla.

No se guarda nunca: `pegar_en` trabaja sobre una copia del contexto y del
mensaje, asi que la nota no queda en el historial de la sesion ni en la
memoria de Neon, y no se acumula turno tras turno.

Este modulo no importa livekit, para poder probarlo sin sala ni worker.
"""

from __future__ import annotations

from datetime import datetime
from zoneinfo import ZoneInfo
from typing import Any

TIPO_IMAGEN = "image_content"

ENCABEZADO = "[Nota del sistema para este turno. No la menciones ni la repitas.]"

DATOS = (
    "Saldo, posiciones, precios y si MT5 o TradingView están conectados: decilo "
    "solo si lo devolvió una herramienta. Si no lo tenés, llamá la herramienta "
    "antes de contestar. Nunca lo inventes, no lo supongas y no lo leas de una "
    "imagen: una captura puede estar vieja o mal leída. Tampoco digas que una "
    "estrategia, un bot, una cuenta o un archivo existe o no existe si en este "
    "turno no lo consultaste con una herramienta ni está en la memoria de este "
    "turno: consultalo primero, y si no podés, decí que no lo pudiste mirar. "
    "No digas que hiciste algo (generé, compilé, abrí, guardé) sin la respuesta "
    "de la herramienta, y si te piden probar de nuevo con otro dato, llamá otra "
    "vez la herramienta: no supongas que pasa lo mismo."
)

VOZ = (
    "Esta respuesta se va a escuchar en voz alta. Contestá en una o dos frases "
    "cortas, como en una charla. Sin listas ni títulos. Decí solo el número que "
    "importa, redondeado (por ejemplo: unos ciento un mil dólares); no leas "
    "tickets, ids ni precios con todos los decimales. Si hay más para contar, "
    "ofrecé seguir."
)

SIN_PANTALLA = (
    "En este turno no hay pantalla compartida: no estás viendo nada de la "
    "pantalla. Si te preguntan qué ves, decí que no la estás viendo y pedí que "
    "prendan Ver y aprender. No describas nada de la pantalla."
)


MODELO_SIN_VISION = (
    "El modelo de este turno no puede ver imágenes, así que no te llegó ninguna "
    "captura: no digas que ves la pantalla ni describas nada de ella. Lo dibujado "
    "lo leés con trader_leer_dibujos; fractales, swings, tendencia y Fibonacci con "
    "trader_estructura_precio."
)
CUADRO_VIEJO = (
    "La pantalla está compartida pero no llegó una imagen reciente, así que en "
    "este turno no la estás viendo. No describas la pantalla: decí que no te "
    "llega imagen nueva, y para lo dibujado usá trader_leer_dibujos."
)


def con_imagen(edad_s: float | None) -> str:
    cuando = f"de hace {round(edad_s)} s" if edad_s is not None else "de recién"
    return (
        f"Te llegó una captura de la pantalla {cuando}. Describí solo lo que se ve "
        "y decí \"veo\" solo de lo que está en esa imagen. Los números (precios, "
        "niveles, fractales, el 50 % de un Fibonacci) no los leas de la imagen: "
        "sacalos de trader_estructura_precio y trader_leer_dibujos."
    )


def dibujos_nuevos(frases: list[str]) -> str:
    return (
        "Dibujos en TradingView desde el mensaje anterior (leídos de los datos, son "
        "ciertos; podés decir \"vi que dibujaste...\"): " + " ".join(frases)
    )


SIN_VISION = (
    "Modo normal: no ves la pantalla. Precios, velas, indicadores, posiciones y "
    "lo dibujado en el gráfico los leés con las herramientas de MT5 y TradingView "
    "(trader_leer_dibujos para los dibujos, trader_estructura_precio para fractales, "
    "tendencia y Fibonacci). "
    "Si te quieren mostrar o enseñar algo en el gráfico, deciles que prendan el "
    "botón Ver y aprender: con él ves la pantalla."
)


def armar(
    *,
    hablada: bool,
    pantalla_posible: bool,
    hay_imagen: bool,
    vision: bool = True,
    recuerdos: list[str] | None = None,
    temas: list[str] | None = None,
    modelo_ve: bool = True,
    edad_imagen: float | None = None,
    cuadro_viejo: bool = False,
    dibujos: list[str] | None = None,
) -> str:
    """La nota de este turno.

    `pantalla_posible` es si este agente puede recibir pantalla (tiene las
    herramientas de trader). Sin eso no tiene sentido hablar de la pantalla.

    `vision` es si el modo ensenanza (boton Aprender) esta prendido: solo ahi
    se manda la pantalla. Apagado, el modelo trabaja con los datos.

    `recuerdos` son los de la memoria filtrada que se parecen a este mensaje y
    no estan ya en el prompt (ver `recuerdos.py`).

    `temas` son los de charlas anteriores que tienen que ver con este mensaje,
    mas los ultimos (ver `episodios.py`), ya con cuando fueron.
    """
    # Sin la fecha, "el ultimo ano" salia de junio a junio estando en diciembre.
    partes = [ENCABEZADO, cuando(), DATOS]
    if hablada:
        partes.append(VOZ)
    if pantalla_posible and not vision:
        partes.append(SIN_VISION)
    elif pantalla_posible and not modelo_ve:
        partes.append(MODELO_SIN_VISION)
    elif pantalla_posible and hay_imagen:
        partes.append(con_imagen(edad_imagen))
    elif pantalla_posible and cuadro_viejo:
        partes.append(CUADRO_VIEJO)
    elif pantalla_posible:
        partes.append(SIN_PANTALLA)
    if dibujos:
        partes.append(dibujos_nuevos(dibujos))
    if recuerdos:
        partes.append(
            "Recuerdos de este usuario que tienen que ver con este mensaje: "
            + "; ".join(recuerdos)
        )
    if temas:
        partes.append(
            "De charlas anteriores con este usuario (usalo para entender de qué "
            "habla si lo retoma; no lo recites ni lo traigas si no viene al caso): "
            + "; ".join(temas)
        )
    return "\n".join(partes)


_DIAS = ("lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo")


def cuando(ahora: datetime | None = None) -> str:
    """Fecha y hora reales, en la PC y en Nueva York, en cada turno.

    Sin esto el modelo inventaba la hora (prueba de la 0.7.1): decía que era la
    apertura de Nueva York un domingo. El motor corre en la PC de la persona,
    así que la hora local es la suya.
    """
    local = (ahora or datetime.now().astimezone()).astimezone()
    ny = local.astimezone(ZoneInfo("America/New_York"))
    return (
        f"Ahora: {_DIAS[local.weekday()]} {local.date().isoformat()}, {local:%H:%M} en la PC de la persona; "
        f"en Nueva York son las {ny:%H:%M} del {_DIAS[ny.weekday()]}. Usá esta hora, no otra; "
        "la del servidor del bróker sale de las herramientas de MT5."
    )


def pegar_en(
    chat_ctx: Any,
    *,
    hablada: bool,
    pantalla_posible: bool,
    vision: bool = True,
    recuerdos: list[str] | None = None,
    temas: list[str] | None = None,
    modelo_ve: bool = True,
    edad_imagen: float | None = None,
    cuadro_viejo: bool = False,
    dibujos: list[str] | None = None,
) -> Any:
    """Devuelve una copia del contexto con la nota en el ultimo mensaje del usuario.

    El ultimo mensaje del usuario, y no el ultimo item: despues de una
    herramienta el ultimo item es su resultado, y el pedido sigue siendo el
    mismo turno.
    """
    copia = chat_ctx.copy()
    for i in range(len(copia.items) - 1, -1, -1):
        item = copia.items[i]
        if getattr(item, "type", None) == "message" and item.role == "user":
            break
    else:
        return copia
    hay_imagen = any(getattr(parte, "type", None) == TIPO_IMAGEN for parte in item.content)
    nota = armar(
        hablada=hablada,
        pantalla_posible=pantalla_posible,
        hay_imagen=hay_imagen,
        vision=vision,
        recuerdos=recuerdos,
        temas=temas,
        modelo_ve=modelo_ve,
        edad_imagen=edad_imagen,
        cuadro_viejo=cuadro_viejo,
        dibujos=dibujos,
    )
    copia.items[i] = item.model_copy(update={"content": [*item.content, nota]})
    return copia


MARCA_AVISO = "(Aviso de la app, no lo escribió el usuario) "
"""Marca de las instrucciones que manda el agente con `generate_reply`.

livekit las pone como mensaje de sistema al final de la charla, y Qwen casi no
las mira: el 2026-12-16 el aviso de una operacion cerrada salia como "Ahora si,
corto y relajado. ¿Que miramos?", contestando el mensaje anterior. Con esta
marca, `avisos_como_mensaje` las pasa al turno del usuario, que el modelo si
contesta.
"""


def como_aviso(instruccion: str) -> str:
    """La instruccion de `generate_reply`, marcada para que llegue como aviso."""
    return MARCA_AVISO + instruccion


def avisos_como_mensaje(chat_ctx: Any) -> Any:
    """Copia del contexto con los avisos marcados como mensaje del usuario.

    Solo los que llevan `MARCA_AVISO`: el prompt y lo que agrega livekit
    (por ejemplo las instrucciones de la voz) siguen siendo de sistema. Si no
    hay ninguno, devuelve el mismo contexto.
    """
    indices = [
        i
        for i, item in enumerate(chat_ctx.items)
        if getattr(item, "type", None) == "message"
        and item.role == "system"
        and item.content
        and isinstance(item.content[0], str)
        and item.content[0].startswith(MARCA_AVISO)
    ]
    if not indices:
        return chat_ctx
    copia = chat_ctx.copy()
    for i in indices:
        copia.items[i] = copia.items[i].model_copy(update={"role": "user"})
    return copia
