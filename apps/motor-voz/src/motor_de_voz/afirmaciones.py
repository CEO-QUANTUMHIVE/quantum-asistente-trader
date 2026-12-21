"""Filtro contra lo inventado: decir que se hizo algo sin haberlo hecho.

Prueba de la 0.7.2 en la PC (20/12/2026): el asistente dijo "generé y compilé el
bot PruebaHorario2" sin llamar a ninguna herramienta, y a "probá con US30"
contestó "pasa lo mismo" sin volver a probar. La regla en el prompt no alcanza.

Este módulo mira cada respuesta del asistente: si afirma en primera persona que
hizo algo (generé, compilé, instalé, abrí la orden, probé, guardé...) o da por
sabido un resultado ("pasa lo mismo", "da el mismo error") y en ese turno no
corrió ninguna herramienta, el agente se corrige enseguida: dice que no lo hizo
y lo hace con la herramienta. Se anota en la charla guardada.

QH_FILTRO_AFIRMACIONES=0 lo apaga. No importa livekit, para probarlo solo.
"""

from __future__ import annotations

import os
import re
import unicodedata

_ACCIONES = re.compile(
    r"\b(genere|compile|instale|cree|arme|probe|corri|ejecute|lance|cargue|guarde|active|desactive|registre|"
    r"mande|envie|abri|cerre|modifique|movi|puse|pare|detuve|exporte|calcule|revise|consulte|busque|dibuje|"
    r"agregue|elimine|borre|configure|subi|baje|descargue|compre|vendi)\b",
    re.IGNORECASE,
)
_RESULTADOS = re.compile(
    r"\b(pasa lo mismo|da el mismo error|sigue (fallando|igual|sin)|tampoco (anda|funciona|sale)|"
    r"mismo resultado|ya (esta|quedo) (hecho|listo|compilado|instalado|generado|guardado|activo|abierta|cerrada))\b",
    re.IGNORECASE,
)
# "Si querés, lo genero" o "¿lo compilo?" no afirman nada hecho.
_NO_AFIRMA = re.compile(r"\b(si queres|queres que|lo puedo|puedo|voy a|podria|te parece)\b", re.IGNORECASE)


def _plano(texto: str) -> str:
    return unicodedata.normalize("NFKD", texto or "").encode("ascii", "ignore").decode("ascii").lower()


def afirma_sin_respaldo(texto: str) -> str | None:
    """La frase que afirma algo hecho o sabido, si la hay."""
    for frase in re.split(r"(?<=[.!?¿¡])\s+|\n+", texto or ""):
        plano = _plano(frase)
        if _NO_AFIRMA.search(plano) or plano.strip().endswith("?"):
            continue
        if _ACCIONES.search(plano) or _RESULTADOS.search(plano):
            return frase.strip()[:200]
    return None


def activo(env: dict[str, str] | None = None) -> bool:
    return (env if env is not None else os.environ).get("QH_FILTRO_AFIRMACIONES", "1") != "0"


# Decir que ve algo (prueba de la 0.7.2, 21/12/2026: "dice que lo ve, pero lo ve
# mal", "dice que no ve el Fibonacci, despues que si"). Ver o leer el grafico
# necesita una captura fresca en ese turno, o una herramienta que lo lea.
_VE = re.compile(
    r"\b(veo|lo veo|la veo|los veo|las veo|estoy viendo|se ve|se ven|vi que|ya vi|alcanzo a ver|"
    r"me llega la pantalla|dibujaste|marcaste|trazaste|tu fibonacci|tu fibo|el fibonacci que)\b",
    re.IGNORECASE,
)
_NO_VE = re.compile(r"\bno (lo |la |los |las |te |me )?(veo|estoy viendo|vi|alcanzo|llega|llego|se ve)\b")

# Herramientas que leen el grafico de verdad: con una de estas en el turno, lo
# que dice que "ve" esta respaldado por datos.
LECTURAS_GRAFICO = frozenset({
    "trader_leer_dibujos", "trader_estructura_precio", "trader_fibonacci", "trader_obtener_ohlcv",
    "trader_estado_grafico", "trader_capturar_estado", "trader_valores_indicadores",
    "trader_analizar_tecnico", "trader_analizar_grafico", "trader_mt5", "trader_multi_temporalidad",
    "trader_obtener_quote",
})


def dice_que_ve(texto: str) -> str | None:
    """La frase que afirma ver la pantalla o un dibujo, si la hay."""
    for frase in re.split(r"(?<=[.!?¿¡])\s+|\n+", texto or ""):
        plano = _plano(frase)
        if _NO_VE.search(plano) or plano.strip().endswith("?"):
            continue
        if _VE.search(plano):
            return frase.strip()[:200]
    return None


CORRECCION_VISTA = (
    "En tu respuesta anterior dijiste \"{frase}\", pero en ese turno no te llegó ninguna imagen de la "
    "pantalla ni leíste el gráfico con una herramienta: no lo viste. Decile a la persona en una frase corta "
    "que no lo estabas viendo, y leelo ahora: los dibujos con trader_leer_dibujos y fractales, tendencia o "
    "Fibonacci con trader_estructura_precio. No vuelvas a decir que ves algo sin imagen ni datos."
)

CORRECCION = (
    "En tu respuesta anterior dijiste \"{frase}\", pero en ese turno no llamaste a ninguna herramienta, así que "
    "no está hecho ni comprobado. Decile a la persona en una frase corta que eso no lo hiciste todavía, y "
    "hacelo ahora llamando a la herramienta que corresponde. Si no tenés la herramienta, usá "
    "trader_buscar_herramientas. No vuelvas a decir que algo está hecho sin la respuesta de una herramienta."
)


class Vigia:
    """Cuenta las herramientas de cada turno y decide si hay que corregir."""

    def __init__(self) -> None:
        self.herramientas_turno = 0
        self.corregido_en_turno = False
        self.lecturas_turno = 0
        # Lo pone el agente en cada turno (ver `Agente.mirar_si_lo_piden`):
        # si le llego una captura fresca o una nota con los dibujos leidos.
        self.con_imagen = False
        self.con_dibujos = False

    def mensaje_de_la_persona(self) -> None:
        self.herramientas_turno = 0
        self.lecturas_turno = 0
        self.corregido_en_turno = False

    def respaldo_visual(self, imagen: bool, dibujos: bool) -> None:
        self.con_imagen = imagen
        self.con_dibujos = dibujos

    def herramientas(self, cantidad: int, nombres: list[str] | None = None) -> None:
        self.herramientas_turno += max(0, cantidad)
        self.lecturas_turno += sum(1 for n in nombres or [] if n in LECTURAS_GRAFICO)

    def revisar(self, texto: str) -> str | None:
        """La corrección que hay que pedir, o None. Una sola por turno, para no entrar en bucle."""
        if self.corregido_en_turno:
            return None
        if not (self.con_imagen or self.con_dibujos or self.lecturas_turno > 0):
            vista = dice_que_ve(texto)
            if vista:
                self.corregido_en_turno = True
                return CORRECCION_VISTA.format(frase=vista)
        if self.herramientas_turno > 0:
            return None
        frase = afirma_sin_respaldo(texto)
        if not frase:
            return None
        self.corregido_en_turno = True
        return CORRECCION.format(frase=frase)
