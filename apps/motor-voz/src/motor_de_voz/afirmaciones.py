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

    def mensaje_de_la_persona(self) -> None:
        self.herramientas_turno = 0
        self.corregido_en_turno = False

    def herramientas(self, cantidad: int) -> None:
        self.herramientas_turno += max(0, cantidad)

    def revisar(self, texto: str) -> str | None:
        """La corrección que hay que pedir, o None. Una sola por turno, para no entrar en bucle."""
        if self.herramientas_turno > 0 or self.corregido_en_turno:
            return None
        frase = afirma_sin_respaldo(texto)
        if not frase:
            return None
        self.corregido_en_turno = True
        return CORRECCION.format(frase=frase)
