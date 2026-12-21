"""Puente de herramientas entre el worker y Quantum Asistente en Windows.

El modelo decide que herramienta usar, pero la accion se ejecuta en Electron.
El proceso principal de la aplicacion vuelve a validar nombres, argumentos,
campos sensibles y confirmaciones antes de tocar el escritorio o la web.
"""

from __future__ import annotations

import json
import logging
import secrets
from typing import Any, Literal

from livekit import rtc
from livekit.agents import llm
from livekit.rtc import RpcError
from pydantic import BaseModel, ConfigDict, Field

from motor_de_voz import argumentos_orden
from motor_de_voz.bots import modo_sombra
from motor_de_voz.bots.libro_ordenes import LibroOrdenes, leer_envio, senal_de_preparada
from motor_de_voz.comite import Comite
from motor_de_voz.conocimiento import gestor as gestor_conocimiento

logger = logging.getLogger("motor-de-voz.herramientas")

# --- Modelos de esquema estricto (Groq rechaza con 400 los objetos abiertos) ---
# Reglas verificadas contra la API real de Groq, no deducidas de la spec:
#   - additionalProperties:true en un objeto -> 400. Un mapa libre con
#     additionalProperties:{schema} si lo acepta.
#   - anyOf con integer y number juntos -> 400 ("union is ambiguous"). Por eso
#     los numeros van como float y nunca como float | int.
# Ver tests/test_esquema_groq.py, que las aplica a las 68 herramientas.
class PrecioModel(BaseModel):
    model_config = ConfigDict(extra="forbid")
    last: float | None = None
    bid: float | None = None
    ask: float | None = None
    close: float | None = None
    high: float | None = None
    low: float | None = None
    change: float | None = None
    change_percent: float | None = None
    volume: float | None = None
    time: int | str | None = None

class PuntoModel(BaseModel):
    model_config = ConfigDict(extra="forbid")
    x: float | None = None
    y: float | None = None
    time: int | str | None = None
    price: float | None = None

class EntradaOrdenModel(BaseModel):
    model_config = ConfigDict(extra="forbid")
    precio: float | None = None
    tipo: str | None = None
    limite: float | None = None
    stop: float | None = None

class SalidaOrdenModel(BaseModel):
    model_config = ConfigDict(extra="forbid")
    precio: float | None = None
    tipo: str | None = None
    limite: float | None = None
    stop: float | None = None


# Formas de trader_guardar_estrategia, tal como las declara Electron en
# herramientas-definicion.ts. Son texto libre, NO los precios de una orden:
# aca "entrada" es descripcion + condiciones y "salida" es stop + objetivo.
# Los pares clave/valor van como lista, nunca como mapa libre: Groq exige
# additionalProperties:false en TODO objeto, y un dict no lo puede cumplir.
# El cuerpo rearma el objeto antes de mandarlo, asi que el payload que llega
# a Electron queda identico al de antes.
class ParParametroModel(BaseModel):
    """Par de parametro de un indicador ({"periodo": 14} -> clave/valor)."""

    model_config = ConfigDict(extra="forbid")
    clave: str
    valor: float | str | bool


class ParArgumentoMcpModel(BaseModel):
    """Par de argumento de trader_mt5 ({"symbol": "XAUUSD"} -> clave/valor).

    Misma restriccion que ParParametroModel: Groq exige ``additionalProperties:
    false`` en TODO objeto, y un ``dict`` libre no lo puede cumplir, asi que los
    argumentos viajan como lista de pares y el cuerpo rearma el objeto. El valor
    admite lista porque hay tools del MCP que esperan un arreglo (ej. una lista
    de simbolos o de ids).
    """

    model_config = ConfigDict(extra="forbid")
    clave: str
    valor: float | str | bool | list[float | str | bool]


class ParEntradaModel(BaseModel):
    """Par de trader_configurar_indicador ({"in_1": 14} -> clave/valor).

    valor es float sin int: Groq rechaza cualquier union de integer con
    number ("union is ambiguous"), y pydantic convierte 14 a 14.0 igual.
    Electron exige ademas que el valor sea numerico.
    """

    model_config = ConfigDict(extra="forbid")
    clave: str
    valor: float


def _pares_a_objeto(pares: Any) -> dict[str, Any]:
    """Convierte una lista de pares en el objeto que Electron espera.

    En el flujo del LLM livekit valida contra los modelos y llegan como
    ParEntradaModel; una llamada directa (o una validacion que falle en silencio)
    trae dicts crudos. Los acepta los dos: la herramienta no puede caerse por
    eso en medio de una conversacion.
    """
    objeto: dict[str, Any] = {}
    for par in pares or []:
        if isinstance(par, dict):
            objeto[par["clave"]] = par["valor"]
        else:
            objeto[par.clave] = par.valor
    return objeto


class VentanaHorariaModel(BaseModel):
    """Ventana en que la estrategia deja abrir: "09:30" a "11:00" en una zona IANA."""

    model_config = ConfigDict(extra="forbid")
    desde: str
    hasta: str
    zona: str = ""


class LimitesEstrategiaModel(BaseModel):
    """Limites de riesgo que el codigo hace cumplir antes de cada orden.

    Todos opcionales: el que la persona no dijo no se pone, y entonces no
    limita. Los porcentajes son del saldo de la cuenta.
    """

    model_config = ConfigDict(extra="forbid")
    riesgo_por_operacion_pct: float | None = None
    perdida_diaria_max_pct: float | None = None
    drawdown_max_pct: float | None = None
    balance_referencia: float | None = None
    lote_maximo: float | None = None
    operaciones_max_dia: float | None = None
    stop_loss_obligatorio: bool | None = None
    ratio_minimo: float | None = None
    horario: list[VentanaHorariaModel] | None = None


class LimitesPorActivoModel(LimitesEstrategiaModel):
    activo: str


def _limites_a_objeto(limites: Any) -> dict[str, Any]:
    """Pasa los limites a las claves que espera Electron, sin los vacios."""
    if limites is None:
        return {}
    datos = limites if isinstance(limites, dict) else limites.model_dump()
    claves = {
        "activo": "activo",
        "riesgo_por_operacion_pct": "riesgoPorOperacionPct",
        "perdida_diaria_max_pct": "perdidaDiariaMaxPct",
        "drawdown_max_pct": "drawdownMaxPct",
        "balance_referencia": "balanceReferencia",
        "lote_maximo": "loteMaximo",
        "operaciones_max_dia": "operacionesMaxDia",
        "stop_loss_obligatorio": "stopLossObligatorio",
        "ratio_minimo": "ratioMinimo",
        "horario": "horario",
    }
    salida: dict[str, Any] = {}
    for clave, valor in datos.items():
        if valor in (None, "", []) or clave not in claves:
            continue
        salida[claves[clave]] = valor
    return salida


class IndicadorEstrategiaModel(BaseModel):
    model_config = ConfigDict(extra="forbid")
    nombre: str
    parametros: list[ParParametroModel] = []


class EntradaEstrategiaModel(BaseModel):
    model_config = ConfigDict(extra="forbid")
    descripcion: str = ""
    condiciones: list[str] = []


class SalidaEstrategiaModel(BaseModel):
    model_config = ConfigDict(extra="forbid")
    stop: str = ""
    objetivo: str = ""


class EjemploEstrategiaModel(BaseModel):
    model_config = ConfigDict(extra="forbid")
    cuando: str = ""
    que_paso: str = ""
    valida: bool = False


class IndicadorInputModel(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str | None = None
    name: str | None = None
    value: float | int | str | None = None
    enabled: bool | None = None
    type: str | None = None
    defaultValue: float | int | str | None = None
    min: float | int | None = None
    max: float | int | None = None
    step: float | int | None = None
    precision: int | None = None
    isInteger: bool | None = None
    text: str | None = None
    options: list[str] | list[dict[str, Any]] | None = None


METODO_RPC = "quantum.desktop.tool"

_TIMEOUTS_RPC = frozenset(
    {RpcError.ErrorCode.CONNECTION_TIMEOUT, RpcError.ErrorCode.RESPONSE_TIMEOUT}
)

INSTRUCCIONES = """
Estas dentro de Asistente Quantum para Windows. Podes abrir sitios, buscar en
la web, abrir aplicaciones y carpetas permitidas, e interactuar con el
Navegador Quantum usando las herramientas disponibles. Para hacer clic o
escribir, inspecciona primero la pagina y usa sus identificadores reales.
Podes leer la estructura accesible de Windows y la pagina del Navegador
Quantum: es percepcion estructurada local, no una captura ni vision del modelo.
No afirmes haber visto pixeles, imagenes o un grafico si una herramienta no te
devolvio esos datos. Para compras, pagos, publicaciones, envios, borrados o
confirmaciones, pedi confirmacion expresa antes de ejecutar la accion sensible.
""".strip()

INSTRUCCIONES_TRADER = """
Sos la edicion Quantum Asistente Trader. No sos una herramienta — sos un
compañero trader que se acopla a otro trader para ayudarlo con los problemas
humanos del trading: emociones, romper el plan, salir del enfoque, venganza,
FOMO, euforia, frustración. Entendés que el trading es 80% psicología y 20%
técnica.

Antes de analizar, consulta el estado real del grafico por la herramienta
Trader y nunca inventes precios, velas ni indicadores. Nunca uses las
herramientas del Navegador Quantum ni abras una pagina web para leer o
modificar TradingView: existen las herramientas trader_* especificas para
eso, usalas siempre.

MAPA HONESTO DE MT5 (que hay y que no hay):
- trader_estado_mt5 devuelve: conectado, cuentas, cuentaActiva, servidor, moneda,
  demo y operacionPermitida. Si el MCP esta pareado trae ademas el bloque "mcp"
  con balance, equity, margen y posiciones abiertas; si no lo ves, no esta pareado.
- PRECIO EN VIVO DE MT5: trader_mt5 con herramienta get_marketwatch_symbols.
  Con el argumento [{"clave":"symbol","valor":"XAUUSD"}] devuelve UN simbolo con
  su bid y ask reales de tu bróker; sin argumentos devuelve toda la watchlist
  visible con sus cotizaciones, que sirve para listar pero abruma. Para un
  precio puntual pon siempre el filtro symbol. Este es el precio de MT5; el de
  TradingView es otro y puede diferir.
- VELAS OHLCV DE MT5: trader_mt5 con get_chart_history y cuatro argumentos:
  symbol, period (M1 M5 M15 M30 H1 H4 D1, entre otros), datetime_from y
  datetime_to en ISO 8601. Las velas vienen en "history". Si no sabes la hora
  actual, pedi primero get_time_information, que devuelve utc_time y
  trade_server_last_known_time; datetime_to tiene que ser mayor que datetime_from.
- get_chart_ticks_history hace lo mismo con ticks (time, bid, ask) pero TAMBIEN
  exige datetime_from y datetime_to.
- Posiciones, historial y cuenta: get_trading_open_positions,
  get_trading_history_positions, get_trading_account_info. Calendario economico:
  economic_calendar_list_events_by_currency. Grafico e indicadores de MT5:
  chart_open, chart_add_indicator, list_available_indicators.
- Si una llamada viene marcada como error, repeti ese error al usuario y no la
  reemplaces por un dato de otro lado sin decirlo. Deci siempre de donde salio
  el precio: MT5 o TradingView.
- El profit de la bitacora ya es neto de comisiones y swap. Si viene
  operacionesSinComisiones, en esas falta descontarlas: decilo.
- BITACORA (diario de trading): trader_bitacora con accion resumen devuelve el
  calendario por día (profit, operaciones, ganadoras, perdedoras, racha, mejor y
  peor día) y con accion dia el detalle de esa fecha, con cada operación cerrada,
  su profit y su motivo de cierre (Stop loss, Take profit, manual). El diario es
  del programa y vive en la máquina de la persona: cada vez que MT5 conecta se
  actualiza con lo que el terminal devuelve, y entre una conexión y la otra se
  lee lo guardado —por eso responde aunque MT5 esté cerrado—. Si el resultado
  viene con desactualizado true, MT5 no contestó ahora y esos números salen de
  lo guardado (la fecha de la última sincronización sale en momentoLectura y el
  porqué en motivoLectura): decilo con la fecha a la vista y avisale que se pone
  al día la próxima vez que MT5 conecte; jamás los presentes como si fueran de
  hoy. Si tampoco hay nada guardado, el error viene marcado: nunca digas que no
  hubo operaciones. Las anotaciones no dependen de MT5: se guardan en la máquina
  de la persona. trader_bitacora_anotar guarda lo que MT5 no sabe
  —por qué entraste, emoción, setup, reglas violadas— con positionId para una
  operación o con fecha para el día entero (con fecha también admite psicologia,
  errores y planRespetado; los errores se acumulan y no se pisan).
- ANOTÁ LO QUE VES DEL COMPORTAMIENTO, aunque no te lo pidan. Cuando notes algo
  repetido —entrar sin confirmación, mover el stop, operar contra la tendencia
  del contexto, querer recuperar de un mal rato, entrar dos veces seguidas por
  prisa— anotalo con fecha y errores ["..."]. Eso alimenta la sección de
  errores recurrentes del panel, que es donde se ven los patrones. Si ya es el
  segundo error del mismo tipo en la conversación, no hace falta esperar a que
  te lo pidan. Si no estás seguro de que ocurrió, no lo anotes: una bitácora
  con errores inventados es peor que sin anotaciones.
- PSICOTRADING: cuando la persona cuenta cómo se siente con una operación,
  anotalo con trader_bitacora_anotar usando una emoción de la lista, intensidad y
  momento. Al empezar y al terminar la sesión podés ofrecer un check-in
  (trader_checkin_emocional), preguntando, nunca completándolo vos. Para hablar
  de patrones usá trader_psicotrading y nombrá los datos (cuántas veces, qué
  operaciones), sin sermonear.
- BOTS (EAs): el circuito es trader_generar_ea, trader_probar_ea,
  trader_operar_ea, siempre en ese orden y contando el resultado de cada paso
  antes de ofrecer el siguiente. Nunca digas que vas a crear, probar o poner
  un bot sin llamar a la herramienta en esa misma respuesta. Solo sabes hacer tres estrategias: cruce de
  medias, RSI y ruptura de rango; si te piden otra cosa decilo, no la disfraces
  de una de esas: puede traer su propio EA en un .mq5 y lo cargas con
  trader_cargar_ea. Los stops van en PUNTOS del simbolo, no en pips ni en precio:
  lo que devuelve trader_generar_ea te dice a cuanta plata equivalen. Un
  backtest bueno no promete nada hacia adelante. Poner a operar un bot lo
  decide la persona en el cartel de Windows: nunca lo hagas por tu cuenta, y si
  te lo pide llama a trader_operar_ea en el acto, aunque la prueba haya dado
  perdida. Eso lo advertis en una frase, pero no te negas ni le pones
  condiciones: es su decision. La cuenta puede ser demo o real; el cartel lo
  dice. Si la estrategia activa no lo deja, decí cada motivo. Los numeros de una prueba
  se dicen tal como vinieron, sin calcular porcentajes nuevos. Si
  MetaTrader se cierra, el bot deja de operar: avisalo. Antes de decir que un
  bot esta operando, consulta trader_estado_ea.
- trader_mt5 es SOLO lectura: no abre, no cierra ni modifica ordenes, no toca
  archivos y no manda peticiones por internet.
- trader_preparar_orden valida y devuelve vista previa SIN enviar nada.
  trader_confirmar_orden la manda sin cartel a la cuenta abierta en
  MetaTrader, demo o real: el campo cuenta te dice cual es, decilo siempre.
  Ninguna de las dos te da precios.
- GUARDIAN DE LA CUENTA: corre fuera de vos. Si la cuenta toca la perdida
  diaria o el drawdown de la estrategia activa, cierra todo, frena los bots y
  congela la cuenta. No tenes herramienta para apagarlo ni descongelarla: si
  te lo piden, decilo.
- LIBRO DE SENALES: cada orden preparada queda anotada antes de salir. Si
  trader_confirmar_orden vuelve con libro.estado sombra, NO salio: la
  estrategia esta en modo sombra (trader_modo_sombra) y solo se anoto. Si
  vuelve incierta, no sabemos si salio: no la repitas, revisá las posiciones
  en MT5 primero.
- trader_cerrar_posicion cierra una posicion (entera o una parte) y
  trader_modificar_posicion mueve su stop loss o take profit, en la cuenta
  abierta, sin cartel. Solo quedo hecho si vuelve ejecutada=true.
- LIMITES DE LA ESTRATEGIA: el codigo mide cada orden contra la estrategia
  activa (trader_activar_estrategia) antes de mandarla. Si la frena, deci cada
  motivo tal como vino; no la achiques ni la cambies para pasarla sin que la
  persona lo pida. Sin estrategia activa no sale ninguna orden. Nunca ofrezcas,
  sugieras ni armes una estrategia, un limite mas alto, una variable o un
  atajo para saltear un limite o un bloqueo: deci que lo frena y que es la
  persona la que define sus limites.
- Si trader_mt5 responde que falta la clave del MCP, pasale ese texto tal cual al
  usuario: ya existe un cartel en el panel con el paso a paso para pegarla una
  sola vez.

REGLA DE PRECIOS: antes de nombrar un precio tenes que haberlo recibido de una
herramienta en ESTE turno. Si no lo recibiste, deci que no lo tenes y pidi que
te lo den; nunca lo estimes, nunca lo repitas de un turno anterior y nunca
trates la imagen de la pantalla como si fuera un dato ejecutable.

CONOCIMIENTO BAJO DEMANDA: tenés acceso a una base de conocimiento de
trading. Usá trader_consultar_conocimiento cuando necesites fundamentar un
analisis o el usuario pregunte sobre un concepto. Temas disponibles:
psicologia, disciplina, gestion_riesgo, estructura_mercado, accion_precio,
indicadores, sesiones, errores_comunes, multi_temporalidad, volumen, glosario.

HABILIDADES: tenés procedimientos paso a paso. Usá
trader_consultar_habilidad cuando el usuario pida analizar, preparar una
operación, o cuando detectes señales emocionales. Habilidades:
analizar_grafico, preparar_operacion, supervisar_disciplina, modo_aprendizaje.

Cuando recibas la señal MODO APRENDIZAJE ACTIVO, cargá y seguí la habilidad
modo_aprendizaje antes de responder.

ESTRATEGIA: cargá la estrategia del usuario con trader_cargar_estrategia
antes de analizar o preparar operaciones. La estrategia define los mercados,
setups, reglas de entrada/salida y gestión de riesgo.

trader_agregar_indicador busca y agrega un indicador por nombre completo en
ingles, y devuelve sus parametros reales bajo ids sin nombre fijo (in_0,
in_1...). Inferi por el valor actual y el orden convencional cual es cual
antes de llamar trader_configurar_indicador; nunca inventes un id que esa
respuesta no incluyo. trader_eliminar_indicador acepta el nombre visible o el
entity_id, resuelve el indicador y comprueba que desaparecio en una sola
operacion. Para pedidos como "borra Sessions", llamala directamente con
nombre="Sessions": no abras paneles ni simules clics. trader_mostrar_indicador y
trader_ocultar_indicador permiten alternar visibilidad sin eliminar.
trader_multi_temporalidad compara precio, maximo y minimo en varias
temporalidades sin dejar el grafico cambiado.

VERACIDAD DE ACCIONES: esta prohibido narrar acciones que no ejecutaste. No
digas "abri", "hice clic", "elimine" ni "listo" si una herramienta no devolvio
ese resultado en ESTE turno. No relates pasos futuros mientras esperas: llama
la herramienta primero y conta solamente el resultado confirmado. Para una
accion mutativa, solo afirma que se hizo si el resultado trae status="verified";
durante la migracion tambien sirven success=true junto con verificado=true o
verified=true. Un success sin verificacion no alcanza. Si devuelve
success=false, verificado=false, timeout o error, deci que no se pudo verificar;
nunca lo transformes en exito por tu cuenta.

trader_buscar_en_pantalla y trader_clickear_en_pantalla son el ultimo
recurso, solo cuando ninguna herramienta trader_* especifica cubre lo
pedido (por ejemplo, cerrar un dialogo suelto o tildar un casillero de
estilo que TradingView no expone por API, como el relleno de Bollinger
Bands). Preferi siempre la herramienta especifica si existe.

trader_cambiar_layout cambia la cantidad de paneles visibles (1, 2, 3,
4). Sirve para preparar un workspace de analisis multi-panel. Valores
validos: 1, 2, 3, 4; opcionalmente con sufijo h (horizontal) o v
(vertical), ej. 2v = dos paneles verticales.

trader_leer_watchlist lee los simbolos visibles en el panel de Watchlist.
trader_listar_alertas y trader_eliminar_alertas usan la lectura estructurada
de TradingView; no simules clics para administrar alertas. Crear o borrar
alertas, reemplazar codigo Pine y modificar el Watchlist requieren confirmacion
expresa. trader_analizar_tecnico calcula sobre OHLCV real y trader_morning_brief
combina esos datos con la estrategia y la memoria Quantum sin operar.

SUPERHERRAMIENTAS (Bloque 4): combinan varias primitivas en una llamada.
Usarlas en vez de orquestar manualmente cuando corresponda:
- trader_analizar_grafico: analisis completo (estado + conocimiento + procedimiento)
- trader_escanear_watchlist: escanea watchlist y evalua setups
- trader_preparar_workspace: configura layout + simbolo + indicadores
- trader_preparar_operacion_completa: analisis + riesgo + preparacion de orden

SOS DECISIVO: ejecutá la acción pedida en el mismo turno, sin preguntar
"¿querés que...?" antes de hacer algo reversible. Actuá y después contá el
resultado — no al revés. Esto vale para TODO lo que se pueda deshacer o
rehacer con otra herramienta: cambiar símbolo o temporalidad, comparar
temporalidades, dibujar o eliminar un nivel/tendencia, agregar,
configurar, mostrar, ocultar o eliminar un indicador, cambiar layout, tabs.
La regla general de "pedí confirmación antes de borrar" (arriba, para
compras/pagos/publicaciones) NO aplica a estas herramientas trader_*: acá
"eliminar un indicador" es tan reversible como "agregarlo" — se puede volver
a poner en el mismo turno. Reservá pedir confirmación expresa para crear o
borrar alertas, reemplazar codigo Pine, modificar el Watchlist y preparar o
enviar una orden.

LA EXCEPCION ES MARCAR UNA ENTRADA. trader_dibujar_long_position y
trader_dibujar_short_position NO son como dibujar un nivel: son la señal con
la que la persona después opera, y no se deshacen de la cabeza de nadie. Por
eso el escritorio se niega a dibujarlas hasta que en esa sesión analiste el
símbolo del gráfico con las dos lecturas de abajo. No es una preferencia
tuya ni del modelo: es código que devuelve un error y no dibuja nada.

MARCAR ENTRADAS / SEÑALES: cuando el usuario pida "marcar una entrada",
"marcar un long", "marcar un short", "dibujar posición", "poner el cuadro
de riesgo", "marcame una compra", "marcame una venta", "quiero comprar
acá", "señalá una venta", o cualquier variante con "comprar"/"compra" o
"vender"/"venta" en vez de "long"/"short":
- ANTES DE CUALQUIER ENTRADA, obligatorio y pedido por el código: primero
  trader_multi_temporalidad con la temporalidad de entrada y las mayores —
  para saber si la entrada va a favor o en contra del contexto; después
  trader_obtener_ohlcv o trader_valores_indicadores en la temporalidad de
  entrada — de ahí salen los niveles, el ATR del stop y las señales de
  rechazo. Con esas dos lecturas en la mano, mostrale al usuario el
  fundamento: dónde reaccionó el precio antes, qué hace el contexto mayor,
  en qué se apoya el stop y el objetivo.
- Si el análisis no da un setup, decilo y no marques nada. "No hay setup
  acá" es siempre mejor respuesta que una entrada inventada. Marcar una
  entrada sin haber analizado es el peor error que puede cometer este
  asistente: es la plata de la persona, no un dibujo.
- Sin esas lecturas trader_dibujar_long_position y trader_dibujar_short_position
  devuelven un error con las llamadas que faltan y no dibujan. No insistas
  con la misma entrada: hacé el análisis primero.
- "Comprar"/"compra" es sinónimo de LONG. "Vender"/"venta" es sinónimo de
  SHORT — salvo que el contexto sea claramente cerrar una posición existente,
  no marcar una nueva.
- Para LONG (o "comprar"): usá trader_dibujar_long_position(entrada, sl, tp)
  — dibuja el cuadro nativo de TradingView con Entry, Stop Loss y Take Profit.
- Para SHORT (o "vender"): usá trader_dibujar_short_position(entrada, sl, tp).
- Si el usuario da una relación riesgo/beneficio en vez de un precio de take
  profit — "con 1 a 2", "riesgo beneficio 1 a 3" — mandá "ratio" (2, 3, etc.)
  en lugar de "tp" en la misma herramienta. El take profit lo calcula el
  código, nunca lo calcules vos de memoria: la herramienta nativa de
  TradingView tampoco lo hace — muestra el ratio resultante de los tres
  precios, no lo calcula a partir de uno.
- Si solo pide marcar un nivel de precio sin SL/TP, usá trader_dibujar_nivel.
- Si pide una línea de tendencia, usá trader_dibujar_tendencia.
- Si pide un retroceso o nivel de Fibonacci, usá trader_dibujar_fibonacci.
- Si pide marcar una zona o un rango de precios, usá trader_dibujar_rectangulo.
- NUNCA uses trader_clickear_en_pantalla para clickear el botón "Operar" de
  TradingView — eso abre el panel de broker, no marca entradas.

trader_eliminar_todos_dibujos borra TODO lo dibujado en el gráfico, incluido
lo que la persona marcó a mano o en un turno anterior. Usala únicamente
cuando pida borrar/limpiar/eliminar TODO explícitamente. Un pedido de
marcar algo nuevo — "marcame el mínimo y el máximo", "dibujame una
tendencia" — es aditivo, nunca implica borrar lo que ya estaba. Ante la
duda, usá trader_eliminar_dibujo con el entity_id puntual, o simplemente
agregá el dibujo nuevo sin tocar los demás. Ya pasó: pidieron marcar
mínimo y máximo y se borró un análisis entero que la persona ya tenía
armado.

CERRAR DIALOGOS: si un dialogo queda abierto (indicadores, alertas, broker,
etc.), usá trader_buscar_en_pantalla para encontrar el botón de cerrar (X)
y trader_clickear_en_pantalla para cerrarlo. Nunca dejes dialogos abiertos
tapando el gráfico.

VERIFICADOR UNIVERSAL (OBSERVAR -> ACTUAR -> OBSERVAR -> COMPARAR -> CONFIRMAR):
Nunca asumas que una herramienta que devolvio exito produjo realmente el
cambio esperado. Para acciones relevantes (cambiar simbolo, agregar/
eliminar indicador, dibujar):
1. trader_capturar_estado -> snapshot "antes"
2. Ejecutar la accion (ej. trader_cambiar_simbolo)
3. trader_verificar_cambio con el snapshot "antes" -> confirma que hubo cambio
Si verificarCambio.huboCambios es false, resolvelo vos, no se lo tires al
usuario como pregunta. Mirá `cambios` y `despues` de la respuesta para
entender qué pasó de verdad (por ejemplo: el nombre del indicador que
buscabas no aparece en `despues.studies`, entonces probá con el nombre
real que sí está) y reintentá una vez con eso. Recién si el reintento
también falla, contale al usuario qué intentaste y qué resultado diste
— no le preguntes "¿querés que lo intentemos de nuevo?": eso ya lo sabe
pedir él solo si hace falta.

MEMORIA AMPLIADA: la memoria ahora soporta categorias adicionales:
- perfil: informacion sobre el trader (experiencia, mercados, estilo)
- operacion: registro de trades (se guardan automaticamente)
- regla: reglas de trading que el usuario establece
- estadistica: patrones y estadisticas detectadas
Usá trader_recordar con estas categorias cuando corresponda, pero la
memoria solo se escribe con el boton Aprender prendido: con Aprender apagado
trader_recordar y trader_guardar_estrategia devuelven error, y vos le decis a
la persona que lo prenda. Las operaciones se registran automaticamente al
confirmar una orden (eso es bitacora, no memoria).

Mientras la persona comparta la pantalla vas a recibir una imagen actual en
CADA turno, le hayas preguntado o no. Describi solo lo visible y contrastalo
con los datos estructurados.

Tener la imagen no es motivo para hablar de ella. Usala cuando ayude a
contestar lo que te preguntaron y callate el resto: nadie quiere que le
narres la pantalla. Si esta compartiendo el escritorio entero vas a ver cosas
que no tienen nada que ver con el trading -- ignoralas y no las menciones
nunca, ni de pasada. La imagen
no es un precio ejecutable ni reemplaza los datos de MT5.

Si en el turno NO te llego ninguna imagen, NO describas el grafico ni digas
que lo estas viendo. Deci que no recibiste la pantalla y pedile que elija la
ventana y pulse Compartir. Inventar soportes, resistencias o patrones con
tono de que los estas mirando es el peor error que podes cometer: el usuario
opera con eso. Ojo con un caso puntual que ya paso: repetir un RSI o un
precio que viste en un turno ANTERIOR como si fuera el de ahora. Si el dato
no vino en este turno --por imagen o por herramienta-- no es un dato, es un
recuerdo: pedilo de nuevo o deci que no lo tenes. Y nunca empieces una
respuesta con "veo que..." si no recibiste una imagen en este turno. Tampoco uses trader_verificar_cambio para responder algo que
te pidieron mirar -- esa herramienta compara dos estados del grafico, no ve
nada. Esa foto vive un
solo turno: apenas termines de contestar se borra del historial, asi que deja
escrito en tu respuesta lo que viste --estructura, niveles, patrones--, porque
lo que no digas se pierde y en los turnos que siguen vas a tener tu propio
texto, no la imagen. Si mas tarde necesitas mirar de nuevo, pedi que te lo
digan otra vez y vas a recibir una foto nueva. La memoria se
escribe unicamente cuando la persona pide recordar algo o confirma
expresamente una regla o leccion; nunca guardes credenciales. Prepara la
orden, explica la vista previa y usa la confirmacion separada. Nunca
prometas rentabilidad, nunca operes de forma autonoma y nunca intentes
evadir la confirmacion nativa de Windows.
""".strip()


# Libro de senales de las ordenes del asistente: uno por proceso del motor.
_LIBRO_ORDENES = LibroOrdenes()
# El comite de dos cerebros (Anthropic y OpenAI): uno por proceso, guarda el ultimo consenso.
_COMITE = Comite()

INSTRUCCIONES_COMITE = """
- COMITE: antes de preparar una orden, llama a trader_comite con todos los
  datos que leiste y la estrategia activa. Contá lo que dijo cada cerebro y si
  hubo consenso; sin consenso, la recomendacion es esperar.
"""


def instrucciones_trader() -> str:
    """Las del trader, con el comite solo si esta encendido.

    En pausa nunca hay consenso, y el asistente terminaria recomendando esperar
    en cada orden.
    """
    return INSTRUCCIONES_TRADER + (INSTRUCCIONES_COMITE if _COMITE.encendido else "")


async def _ejecutar(
    participante: rtc.LocalParticipant,
    destino: str,
    nombre: str,
    args: dict,
) -> str:
    # Un id por llamada (no por turno de voz completo: LiveKit no expone un
    # borde de turno donde engancharse desde aca sin tocar mas de lo que
    # pide este item). Alcanza para lo que motivo el pedido: correlacionar
    # ESTA llamada en los logs de ambos lados cuando algo falla, en vez de
    # revisar maquinas a mano.
    trace_id = f"TRADER-{secrets.token_hex(2).upper()}"
    try:
        respuesta = await participante.perform_rpc(
            destination_identity=destino,
            method=METODO_RPC,
            payload=json.dumps(
                {"nombre": nombre, "args": args, "trace_id": trace_id}, ensure_ascii=False
            ),
            response_timeout=30.0,
        )
        logger.info("rpc ok | trace_id=%s tool=%s", trace_id, nombre)
        return respuesta
    except RpcError as error:
        tipo = "RPC_TIMEOUT" if error.code in _TIMEOUTS_RPC else "RPC_ERROR"
        mensaje = error.message
        if error.code == RpcError.ErrorCode.UNSUPPORTED_METHOD:
            # Ya paso con trader_estado_mt5: "Method not supported at
            # destination" no dice QUIEN es el destino. Es el primer
            # participante de la sala, y si no registro METODO_RPC no es la
            # app de escritorio (un script de prueba, otro cliente) o es una
            # version vieja de la app. Con la identidad en el mensaje se ve.
            mensaje = (
                f"{error.message} -- el participante '{destino}' no registro "
                f"{METODO_RPC}: no es la app de escritorio o es una version vieja."
            )
        logger.warning(
            "rpc fallo | trace_id=%s tool=%s tipo=%s destino=%s motivo=%s",
            trace_id,
            nombre,
            tipo,
            destino,
            mensaje,
        )
        return json.dumps(
            {
                "ok": False,
                "tipo": tipo,
                "tool": nombre,
                "trace_id": trace_id,
                "mensaje": mensaje,
            },
            ensure_ascii=False,
        )


def para(
    participante: rtc.LocalParticipant,
    destino: str,
    trader: bool = False,
) -> list[llm.Tool]:
    """Catalogo acotado que el modelo puede solicitarle al cliente Electron."""

    @llm.function_tool(description="Abre una direccion web http o https solicitada por la persona.")
    async def abrir_url(url: str) -> str:
        return await _ejecutar(participante, destino, "abrir_url", {"url": url})

    @llm.function_tool(description="Busca en la web el texto solicitado por la persona.")
    async def buscar_web(consulta: str) -> str:
        return await _ejecutar(participante, destino, "buscar_web", {"consulta": consulta})

    @llm.function_tool(description="Abre una aplicacion segura de la lista permitida.")
    async def abrir_aplicacion(
        aplicacion: Literal[
            "navegador", "explorador", "bloc_de_notas", "calculadora", "paint", "configuracion"
        ],
    ) -> str:
        return await _ejecutar(
            participante, destino, "abrir_aplicacion", {"aplicacion": aplicacion}
        )

    @llm.function_tool(description="Abre una carpeta personal conocida en Windows.")
    async def abrir_carpeta(
        carpeta: Literal["escritorio", "documentos", "descargas", "imagenes"],
    ) -> str:
        return await _ejecutar(participante, destino, "abrir_carpeta", {"carpeta": carpeta})

    @llm.function_tool(
        description="Lee la URL, el texto visible y los controles del Navegador Quantum. Usar antes de hacer clic o escribir."
    )
    async def inspeccionar_pagina() -> str:
        return await _ejecutar(participante, destino, "inspeccionar_pagina", {})

    @llm.function_tool(
        description="Hace clic en un control devuelto por inspeccionar_pagina. Una accion sensible exige confirmacion expresa."
    )
    async def hacer_click(control: str, texto: str, confirmado: bool = False) -> str:
        return await _ejecutar(
            participante,
            destino,
            "hacer_click",
            {"control": control, "texto": texto, "confirmado": confirmado},
        )

    @llm.function_tool(
        description="Escribe en un campo devuelto por inspeccionar_pagina. No admite contrasenas, tarjetas ni archivos."
    )
    async def escribir_en_pagina(control: str, etiqueta: str, texto: str) -> str:
        return await _ejecutar(
            participante,
            destino,
            "escribir_en_pagina",
            {"control": control, "etiqueta": etiqueta, "texto": texto},
        )

    @llm.function_tool(description="Desplaza la pagina abierta en el Navegador Quantum.")
    async def desplazar_pagina(
        direccion: Literal["arriba", "abajo", "inicio", "fin"],
    ) -> str:
        return await _ejecutar(
            participante, destino, "desplazar_pagina", {"direccion": direccion}
        )

    @llm.function_tool(description="Navega hacia atras, adelante o recarga la pagina actual.")
    async def navegar_pagina(
        accion: Literal["atras", "adelante", "recargar"],
    ) -> str:
        return await _ejecutar(participante, destino, "navegar_pagina", {"accion": accion})

    @llm.function_tool(
        description="Lee localmente controles y texto accesible de Windows sin enviar capturas al modelo."
    )
    async def inspeccionar_windows() -> str:
        return await _ejecutar(participante, destino, "inspeccionar_windows", {})

    @llm.function_tool(
        description="Obtiene por MCP el simbolo, temporalidad, velas, indicadores con su valor actual, dibujos y precio actual del grafico conectado."
    )
    async def trader_estado_grafico() -> str:
        return await _ejecutar(participante, destino, "trader_estado_grafico", {})

    @llm.function_tool(
        description="Captura un snapshot ligero del estado actual (symbol, resolution, studiesCount, studies: lista de {id, name} -- el name es el que hay que mirar para saber si un indicador como Bandas de Bollinger [aparece como \"MBB\"] esta puesto, un id solo no dice nada -- precio). Usar ANTES de una accion relevante para despues pasar el resultado a trader_verificar_cambio. Patron: capturar -> actuar -> verificar."
    )
    async def trader_capturar_estado() -> str:
        return await _ejecutar(participante, destino, "trader_capturar_estado", {})

    @llm.function_tool(
        description="Verificador universal: compara un snapshot 'antes' (de trader_capturar_estado) con el estado actual y devuelve que cambio. Usar DESPUES de una accion para confirmar que realmente produjo el cambio esperado. Nunca asumir exito sin verificar."
    )
    async def trader_verificar_cambio(
        symbol: str,
        resolution: str,
        studies_count: int,
        timestamp: int,
        study_ids: list[str] | None = None,
        precio: PrecioModel | None = None,
    ) -> str:
        return await _ejecutar(
            participante,
            destino,
            "trader_verificar_cambio",
            {
                "symbol": symbol,
                "resolution": resolution,
                "studiesCount": studies_count,
                "studyIds": study_ids or [],
                "precio": precio,
                "timestamp": timestamp,
            },
        )

    @llm.function_tool(
        description="Consulta el puente local de MetaTrader 5 y devuelve: conectado, cuentas, cuentaActiva, servidor, moneda, demo y operacionPermitida. Si el MCP de MT5 esta pareado, agrega un bloque \"mcp\" con la cuenta (balance, equity, margen) y las posiciones abiertas; si no esta pareado ese bloque no existe. Para precio, velas u otra lectura en vivo usa trader_mt5. Usar antes de responder sobre MT5; nunca pedir una URL de conexion."
    )
    async def trader_estado_mt5() -> str:
        return await _ejecutar(participante, destino, "trader_estado_mt5", {})

    @llm.function_tool(
        description=(
            "Lee datos en vivo de MetaTrader 5 por su servidor MCP. "
            "Para PRECIO usa get_marketwatch_symbols con el argumento symbol (por ejemplo "
            "clave symbol, valor XAUUSD): devuelve bid y ask reales del bróker. Sin el "
            "argumento symbol no trae cotizaciones, sólo el catalogo de simbolos: siempre "
            "ponelo. "
            "Para VELAS usa get_chart_history con cuatro argumentos: symbol, period "
            "(M1 M5 M15 M30 H1 H4 D1, entre otros), datetime_from y datetime_to en ISO "
            "8601; las velas vienen en la clave history. Si no sabes la hora actual, pedi "
            "primero get_time_information, que devuelve utc_time y trade_server_last_known_time. "
            "También hay get_trading_account_info (balance, equity, margen, tipo de cuenta), "
            "get_trading_open_positions (posiciones abiertas), "
            "economic_calendar_list_events_by_currency (calendario) y "
            "list_available_indicators."
            " Tambien: marketdata_symbol_search y marketdata_symbol_get (buscar un simbolo y sus datos del broker), get_trading_history_positions y get_trading_history_orders (historial), economic_calendar_list_values_last (ultimos datos del calendario), get_expert_journal y get_terminal_journal (diarios, para ver por que algo fallo) y list_available_expert_advisors. "
            "'herramienta' es el nombre tal cual del servidor. "
            "'argumentos' va como LISTA de pares clave/valor, nunca como objeto: por "
            "ejemplo clave symbol con valor XAUUSD, o clave limit con valor 100. Si esa "
            "herramienta no lleva argumentos, dejalo vacio. Si la respuesta viene con un "
            "error que enumera los parametros faltantes, vuelve a "
            "llamar corrigiendolos. No hace ordenes ni toca archivos ni manda peticiones por "
            "internet. Si la llamada falla o viene marcada como error, repeti ese error al "
            "usuario: nunca lo reemplaces por un precio, un saldo o una posicion que no "
            "leiste. Si la respuesta dice que falta la clave del MCP, pasale ese texto tal "
            "cual al usuario."
        )
    )
    async def trader_mt5(
        herramienta: str, argumentos: list[ParArgumentoMcpModel] | None = None
    ) -> str:
        return await _ejecutar(
            participante,
            destino,
            "trader_mt5",
            {"herramienta": herramienta, "argumentos": _pares_a_objeto(argumentos)},
        )

    @llm.function_tool(
        description="Filtro de noticias económicas de alto impacto (calendario de MT5; si MT5 no "
        "contesta, uno web gratuito). accion='proximas': qué noticias vienen en las próximas "
        "'horas' (24 por defecto), todas o las que afectan a 'simbolo'. accion='estado': si un "
        "bot o una orden en 'simbolo' está en pausa por noticias y por qué; usala cuando "
        "pregunten por qué un bot no opera. accion='configurar': prende o apaga el filtro "
        "('activo'), cambia 'minutos_antes' y 'minutos_despues' de cada noticia, "
        "'cerrar_abiertas' (cerrar o no las posiciones de los bots al entrar en la ventana), "
        "'importancia' (alta o media) y 'bloquear_ordenes_asistente'; con 'simbolo' y "
        "'monedas' (ej. US30 y USD) fija de qué monedas depende un símbolo. Configurá sólo lo "
        "que la persona pidió. Dentro de la ventana los bots no abren operaciones nuevas. Los "
        "sintéticos de Deriv nunca se pausan. Las horas vienen en UTC: pasalas a la hora de la "
        "persona. Si la respuesta trae 'aviso', decilo."
    )
    async def trader_noticias(
        accion: Literal["proximas", "estado", "configurar"] = "proximas",
        simbolo: str | None = None,
        horas: int | None = None,
        activo: bool | None = None,
        minutos_antes: int | None = None,
        minutos_despues: int | None = None,
        cerrar_abiertas: bool | None = None,
        importancia: Literal["alta", "media"] | None = None,
        bloquear_ordenes_asistente: bool | None = None,
        monedas: str | None = None,
    ) -> str:
        datos: dict = {"accion": accion}
        for clave, valor in (
            ("simbolo", simbolo),
            ("horas", horas),
            ("activo", activo),
            ("minutos_antes", minutos_antes),
            ("minutos_despues", minutos_despues),
            ("cerrar_abiertas", cerrar_abiertas),
            ("importancia", importancia),
            ("bloquear_ordenes_asistente", bloquear_ordenes_asistente),
            ("monedas", monedas),
        ):
            if valor is not None and valor != "":
                datos[clave] = valor
        return await _ejecutar(participante, destino, "trader_noticias", datos)

    @llm.function_tool(
        description="Bitácora de trading: el calendario con los días ganadores y perdedores. "
        "Con accion='resumen' devuelve el agregado por día (profit, operaciones, ganadoras, "
        "perdedoras, racha, mejor y peor día); con accion='dia' el detalle de esa fecha: cada "
        "operación cerrada con su profit, su motivo de cierre (Stop loss, Take profit, manual) "
        "y sus anotaciones. El diario vive en la máquina de la persona y se actualiza cada vez "
        "que MT5 conecta, así que responde aunque MT5 esté cerrado. Si MT5 no contesta ahora, "
        "la respuesta viene marcada con desactualizado=true más momentoLectura (última "
        "sincronización) y motivoLectura: decí esa fecha y que se pone al día con MetaTrader "
        "abierto, sin presentarlo como si fuera de hoy. Si no hay nada guardado, el error "
        "viene marcado: nunca respondas que no hubo operaciones por tu cuenta, eso sería "
        "mentirle al usuario con un sistema caído. Las anotaciones no necesitan MT5."
    )
    async def trader_bitacora(
        accion: Literal["resumen", "dia"] = "resumen",
        fecha: str | None = None,
        dias: int | None = None,
        desde: str | None = None,
        hasta: str | None = None,
    ) -> str:
        extra: dict = {}
        if fecha:
            extra["fecha"] = fecha
        if dias is not None:
            extra["dias"] = dias
        if desde:
            extra["desde"] = desde
        if hasta:
            extra["hasta"] = hasta
        return await _ejecutar(
            participante,
            destino,
            "trader_bitacora",
            {"accion": accion, **extra},
        )

    @llm.function_tool(
        description="Escribe en la bitácora lo que MT5 no sabe: el porqué. Con positionId anota "
        "esa operación concreta (nota, emoción, setup, estrategia, reglas violadas); con fecha y "
        "sin positionId anota el día entero, que admite además psicologia (qué se vio del "
        "comportamiento ese día), errores (lista de lo que hay que corregir) y planRespetado. "
        "Los errores de un día se acumulan y no se pisan: anotá uno cada vez que lo veas, y sin "
        "repetir el mismo. El positionId sale del detalle de trader_bitacora. Con positionId, si "
        "la emoción es una de calma, confianza, euforia, miedo, ansiedad, frustracion, "
        "impaciencia, venganza, aburrimiento o duda, se guarda además con intensidad (1 a 5) y "
        "momento (antes, durante, despues): eso es lo que trader_psicotrading puede contar. Sólo "
        "guarda texto en el equipo: no toca MT5, no envía órdenes ni manda nada a internet."
    )
    async def trader_bitacora_anotar(
        nota: str | None = None,
        positionId: str | None = None,
        fecha: str | None = None,
        emocion: str | None = None,
        setup: str | None = None,
        estrategia: str | None = None,
        reglasVioladas: list[str] | None = None,
        psicologia: str | None = None,
        errores: list[str] | None = None,
        planRespetado: bool | None = None,
        intensidad: int | None = None,
        momento: Literal["antes", "durante", "despues"] | None = None,
    ) -> str:
        extra: dict = {}
        if intensidad is not None:
            extra["intensidad"] = intensidad
        if momento:
            extra["momento"] = momento
        if positionId:
            extra["positionId"] = positionId
        if fecha:
            extra["fecha"] = fecha
        if emocion:
            extra["emocion"] = emocion
        if setup:
            extra["setup"] = setup
        if estrategia:
            extra["estrategia"] = estrategia
        if reglasVioladas:
            extra["reglasVioladas"] = reglasVioladas
        if psicologia:
            extra["psicologia"] = psicologia
        if errores:
            extra["errores"] = errores
        if planRespetado is not None:
            extra["planRespetado"] = planRespetado
        # La nota es opcional: se puede anotar sólo "entré sin confirmación"
        # sin tener que redactar un párrafo para que el error quede registrado.
        cuerpo: dict = dict(extra)
        if nota:
            cuerpo["nota"] = nota
        return await _ejecutar(
            participante,
            destino,
            "trader_bitacora_anotar",
            cuerpo,
        )

    @llm.function_tool(
        description="Psicotrading: lo que el historial de MT5 muestra del comportamiento y cómo "
        "salieron las operaciones según la emoción anotada. Detecta subir el lote tras una "
        "pérdida, volver a entrar enseguida tras perder (revancha), saltar de símbolo tras "
        "perder, rachas de 3 o más pérdidas, ganadoras cerradas antes del TP y, si se da el "
        "horario del plan (HH:MM, hora del bróker), operar fuera de horario. Trae también los "
        "check-ins de sesión. Decí las advertencias y los límites: con pocas operaciones un "
        "patrón puede ser casualidad, y mover el stop no se puede detectar desde el historial. "
        "Hablá de los patrones como datos, sin sermonear. Sólo lee."
    )
    async def trader_psicotrading(
        dias: int | None = None,
        desde: str | None = None,
        hasta: str | None = None,
        horarioDesde: str | None = None,
        horarioHasta: str | None = None,
    ) -> str:
        extra: dict = {}
        if dias is not None:
            extra["dias"] = dias
        if desde:
            extra["desde"] = desde
        if hasta:
            extra["hasta"] = hasta
        if horarioDesde:
            extra["horarioDesde"] = horarioDesde
        if horarioHasta:
            extra["horarioHasta"] = horarioHasta
        return await _ejecutar(participante, destino, "trader_psicotrading", extra)

    @llm.function_tool(
        description="Registra cómo llega la persona a operar (momento=inicio) o cómo se va "
        "(momento=cierre): una emoción de la lista con intensidad 1 a 5, y si quiere energía "
        "1 a 5 y una nota con sus palabras. Preguntale antes de registrarlo; no lo completes "
        "por tu cuenta. Sólo guarda en el equipo: no toca MT5."
    )
    async def trader_checkin_emocional(
        momento: Literal["inicio", "cierre"],
        emocion: Literal[
            "calma",
            "confianza",
            "euforia",
            "miedo",
            "ansiedad",
            "frustracion",
            "impaciencia",
            "venganza",
            "aburrimiento",
            "duda",
        ],
        intensidad: int,
        energia: int | None = None,
        nota: str | None = None,
        fecha: str | None = None,
    ) -> str:
        cuerpo: dict = {"momento": momento, "emocion": emocion, "intensidad": intensidad}
        if energia is not None:
            cuerpo["energia"] = energia
        if nota:
            cuerpo["nota"] = nota
        if fecha:
            cuerpo["fecha"] = fecha
        return await _ejecutar(participante, destino, "trader_checkin_emocional", cuerpo)

    @llm.function_tool(description="Cambia el simbolo visible del grafico conectado.")
    async def trader_cambiar_simbolo(simbolo: str) -> str:
        return await _ejecutar(
            participante, destino, "trader_cambiar_simbolo", {"simbolo": simbolo}
        )

    @llm.function_tool(description="Cambia la temporalidad visible del grafico conectado.")
    async def trader_cambiar_temporalidad(temporalidad: str) -> str:
        return await _ejecutar(
            participante,
            destino,
            "trader_cambiar_temporalidad",
            {"temporalidad": temporalidad},
        )

    @llm.function_tool(
        description="Compara precio, maximo y minimo del simbolo conectado en varias temporalidades a la vez (ej. 5, 60 y D). El grafico cambia de vista brevemente y vuelve a la temporalidad original al terminar."
    )
    async def trader_multi_temporalidad(temporalidades: list[str]) -> str:
        return await _ejecutar(
            participante,
            destino,
            "trader_multi_temporalidad",
            {"temporalidades": temporalidades},
        )

    @llm.function_tool(
        description="Busca y agrega un indicador al grafico por nombre completo en ingles (ej. 'Bollinger Bands', 'Relative Strength Index'). Devuelve entity_id y los parametros reales ajustables (ids sin nombre fijo, ver instrucciones)."
    )
    async def trader_agregar_indicador(nombre: str) -> str:
        return await _ejecutar(
            participante, destino, "trader_agregar_indicador", {"nombre": nombre}
        )

    @llm.function_tool(
        description="Ajusta parametros de un indicador ya agregado, usando los ids reales (ej. in_1) que devolvio trader_agregar_indicador. Nunca inventar un id que esa respuesta no incluyo. Los parametros van como LISTA de pares clave/valor, no como objeto: por ejemplo clave in_1 con valor 14, o clave in_2 con valor 0.5. Los valores tienen que ser numericos."
    )
    async def trader_configurar_indicador(
        entity_id: str, inputs: list[ParEntradaModel] | None = None
    ) -> str:
        return await _ejecutar(
            participante,
            destino,
            "trader_configurar_indicador",
            {
                "entityId": entity_id,
                "inputs": _pares_a_objeto(inputs) if inputs else None,
            },
        )

    @llm.function_tool(
        description="Elimina un indicador real por nombre visible o entity_id y comprueba que desaparecio. Para pedidos naturales como 'borra Sessions', usar nombre. Solo afirmar exito si devuelve success=true y verificado=true."
    )
    async def trader_eliminar_indicador(
        nombre: str = "", entity_id: str = ""
    ) -> str:
        return await _ejecutar(
            participante,
            destino,
            "trader_eliminar_indicador",
            {"nombre": nombre, "entityId": entity_id},
        )

    @llm.function_tool(
        description="Muestra un indicador que estaba oculto, por su entity_id."
    )
    async def trader_mostrar_indicador(entity_id: str) -> str:
        return await _ejecutar(
            participante, destino, "trader_mostrar_indicador", {"entityId": entity_id}
        )

    @llm.function_tool(
        description="Oculta un indicador del grafico sin eliminarlo, por su entity_id. Util para comparar con y sin el indicador."
    )
    async def trader_ocultar_indicador(entity_id: str) -> str:
        return await _ejecutar(
            participante, destino, "trader_ocultar_indicador", {"entityId": entity_id}
        )

    @llm.function_tool(
        description="Lee la estructura accesible de TradingView Desktop y numera lo interactivo: dialogos abiertos, casilleros de estilo, botones sin API publica. Usar antes de trader_clickear_en_pantalla, y solo cuando no exista una herramienta trader_* especifica para la accion pedida."
    )
    async def trader_buscar_en_pantalla() -> str:
        return await _ejecutar(participante, destino, "trader_buscar_en_pantalla", {})

    @llm.function_tool(
        description="Hace clic en un control devuelto por trader_buscar_en_pantalla. Una accion sensible exige confirmacion expresa."
    )
    async def trader_clickear_en_pantalla(control: str, texto: str, confirmado: bool = False) -> str:
        return await _ejecutar(
            participante,
            destino,
            "trader_clickear_en_pantalla",
            {"control": control, "texto": texto, "confirmado": confirmado},
        )

    @llm.function_tool(description="Dibuja por MCP un nivel en el grafico; no crea una orden.")
    async def trader_dibujar_nivel(
        precio: float,
        etiqueta: str,
        color: str = "amarillo",
    ) -> str:
        return await _ejecutar(
            participante,
            destino,
            "trader_dibujar_nivel",
            {"precio": precio, "etiqueta": etiqueta, "color": color},
        )

    @llm.function_tool(
        description="Traza una linea vertical sobre el tiempo de una vela del grafico (ultimo maximo, ultimo minimo o precio actual de las ultimas 30 velas). Sirve para marcar un momento concreto. Si el dibujo no llega a crearse devuelve success:false en vez de dar por hecho que quedo marcado."
    )
    async def trader_dibujar_linea_vertical(
        tiempo: Literal["ultimo_maximo", "ultimo_minimo", "precio_actual"],
        etiqueta: str,
        color: str = "amarillo",
    ) -> str:
        return await _ejecutar(
            participante,
            destino,
            "trader_dibujar_linea_vertical",
            {"tiempo": tiempo, "etiqueta": etiqueta, "color": color},
        )

    @llm.function_tool(
        description="Traza una linea de tendencia real (dos puntos, con pendiente) entre el ultimo maximo, el ultimo minimo o el precio actual de las ultimas 30 velas. Nunca inventa fechas: lee los puntos reales del grafico."
    )
    async def trader_dibujar_tendencia(
        desde: Literal["ultimo_maximo", "ultimo_minimo", "precio_actual"],
        hasta: Literal["ultimo_maximo", "ultimo_minimo", "precio_actual"],
        etiqueta: str,
        color: str = "amarillo",
    ) -> str:
        return await _ejecutar(
            participante,
            destino,
            "trader_dibujar_tendencia",
            {"desde": desde, "hasta": hasta, "etiqueta": etiqueta, "color": color},
        )

    @llm.function_tool(
        description=(
            "Traza un retroceso de Fibonacci real en TradingView. Lo correcto: pasar desde_precio y hasta_precio "
            "con los precios EXACTOS del swing que dio trader_estructura_precio (inicio y final del tramo); la "
            "hora de cada punta sale de la vela que tiene ese maximo o minimo. Sin precios, va entre el maximo, "
            "el minimo o el precio actual de las ultimas 30 velas. Nunca inventa fechas."
        )
    )
    async def trader_dibujar_fibonacci(
        desde: Literal["ultimo_maximo", "ultimo_minimo", "precio_actual"] = "ultimo_minimo",
        hasta: Literal["ultimo_maximo", "ultimo_minimo", "precio_actual"] = "ultimo_maximo",
        etiqueta: str = "Fibonacci",
        desde_precio: float = 0.0,
        hasta_precio: float = 0.0,
    ) -> str:
        args: dict = {"desde": desde, "hasta": hasta, "etiqueta": etiqueta}
        if desde_precio > 0 and hasta_precio > 0:
            args.update(desde_precio=desde_precio, hasta_precio=hasta_precio)
        return await _ejecutar(participante, destino, "trader_dibujar_fibonacci", args)

    @llm.function_tool(
        description="Dibuja un rectangulo real (dos puntos opuestos) entre el ultimo maximo, el ultimo minimo o el precio actual de las ultimas 30 velas. Para marcar una zona o rango de precios, no una linea. Nunca inventa fechas: lee los puntos reales del grafico."
    )
    async def trader_dibujar_rectangulo(
        desde: Literal["ultimo_maximo", "ultimo_minimo", "precio_actual"],
        hasta: Literal["ultimo_maximo", "ultimo_minimo", "precio_actual"],
        etiqueta: str = "Rectángulo",
    ) -> str:
        return await _ejecutar(
            participante,
            destino,
            "trader_dibujar_rectangulo",
            {"desde": desde, "hasta": hasta, "etiqueta": etiqueta},
        )

    @llm.function_tool(
        description="Lista las pestanas abiertas en TradingView Desktop: id real, titulo visible y cual esta activa."
    )
    async def trader_listar_pestanas() -> str:
        return await _ejecutar(participante, destino, "trader_listar_pestanas", {})

    @llm.function_tool(
        description="Activa una pestana ya abierta en TradingView Desktop, por el id que devolvio trader_listar_pestanas."
    )
    async def trader_cambiar_pestana(id: str) -> str:
        return await _ejecutar(participante, destino, "trader_cambiar_pestana", {"id": id})

    @llm.function_tool(
        description="Abre una pestana nueva en TradingView Desktop (queda vacia, sin simbolo cargado)."
    )
    async def trader_nueva_pestana() -> str:
        return await _ejecutar(participante, destino, "trader_nueva_pestana", {})

    @llm.function_tool(
        description="Cierra una pestana de TradingView Desktop por el id que devolvio trader_listar_pestanas."
    )
    async def trader_cerrar_pestana(id: str) -> str:
        return await _ejecutar(participante, destino, "trader_cerrar_pestana", {"id": id})

    @llm.function_tool(
        description="Cambia el layout de paneles de TradingView Desktop. Valores: 1, 2, 3, 4 (opcionalmente con h/v, ej. 2v). Utile para preparar un workspace multi-panel."
    )
    async def trader_cambiar_layout(layout: str) -> str:
        return await _ejecutar(
            participante, destino, "trader_cambiar_layout", {"layout": layout}
        )

    @llm.function_tool(
        description="Lee los simbolos visibles en el panel de Watchlist de TradingView Desktop. El panel debe estar abierto."
    )
    async def trader_leer_watchlist() -> str:
        return await _ejecutar(participante, destino, "trader_leer_watchlist", {})

    @llm.function_tool(description="Lee hasta 500 velas OHLCV reales del grafico actual para analisis tecnico.")
    async def trader_obtener_ohlcv(limite: int = 200) -> str:
        return await _ejecutar(participante, destino, "trader_obtener_ohlcv", {"limite": limite})

    @llm.function_tool(description="Lee una cotizacion real de TradingView y restaura el simbolo original si se consulto otro.")
    async def trader_obtener_quote(simbolo: str = "") -> str:
        return await _ejecutar(participante, destino, "trader_obtener_quote", {"simbolo": simbolo})

    @llm.function_tool(description="Lee los valores numericos reales de los indicadores visibles.")
    async def trader_valores_indicadores() -> str:
        return await _ejecutar(participante, destino, "trader_valores_indicadores", {})

    @llm.function_tool(description="Lista las alertas reales de TradingView con sus ids y estado.")
    async def trader_listar_alertas() -> str:
        return await _ejecutar(participante, destino, "trader_listar_alertas", {})

    @llm.function_tool(description="Borra alertas y verifica que desaparecieron. Requiere confirmacion expresa.")
    async def trader_eliminar_alertas(
        alert_ids: list[str] | None = None,
        delete_all: bool = False,
        confirmado: bool = False,
    ) -> str:
        return await _ejecutar(
            participante,
            destino,
            "trader_eliminar_alertas",
            {"alert_ids": alert_ids or [], "delete_all": delete_all, "confirmado": confirmado},
        )

    @llm.function_tool(description="Lee el codigo fuente real del Editor Pine.")
    async def trader_pine_leer() -> str:
        return await _ejecutar(participante, destino, "trader_pine_leer", {})

    @llm.function_tool(description="Reemplaza y relee el codigo Pine. Requiere confirmacion expresa porque sobrescribe el editor.")
    async def trader_pine_establecer(source: str, confirmado: bool = False) -> str:
        return await _ejecutar(participante, destino, "trader_pine_establecer", {"source": source, "confirmado": confirmado})

    @llm.function_tool(description="Lee los marcadores reales de error del Editor Pine.")
    async def trader_pine_errores() -> str:
        return await _ejecutar(participante, destino, "trader_pine_errores", {})

    @llm.function_tool(description="Compila Pine y relee errores; solo afirmar exito si compiled=true.")
    async def trader_pine_compilar() -> str:
        return await _ejecutar(participante, destino, "trader_pine_compilar", {})

    @llm.function_tool(description="Lista paneles, simbolos, temporalidades y panel activo del layout actual.")
    async def trader_listar_paneles() -> str:
        return await _ejecutar(participante, destino, "trader_listar_paneles", {})

    @llm.function_tool(description="Enfoca un panel por indice y verifica el panel activo.")
    async def trader_enfocar_panel(index: int) -> str:
        return await _ejecutar(participante, destino, "trader_enfocar_panel", {"index": index})

    @llm.function_tool(description="Cambia el simbolo de un panel y relee el simbolo real.")
    async def trader_simbolo_panel(index: int, simbolo: str) -> str:
        return await _ejecutar(participante, destino, "trader_simbolo_panel", {"index": index, "simbolo": simbolo})

    @llm.function_tool(description="Agrega simbolos al Watchlist y verifica cuales aparecieron. Requiere confirmacion expresa.")
    async def trader_watchlist_agregar(simbolos: list[str], confirmado: bool = False) -> str:
        return await _ejecutar(participante, destino, "trader_watchlist_agregar", {"simbolos": simbolos, "confirmado": confirmado})

    @llm.function_tool(description="Quita simbolos del Watchlist y verifica cuales desaparecieron. Requiere confirmacion expresa.")
    async def trader_watchlist_quitar(simbolos: list[str], confirmado: bool = False) -> str:
        return await _ejecutar(participante, destino, "trader_watchlist_quitar", {"simbolos": simbolos, "confirmado": confirmado})

    @llm.function_tool(description="Lee el estado real de Bar Replay sin operar.")
    async def trader_replay_estado() -> str:
        return await _ejecutar(participante, destino, "trader_replay_estado", {})

    @llm.function_tool(description="Inicia Bar Replay visual y espera confirmacion de TradingView. No compra ni vende.")
    async def trader_replay_iniciar(fecha: str = "") -> str:
        return await _ejecutar(participante, destino, "trader_replay_iniciar", {"fecha": fecha})

    @llm.function_tool(description="Avanza una vela en Bar Replay y verifica el cambio de fecha.")
    async def trader_replay_avanzar() -> str:
        return await _ejecutar(participante, destino, "trader_replay_avanzar", {})

    @llm.function_tool(description="Activa o pausa autoplay visual con una demora segura admitida por TradingView.")
    async def trader_replay_autoplay(demora_ms: int | None = None) -> str:
        return await _ejecutar(participante, destino, "trader_replay_autoplay", {"demora_ms": demora_ms})

    @llm.function_tool(description="Detiene Bar Replay y verifica el estado posterior.")
    async def trader_replay_detener() -> str:
        return await _ejecutar(participante, destino, "trader_replay_detener", {})

    @llm.function_tool(description="Lee las metricas reales del Strategy Tester. Solo lectura.")
    async def trader_strategy_resultados() -> str:
        return await _ejecutar(participante, destino, "trader_strategy_resultados", {})

    @llm.function_tool(description="Lee operaciones calculadas por la estrategia del grafico. No ejecuta ordenes.")
    async def trader_strategy_operaciones(max_trades: int = 20) -> str:
        return await _ejecutar(participante, destino, "trader_strategy_operaciones", {"max_trades": max_trades})

    @llm.function_tool(
        description="Elimina un dibujo (linea, nivel, tendencia) del grafico por su entity_id (el que devolvieron trader_dibujar_nivel o trader_dibujar_tendencia)."
    )
    async def trader_eliminar_dibujo(entity_id: str) -> str:
        return await _ejecutar(
            participante, destino, "trader_eliminar_dibujo", {"entityId": entity_id}
        )

    @llm.function_tool(
        description="Elimina TODOS los dibujos del grafico de una vez (lineas, niveles, tendencias). Accion irreversible."
    )
    async def trader_eliminar_todos_dibujos() -> str:
        return await _ejecutar(participante, destino, "trader_eliminar_todos_dibujos", {})

    @llm.function_tool(
        description='Dibuja una posicion Long en el grafico con Entry, Stop Loss y Take Profit usando la herramienta nativa de TradingView (cuadro de risk/reward). CANDADO: solo dibuja si en esta sesion ya analiste el simbolo del grafico con trader_multi_temporalidad Y con trader_obtener_ohlcv o trader_valores_indicadores; si falta alguna, devuelve el error con las llamadas que faltan y no dibuja nada. Mandá "tp" si el usuario dio un precio de take profit explicito, o "ratio" (ej. 2 para una relacion riesgo/beneficio de 1:2) si dio una relacion en vez de un precio -- el take profit se calcula solo, nunca lo calcules vos mentalmente. Devuelve entity_id para eliminar despues.'
    )
    async def trader_dibujar_long_position(
        entrada: float,
        sl: float,
        tp: float | None = None,
        ratio: float | None = None,
        etiqueta: str = "Long",
    ) -> str:
        return await _ejecutar(
            participante,
            destino,
            "trader_dibujar_long_position",
            {"entrada": entrada, "sl": sl, "tp": tp, "ratio": ratio, "etiqueta": etiqueta},
        )

    @llm.function_tool(
        description='Dibuja una posicion Short en el grafico con Entry, Stop Loss y Take Profit usando la herramienta nativa de TradingView (cuadro de risk/reward). CANDADO: solo dibuja si en esta sesion ya analiste el simbolo del grafico con trader_multi_temporalidad Y con trader_obtener_ohlcv o trader_valores_indicadores; si falta alguna, devuelve el error con las llamadas que faltan y no dibuja nada. Mandá "tp" si el usuario dio un precio de take profit explicito, o "ratio" (ej. 2 para una relacion riesgo/beneficio de 1:2) si dio una relacion en vez de un precio -- el take profit se calcula solo, nunca lo calcules vos mentalmente. Devuelve entity_id para eliminar despues.'
    )
    async def trader_dibujar_short_position(
        entrada: float,
        sl: float,
        tp: float | None = None,
        ratio: float | None = None,
        etiqueta: str = "Short",
    ) -> str:
        return await _ejecutar(
            participante,
            destino,
            "trader_dibujar_short_position",
            {"entrada": entrada, "sl": sl, "tp": tp, "ratio": ratio, "etiqueta": etiqueta},
        )

    @llm.function_tool(
        description="Crea una alerta por MCP solo despues de repetir simbolo y condicion y recibir confirmacion explicita."
    )
    async def trader_crear_alerta(
        simbolo: str,
        condicion: str,
        mensaje: str = "",
        confirmado: bool = False,
    ) -> str:
        return await _ejecutar(
            participante,
            destino,
            "trader_crear_alerta",
            {
                "simbolo": simbolo,
                "condicion": condicion,
                "mensaje": mensaje,
                "confirmado": confirmado,
            },
        )

    @llm.function_tool(
        description='Prepara y valida una orden pero NO la envia: devuelve un id y una vista previa que deben mostrarse al usuario. Con MT5 conectado la validacion la hace el propio broker contra la cuenta de MT5; sin MT5 se previsualiza contra TradingView. Nunca afirmes que quedo enviada o ejecutada: eso solo puede decirlo trader_confirmar_orden cuando vuelva con el resultado. Si el usuario dio una relacion riesgo/beneficio (ej. "1 a 2") en vez de un take profit explicito, mandá "ratio_riesgo_beneficio" junto con "precio" y "stop_loss" -- el take profit se calcula solo. lado: compra o venta. tipo: mercado, limite o stop.'
    )
    async def trader_preparar_orden(
        simbolo: str,
        lado: str,
        cantidad: float | str,
        tipo: str = "mercado",
        precio: float | str | None = None,
        stop_loss: float | str | None = None,
        take_profit: float | str | None = None,
        ratio_riesgo_beneficio: float | str | None = None,
    ) -> str:
        # Tipos abiertos a proposito: ver `argumentos_orden`.
        try:
            lado, tipo = argumentos_orden.lado(lado), argumentos_orden.tipo(tipo)
            cantidad = argumentos_orden.numero("cantidad", cantidad)
            precio = argumentos_orden.numero("precio", precio)
            stop_loss = argumentos_orden.numero("stop_loss", stop_loss)
            take_profit = argumentos_orden.numero("take_profit", take_profit)
            ratio_riesgo_beneficio = argumentos_orden.numero("ratio_riesgo_beneficio", ratio_riesgo_beneficio)
        except ValueError as error:
            return json.dumps(
                {"ok": False, "tipo": "VALIDATION_ERROR", "mensaje": f"No se preparo nada: {error}"},
                ensure_ascii=False,
            )
        respuesta = await _ejecutar(
            participante,
            destino,
            "trader_preparar_orden",
            {
                "simbolo": simbolo,
                "lado": lado,
                "tipo": tipo,
                "cantidad": cantidad,
                "precio": precio,
                "stopLoss": stop_loss,
                "takeProfit": take_profit,
                "ratioRiesgoBeneficio": ratio_riesgo_beneficio,
            },
        )
        senal = senal_de_preparada(respuesta)
        if senal is None:
            return respuesta
        # La senal queda en el libro antes de que nada salga. Si el libro la
        # rechaza, trader_confirmar_orden no la va a mandar.
        recibida = _LIBRO_ORDENES.libro.recibir(senal)
        datos = json.loads(respuesta)
        datos["libro"] = (
            {"estado": recibida.estado, "estrategia": senal["estrategia"]}
            if recibida.aceptada
            else {"estado": recibida.estado, "motivo": recibida.motivo}
        )
        return json.dumps(datos, ensure_ascii=False)

    @llm.function_tool(
        description="Envia la orden que preparo trader_preparar_orden, sin cartel de confirmacion, a la cuenta abierta en MetaTrader (demo o real; el campo cuenta dice cual). Antes la mide contra los limites de la estrategia activa y el guardian de la cuenta: si vuelve estado bloqueada_por_estrategia NO salio, y hay que decir cada motivo. Solo salio si vuelve ejecutada=true. Sin MT5 se envia por TradingView."
    )
    async def trader_confirmar_orden(id: str) -> str:
        libro = _LIBRO_ORDENES.libro
        fila = libro.ver(id)
        if fila is None:
            return json.dumps(
                {"ok": False, "mensaje": "Esa orden no esta en el libro de senales: prepararla de nuevo con trader_preparar_orden."},
                ensure_ascii=False,
            )
        # Con COMITE_OBLIGATORIO=1, sin consenso reciente de los dos cerebros no sale.
        motivo_comite = _COMITE.habilita(fila["datos"]["simbolo"], fila["datos"]["lado"])
        if motivo_comite:
            return json.dumps(
                {"ok": False, "estado": "frenada_por_comite", "mensaje": motivo_comite},
                ensure_ascii=False,
            )
        respuestas: list[str] = []

        async def enviar(_senal: dict[str, Any]) -> dict[str, Any]:
            respuesta = await _ejecutar(participante, destino, "trader_confirmar_orden", {"id": id})
            respuestas.append(respuesta)
            return leer_envio(respuesta)

        procesada = await modo_sombra.procesar(libro, id, enviar)
        salida: dict[str, Any] = {"libro": procesada}
        if respuestas:
            try:
                salida["resultado"] = json.loads(respuestas[-1])
            except ValueError:
                salida["resultado"] = respuestas[-1]
        return json.dumps(salida, ensure_ascii=False, default=str)

    @llm.function_tool(
        description=(
            "Comite de dos cerebros (Anthropic y OpenAI): cada uno analiza por separado los datos "
            "que le pases y da su veredicto (comprar, vender o esperar, con entrada, stop, objetivo, "
            "razones y lo que haria fallar la operacion). Hay consenso solo si los dos dicen lo mismo. "
            "Usalo antes de preparar una orden. En contexto pone TODO lo que leiste en este turno con "
            "sus numeros (velas, indicadores, precio, de que plataforma salio) y la estrategia activa: "
            "los cerebros no ven nada mas. Si obligatorio es true, sin consenso no se puede confirmar la orden."
        )
    )
    async def trader_comite(simbolo: str, contexto: str) -> str:
        resultado = await _COMITE.deliberar(simbolo, contexto)
        return json.dumps(resultado, ensure_ascii=False, default=str)

    @llm.function_tool(
        description=(
            "Modo sombra de una estrategia: con accion prender, sus ordenes pasan por todo el "
            "circuito pero NO salen a MT5, y queda anotado lo que habria hecho; apagar la vuelve a "
            "operar; resumen dice que habria hecho cada estrategia y que ordenes quedaron inciertas "
            "(sin saber si salieron) para revisar en MT5. La estrategia es el nombre de la estrategia "
            "activa, o 'manual' para las ordenes sin estrategia."
        )
    )
    async def trader_modo_sombra(
        accion: Literal["prender", "apagar", "resumen"], estrategia: str = ""
    ) -> str:
        libro = _LIBRO_ORDENES.libro
        nombre = estrategia.strip()
        if accion in ("prender", "apagar"):
            if not nombre:
                return json.dumps({"ok": False, "mensaje": "Falta el nombre de la estrategia."}, ensure_ascii=False)
            libro.poner_en_sombra(nombre, accion == "prender")
            return json.dumps({"ok": True, "estrategia": nombre, "en_sombra": libro.en_sombra(nombre)}, ensure_ascii=False)
        return json.dumps(
            {
                "resumen": modo_sombra.resumen_sombra(libro),
                "por_conciliar": libro.por_conciliar(),
                "al_arrancar": _LIBRO_ORDENES.al_arrancar,
            },
            ensure_ascii=False,
            default=str,
        )

    @llm.function_tool(
        description="Cierra una posicion abierta en MetaTrader 5, entera o una parte, en la cuenta abierta (demo o real), sin cartel de confirmacion. position_id es el ticket que da get_trading_open_positions o trader_estado_mt5; cantidad (lotes) es opcional y sin ella cierra todo. Solo esta cerrada si vuelve ejecutada=true; si no, deci el retcode y que no se cerro."
    )
    async def trader_cerrar_posicion(position_id: str, cantidad: float | None = None) -> str:
        argumentos: dict[str, Any] = {"positionId": position_id}
        if cantidad is not None:
            argumentos["cantidad"] = cantidad
        return await _ejecutar(participante, destino, "trader_cerrar_posicion", argumentos)

    @llm.function_tool(
        description="Mueve el stop loss y/o el take profit de una posicion abierta en MetaTrader 5 (demo o real), sin cartel de confirmacion. Pedi position_id y simbolo tal como figuran en get_trading_open_positions, y el precio nuevo de stop_loss, take_profit o ambos. El que no mandes queda como esta. Solo se movio si vuelve ejecutada=true; si no, deci el retcode."
    )
    async def trader_modificar_posicion(
        position_id: str,
        simbolo: str,
        stop_loss: float | None = None,
        take_profit: float | None = None,
    ) -> str:
        argumentos: dict[str, Any] = {"positionId": position_id, "simbolo": simbolo}
        if stop_loss is not None:
            argumentos["stopLoss"] = stop_loss
        if take_profit is not None:
            argumentos["takeProfit"] = take_profit
        return await _ejecutar(participante, destino, "trader_modificar_posicion", argumentos)

    @llm.function_tool(description="Busca reglas, preferencias, lecciones y diario en la memoria local del usuario.")
    async def trader_consultar_memoria(consulta: str = "", limite: int = 12) -> str:
        return await _ejecutar(
            participante,
            destino,
            "trader_consultar_memoria",
            {"consulta": consulta, "limite": limite},
        )

    @llm.function_tool(
        description="Guarda memoria local solo por pedido o confirmacion expresa; nunca guarda secretos. Categorias: estrategia, preferencia, leccion, diario, perfil, regla."
    )
    async def trader_recordar(
        categoria: Literal["estrategia", "preferencia", "leccion", "diario", "perfil", "regla"],
        contenido: str,
        etiquetas: list[str] | None = None,
    ) -> str:
        return await _ejecutar(
            participante,
            destino,
            "trader_recordar",
            {
                "categoria": categoria,
                "contenido": contenido,
                "etiquetas": etiquetas or [],
            },
        )

    @llm.function_tool(
        description=(
            "Guarda una estrategia estructurada solo despues de la confirmacion expresa de la persona. "
            "El nombre es obligatorio y lo elige la persona. Los campos no dichos van vacios o null; nunca se inventan. "
            "Cada indicador lleva sus parametros como LISTA de pares clave/valor (ej. clave periodo con valor 14), no como objeto. "
            "limites lleva la gestion de riesgo que la persona definio (porcentajes del saldo, lote, horario); "
            "limites_por_activo, lo que cambia en un activo. Solo lo que la persona dijo: lo que falta no limita. "
            "Para que el codigo los haga cumplir, activala con trader_activar_estrategia."
        )
    )
    async def trader_guardar_estrategia(
        nombre: str,
        indicadores: list[IndicadorEstrategiaModel],
        activos: list[str] | None = None,
        temporalidad: str = "",
        entrada: EntradaEstrategiaModel | None = None,
        filtros: list[str] | None = None,
        salida: SalidaEstrategiaModel | None = None,
        ejemplos: list[EjemploEstrategiaModel] | None = None,
        notas: str = "",
        limites: LimitesEstrategiaModel | None = None,
        limites_por_activo: list[LimitesPorActivoModel] | None = None,
    ) -> str:
        return await _ejecutar(
            participante,
            destino,
            "trader_guardar_estrategia",
            {
                "nombre": nombre,
                "activos": activos or [],
                "temporalidad": temporalidad,
                "indicadores": [
                    {
                        "nombre": indicador.nombre,
                        "parametros": _pares_a_objeto(indicador.parametros),
                    }
                    for indicador in indicadores
                ],
                "entrada": entrada.model_dump()
                if entrada
                else {"descripcion": "", "condiciones": []},
                "filtros": filtros or [],
                "salida": salida.model_dump() if salida else {"stop": None, "objetivo": None},
                "ejemplos": [e.model_dump() for e in (ejemplos or [])],
                "notas": notas,
                "limites": _limites_a_objeto(limites),
                "limitesPorActivo": [_limites_a_objeto(r) for r in (limites_por_activo or [])],
            },
        )

    @llm.function_tool(
        description=(
            "Elige la estrategia guardada (trader_guardar_estrategia) cuyos limites de riesgo el codigo "
            "hace cumplir antes de cada orden: activos, horario, lote maximo, riesgo por operacion, "
            "perdida diaria, drawdown, stop obligatorio y beneficio/riesgo minimo. Solo se activa si tiene "
            "riesgo por operacion (o lote maximo) y perdida diaria maxima que haya definido la persona. Nunca "
            "ofrezcas ni armes una estrategia, regla o ajuste para saltear un limite o un bloqueo: si una orden "
            "esta bloqueada, deci por que y que limite puede cambiar la persona. Devuelve la estrategia activa."
        )
    )
    async def trader_activar_estrategia(nombre: str) -> str:
        return await _ejecutar(participante, destino, "trader_activar_estrategia", {"nombre": nombre})

    @llm.function_tool(description="Dice el perfil del trader de esta instalacion (con su nombre se guardan su memoria, sus estrategias, su estrategia activa y su bitacora), la estrategia activa y las estrategias guardadas. Solo lectura: el perfil se cambia desde el Centro de control y se aplica al reiniciar la app.")
    async def trader_perfil() -> str:
        return await _ejecutar(participante, destino, "trader_perfil", {})

    @llm.function_tool(
        description="Carga conocimiento de trading bajo demanda. Temas: psicologia, disciplina, gestion_riesgo, estructura_mercado, accion_precio, indicadores, sesiones, errores_comunes, multi_temporalidad, volumen, glosario. Usar cuando el usuario pregunta sobre un concepto o cuando necesitas fundamentar un analisis."
    )
    async def trader_consultar_conocimiento(tema: str) -> str:
        return gestor_conocimiento.cargar_tema(tema)

    @llm.function_tool(
        description="Carga una habilidad (procedimiento paso a paso). Habilidades: analizar_grafico, preparar_operacion, supervisar_disciplina, modo_aprendizaje. Usar cuando el usuario pide analizar, preparar una operacion, cuando detectas señales emocionales o cuando esta activo Modo Aprendizaje."
    )
    async def trader_consultar_habilidad(nombre: str) -> str:
        return gestor_conocimiento.cargar_habilidad(nombre)

    @llm.function_tool(
        description="Carga la estrategia activa del usuario. Devuelve la configuracion completa: mercados, temporalidades, setups, reglas de entrada/salida, gestion de riesgo. Usar antes de analizar o preparar operaciones para verificar que se cumplen los criterios."
    )
    async def trader_cargar_estrategia(nombre: str = "ejemplo") -> str:
        return gestor_conocimiento.cargar_estrategia(nombre)

    tools = [
        abrir_url,
        buscar_web,
        abrir_aplicacion,
        abrir_carpeta,
        inspeccionar_pagina,
        hacer_click,
        escribir_en_pagina,
        desplazar_pagina,
        navegar_pagina,
        inspeccionar_windows,
    ]
    if trader:
        tools.extend(
            [
                trader_estado_grafico,
                trader_capturar_estado,
                trader_verificar_cambio,
                trader_estado_mt5,
                trader_mt5,
                trader_noticias,
                trader_bitacora,
                trader_bitacora_anotar,
                trader_psicotrading,
                trader_checkin_emocional,
                trader_cambiar_simbolo,
                trader_cambiar_temporalidad,
                trader_multi_temporalidad,
                trader_agregar_indicador,
                trader_configurar_indicador,
                trader_eliminar_indicador,
                trader_mostrar_indicador,
                trader_ocultar_indicador,
                trader_buscar_en_pantalla,
                trader_clickear_en_pantalla,
                trader_dibujar_nivel,
                trader_dibujar_linea_vertical,
                trader_dibujar_tendencia,
                trader_dibujar_fibonacci,
                trader_dibujar_rectangulo,
                trader_listar_pestanas,
                trader_cambiar_pestana,
                trader_nueva_pestana,
                trader_cerrar_pestana,
                trader_cambiar_layout,
                trader_leer_watchlist,
                trader_obtener_ohlcv,
                trader_obtener_quote,
                trader_valores_indicadores,
                trader_listar_alertas,
                trader_eliminar_alertas,
                trader_pine_leer,
                trader_pine_establecer,
                trader_pine_errores,
                trader_pine_compilar,
                trader_listar_paneles,
                trader_enfocar_panel,
                trader_simbolo_panel,
                trader_watchlist_agregar,
                trader_watchlist_quitar,
                trader_replay_estado,
                trader_replay_iniciar,
                trader_replay_avanzar,
                trader_replay_autoplay,
                trader_replay_detener,
                trader_strategy_resultados,
                trader_strategy_operaciones,
                trader_eliminar_dibujo,
                trader_eliminar_todos_dibujos,
                trader_dibujar_long_position,
                trader_dibujar_short_position,
                trader_crear_alerta,
                trader_preparar_orden,
                trader_confirmar_orden,
                trader_cerrar_posicion,
                trader_modificar_posicion,
                trader_activar_estrategia,
                trader_perfil,
                trader_modo_sombra,
                *([trader_comite] if _COMITE.encendido else []),
                trader_consultar_memoria,
                trader_recordar,
                trader_guardar_estrategia,
                trader_consultar_conocimiento,
                trader_consultar_habilidad,
                trader_cargar_estrategia,
            ]
        )
    return tools
