"""Adaptador entre el normalizador de texto y el pipeline de LiveKit.

LiveKit entrega el texto del LLM en pedazos, a medida que el modelo lo va
escribiendo. Un reemplazo aplicado pedazo por pedazo se rompe cuando el
patron queda partido al medio: si "24" llega en un chunk y "/7" en el
siguiente, ninguno de los dos matchea y el error pasa igual.

Por eso se acumula hasta un limite de frase antes de normalizar y emitir.
"""

from __future__ import annotations

from collections.abc import AsyncIterable

from motor_de_voz.normalizar import normalizar as _normalizar
from motor_de_voz.voseo import rioplatense


def normalizar(frase: str) -> str:
    """Voseo y simbolos de trading (voseo.py), y despues numeros y signos."""
    return _normalizar(rioplatense(frase))

# Se corta en puntuacion fuerte: ahi ya no hay patron que pueda quedar partido.
LIMITES = ".!?…\n"


async def normalizar_para_voz(texto: AsyncIterable[str]) -> AsyncIterable[str]:
    """Normaliza el texto por frases completas antes de mandarlo al TTS."""
    buffer = ""

    async for pedazo in texto:
        buffer += pedazo
        while True:
            corte = _primer_limite(buffer)
            if corte is None:
                break
            frase, buffer = buffer[: corte + 1], buffer[corte + 1 :]
            limpia = normalizar(frase)
            if limpia:
                yield limpia + " "

    if buffer.strip():
        limpia = normalizar(buffer)
        if limpia:
            yield limpia


def _primer_limite(texto: str) -> int | None:
    """Donde termina la primera frase completa, o None si todavia no se sabe.

    Un punto corta solo si lo sigue un espacio. Pegado a algo ("48348.01",
    "us30.cash") no es fin de frase, y cortar ahi partia el numero en dos:
    cada mitad se normalizaba aparte y la voz decia cualquier cosa. Si el
    punto es lo ultimo que llego, se espera el pedazo siguiente para saber;
    al final del texto `normalizar_para_voz` vacia el buffer igual.
    """
    for i, c in enumerate(texto):
        if c not in LIMITES:
            continue
        if c != ".":
            return i
        if i + 1 < len(texto) and texto[i + 1].isspace():
            return i
    return None
