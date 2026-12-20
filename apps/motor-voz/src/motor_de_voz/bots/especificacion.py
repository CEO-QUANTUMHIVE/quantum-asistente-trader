"""La definicion de un bot: que mira, cuando entra y como sale.

Se valida todo aca, antes de generar codigo o correr un backtest: un EA con
un stop en cero o un periodo negativo no es un bot, es un accidente.
"""

from __future__ import annotations

import re
import zlib
from dataclasses import dataclass, field
from typing import Any

from motor_de_voz.bots.sinteticos import es_sintetico

TIPOS = ("cruce_medias", "rsi", "ruptura", "bollinger_rebote")
LADOS = ("compra", "venta", "ambos")
TIPOS_MEDIA = ("sma", "ema")

# Temporalidad -> (constante de MQL5, resolucion de TradingView)
TEMPORALIDADES: dict[str, tuple[str, str]] = {
    "M1": ("PERIOD_M1", "1"),
    "M5": ("PERIOD_M5", "5"),
    "M15": ("PERIOD_M15", "15"),
    "M30": ("PERIOD_M30", "30"),
    "H1": ("PERIOD_H1", "60"),
    "H4": ("PERIOD_H4", "240"),
    "D1": ("PERIOD_D1", "1D"),
}

_NOMBRE = re.compile(r"^[A-Za-z][A-Za-z0-9_]{0,39}$")
# Con espacios y paréntesis: los sintéticos de Deriv ("Volatility 100 (1s) Index").
_SIMBOLO = re.compile(r"^[A-Za-z0-9._#-][A-Za-z0-9._#() -]{0,39}$")


class EspecificacionInvalida(ValueError):
    """La estrategia no se puede convertir en bot. El mensaje dice por que."""



# Las órdenes que manda el asistente (puente MT5) llevan este número. Un bot
# con el mismo se mezclaría con ellas en resultados y en el guardián.
MAGICO_MANUAL = 8142026


def magico_para(nombre: str) -> int:
    """Número mágico propio y estable de cada bot, sacado de su nombre.

    Antes todos los bots generados salían con 8142026: el segundo chocaba con
    el primero y los dos con las órdenes manuales. 81.000.000 a 81.999.999 no
    toca ese número.
    """
    return 81_000_000 + zlib.crc32(nombre.strip().lower().encode("utf-8")) % 1_000_000

@dataclass(frozen=True)
class Especificacion:
    nombre: str
    simbolo: str
    temporalidad: str
    tipo: str
    lado: str = "ambos"
    lote: float = 0.01
    stop_puntos: int = 300
    tp_puntos: int = 600
    # cruce_medias
    media_rapida: int = 9
    media_lenta: int = 21
    tipo_media: str = "ema"
    # rsi
    rsi_periodo: int = 14
    rsi_sobreventa: float = 30.0
    rsi_sobrecompra: float = 70.0
    # ruptura
    ruptura_velas: int = 20
    # bollinger_rebote
    bollinger_periodo: int = 20
    bollinger_desviaciones: float = 2.0
    magic: int = 0
    # Horario para ABRIR, en hora del servidor de MT5 (la de sus velas). -1 y
    # -1: todo el dia. hasta es exclusivo; si es menor que desde, cruza la
    # medianoche. Lo usan senales.py (backtest) y mql5.py (el EA) igual.
    hora_desde: int = -1
    hora_hasta: int = -1
    extras: dict[str, Any] = field(default_factory=dict, compare=False)

    @property
    def con_horario(self) -> bool:
        return self.hora_desde >= 0 and self.hora_hasta >= 0

    def abre_a_las(self, hora: int) -> bool:
        """Si a esa hora del servidor se puede abrir."""
        if not self.con_horario:
            return True
        if self.hora_desde < self.hora_hasta:
            return self.hora_desde <= hora < self.hora_hasta
        return hora >= self.hora_desde or hora < self.hora_hasta

    @property
    def periodo_mql5(self) -> str:
        return TEMPORALIDADES[self.temporalidad][0]

    @property
    def resolucion_tradingview(self) -> str:
        return TEMPORALIDADES[self.temporalidad][1]

    def describir(self) -> str:
        lados = {"compra": "solo compras", "venta": "solo ventas", "ambos": "compras y ventas"}[self.lado]
        if self.tipo == "cruce_medias":
            regla = (
                f"cruce de {self.tipo_media.upper()} {self.media_rapida} sobre "
                f"{self.tipo_media.upper()} {self.media_lenta}"
            )
        elif self.tipo == "rsi":
            regla = (
                f"RSI {self.rsi_periodo} saliendo de sobreventa {self.rsi_sobreventa:g} "
                f"(compra) o de sobrecompra {self.rsi_sobrecompra:g} (venta)"
            )
        elif self.tipo == "bollinger_rebote":
            regla = (
                f"rebote en Bandas de Bollinger {self.bollinger_periodo}/{self.bollinger_desviaciones:g}: "
                "compra si la vela pincha la banda inferior y cierra adentro, vende si pincha la "
                "superior y cierra adentro"
            )
        else:
            regla = f"cierre fuera del rango de las ultimas {self.ruptura_velas} velas"
        horario = (
            f", abre de {self.hora_desde}:00 a {self.hora_hasta}:00 (hora del servidor)"
            if self.con_horario
            else ""
        )
        return (
            f"{self.nombre}: {self.simbolo} {self.temporalidad}, {regla}, {lados}, "
            f"lote {self.lote:g}, SL {self.stop_puntos} pts, TP {self.tp_puntos} pts{horario}"
        )


def _entero(valor: Any, nombre: str, minimo: int, maximo: int) -> int:
    try:
        numero = int(valor)
    except (TypeError, ValueError):
        raise EspecificacionInvalida(f"{nombre} tiene que ser un numero entero.") from None
    if float(valor) != numero:
        raise EspecificacionInvalida(f"{nombre} tiene que ser un numero entero.")
    if not minimo <= numero <= maximo:
        raise EspecificacionInvalida(f"{nombre} tiene que estar entre {minimo} y {maximo}.")
    return numero


def _real(valor: Any, nombre: str, minimo: float, maximo: float) -> float:
    try:
        numero = float(valor)
    except (TypeError, ValueError):
        raise EspecificacionInvalida(f"{nombre} tiene que ser un numero.") from None
    if not minimo <= numero <= maximo:
        raise EspecificacionInvalida(f"{nombre} tiene que estar entre {minimo:g} y {maximo:g}.")
    return numero


def validar(datos: dict[str, Any]) -> Especificacion:
    """Arma una Especificacion o tira EspecificacionInvalida con el motivo."""
    nombre = str(datos.get("nombre") or "").strip()
    if not _NOMBRE.match(nombre):
        raise EspecificacionInvalida(
            "nombre: letras, numeros y guion bajo, empezando con letra, hasta 40 (ej. CruceUS30_H1)."
        )
    simbolo = " ".join(str(datos.get("simbolo") or "").split())
    # Espacios solo en sinteticos: "US 30" es un error de dictado, no un simbolo.
    if not _SIMBOLO.match(simbolo) or (" " in simbolo and not es_sintetico(simbolo)):
        raise EspecificacionInvalida("simbolo invalido (ej. US30, EURUSD, US30.cash, Volatility 75 Index).")
    temporalidad = str(datos.get("temporalidad") or "").strip().upper()
    if temporalidad not in TEMPORALIDADES:
        raise EspecificacionInvalida(f"temporalidad: una de {', '.join(TEMPORALIDADES)}.")
    tipo = str(datos.get("tipo") or "").strip().lower()
    if tipo not in TIPOS:
        raise EspecificacionInvalida(f"tipo: uno de {', '.join(TIPOS)}.")
    lado = str(datos.get("lado") or "ambos").strip().lower()
    if lado not in LADOS:
        raise EspecificacionInvalida(f"lado: uno de {', '.join(LADOS)}.")
    tipo_media = str(datos.get("tipo_media") or "ema").strip().lower()
    if tipo_media not in TIPOS_MEDIA:
        raise EspecificacionInvalida("tipo_media: sma o ema.")

    def valor(clave: str, defecto: Any) -> Any:
        dato = datos.get(clave)
        return defecto if dato is None else dato

    especificacion = Especificacion(
        nombre=nombre,
        simbolo=simbolo,
        temporalidad=temporalidad,
        tipo=tipo,
        lado=lado,
        lote=_real(valor("lote", 0.01), "lote", 0.001, 100.0),
        stop_puntos=_entero(valor("stop_puntos", 300), "stop_puntos", 1, 1_000_000),
        tp_puntos=_entero(valor("tp_puntos", 600), "tp_puntos", 1, 1_000_000),
        media_rapida=_entero(valor("media_rapida", 9), "media_rapida", 1, 1000),
        media_lenta=_entero(valor("media_lenta", 21), "media_lenta", 2, 1000),
        tipo_media=tipo_media,
        rsi_periodo=_entero(valor("rsi_periodo", 14), "rsi_periodo", 2, 500),
        rsi_sobreventa=_real(valor("rsi_sobreventa", 30), "rsi_sobreventa", 1, 99),
        rsi_sobrecompra=_real(valor("rsi_sobrecompra", 70), "rsi_sobrecompra", 1, 99),
        ruptura_velas=_entero(valor("ruptura_velas", 20), "ruptura_velas", 2, 1000),
        bollinger_periodo=_entero(valor("bollinger_periodo", 20), "bollinger_periodo", 2, 500),
        bollinger_desviaciones=_real(valor("bollinger_desviaciones", 2.0), "bollinger_desviaciones", 0.1, 10.0),
        magic=_entero(valor("magic", magico_para(nombre)), "magic", 1, 2_147_483_647),
        hora_desde=_entero(valor("hora_desde", -1), "hora_desde", -1, 23),
        hora_hasta=_entero(valor("hora_hasta", -1), "hora_hasta", -1, 24),
    )
    if (especificacion.hora_desde < 0) != (especificacion.hora_hasta < 0):
        raise EspecificacionInvalida("hora_desde y hora_hasta van juntas (o las dos en -1: todo el dia).")
    if especificacion.con_horario and especificacion.hora_desde == especificacion.hora_hasta % 24:
        raise EspecificacionInvalida("hora_desde y hora_hasta no pueden ser iguales.")
    if especificacion.magic == MAGICO_MANUAL:
        raise EspecificacionInvalida(
            f"El número mágico {MAGICO_MANUAL} es de las órdenes que manda el asistente; elegí otro."
        )
    if tipo == "cruce_medias" and especificacion.media_rapida >= especificacion.media_lenta:
        raise EspecificacionInvalida("media_rapida tiene que ser menor que media_lenta.")
    if tipo == "rsi" and especificacion.rsi_sobreventa >= especificacion.rsi_sobrecompra:
        raise EspecificacionInvalida("rsi_sobreventa tiene que ser menor que rsi_sobrecompra.")
    return especificacion


# Lo que dice el nombre o el pedido de la persona -> el tipo que corresponde.
# None: el generador no sabe hacerlo. Pedido de Sergio (20/12/2026): un bot
# pedido "de Bollinger" salio con RSI y con ese nombre, sin aviso.
_PALABRAS: tuple[tuple[str, str | None], ...] = (
    ("bollinger", "bollinger_rebote"),
    ("banda", "bollinger_rebote"),
    ("rsi", "rsi"),
    ("sobrecompra", "rsi"),
    ("sobreventa", "rsi"),
    ("cruce", "cruce_medias"),
    ("media", "cruce_medias"),
    ("ema", "cruce_medias"),
    ("sma", "cruce_medias"),
    ("ruptura", "ruptura"),
    ("breakout", "ruptura"),
    ("macd", None),
    ("estocast", None),
    ("stoch", None),
    ("vwap", None),
    ("ichimoku", None),
    ("fibo", None),
    ("volumen", None),
    ("volume", None),
    ("envolvente", None),
    ("engulf", None),
    ("pinbar", None),
    ("pin_bar", None),
    ("pin", None),
    ("soporte", None),
    ("resistencia", None),
    ("orderblock", None),
    ("order_block", None),
    ("fvg", None),
    ("smc", None),
    ("liquidez", None),
    ("divergencia", None),
    ("supertrend", None),
    ("parabolic", None),
    ("sar", None),
    ("adx", None),
    ("cci", None),
    ("keltner", None),
    ("donchian", None),
    ("pivot", None),
    ("noticia", None),
    ("scalp", None),
    ("grid", None),
    ("martingala", None),
)


def _sin_tildes(texto: str) -> str:
    import unicodedata

    t = unicodedata.normalize("NFKD", texto)
    return "".join(c for c in t if not unicodedata.combining(c))


def _trozos(texto: str) -> list[str]:
    """Palabras en minuscula. Separa CamelCase: "BollingerRebote" -> bollinger, rebote."""
    separado = re.sub(r"(?<=[a-z0-9])(?=[A-Z])", " ", _sin_tildes(texto))
    return re.findall(r"[a-z0-9]+", separado.lower())


def tipos_mencionados(texto: str) -> tuple[set[str], set[str]]:
    """(tipos que el texto pide, cosas que pide y el generador no sabe hacer).

    Claves de 3 letras o menos: palabra exacta (rsi, ema, sar). Mas largas:
    comienzo de palabra (bandas, estocastico, fibonacci). Con guion bajo:
    las palabras seguidas (order_block).
    """
    trozos = _trozos(texto)
    juntos = "_" + "_".join(trozos) + "_"
    sabe: set[str] = set()
    no_sabe: set[str] = set()
    for clave, tipo in _PALABRAS:
        if "_" in clave:
            hallado = f"_{clave}" in juntos
        elif len(clave) <= 3:
            hallado = clave in trozos
        else:
            hallado = any(t.startswith(clave) for t in trozos)
        if hallado:
            if tipo:
                sabe.add(tipo)
            else:
                no_sabe.add(clave)
    return sabe, no_sabe


def coherencia(e: "Especificacion", pedido: str = "") -> str | None:
    """None si el EA hace lo que dice el nombre y lo que pidio la persona.

    Si no, el motivo, para decirlo y NO generar: nunca se reemplaza la regla
    pedida por otra ni se deja el nombre pedido sobre una regla distinta.
    """
    for fuente, texto in (("el pedido", pedido), ("el nombre", e.nombre)):
        if not texto:
            continue
        sabe, no_sabe = tipos_mencionados(texto)
        if no_sabe:
            return (
                f"{fuente} pide {', '.join(sorted(no_sabe))} y el generador no sabe hacerlo. Sabe: "
                f"{', '.join(TIPOS)}. Decíselo tal cual a la persona; no lo reemplaces por otra regla."
            )
        if sabe and e.tipo not in sabe:
            return (
                f"{fuente} habla de {', '.join(sorted(sabe))} y el EA seria {e.tipo}: no coincide. "
                "Generá el tipo pedido o, si no existe, decí que no sabés hacerlo."
            )
    return None
