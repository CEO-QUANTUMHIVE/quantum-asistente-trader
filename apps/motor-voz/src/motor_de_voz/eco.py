"""El asistente que se escucha a si mismo y se corta solo.

Pedido de Sergio (21/12/2026): "habla y se traba solo, corta la frase a la
mitad, no anda fluido". En el codigo hay dos caminos que dan eso:

1. Pausa por "falsa interrupcion" (livekit-agents 1.8): cualquier ruido que el
   detector de voz toma como habla PAUSA el audio del asistente, y si en 2 s no
   llega una transcripcion, lo retoma. Eso suena a que se traba a mitad de
   frase. La pausa en `on_start_of_speech` no mira `min_words`: con Whisper
   (que transcribe al final, no mientras se habla) alcanza un ruido. Ahora
   viene apagada (AGENTE_REANUDAR_FALSA_INTERRUPCION=1 la vuelve a prender).
2. Eco: si la voz del asistente sale por los parlantes y entra al microfono,
   Whisper la transcribe entera y eso cuenta como que la persona hablo:
   corta la frase y el asistente se contesta a si mismo. Aca se detecta: si lo
   "dicho por la persona" son casi las mismas palabras que el asistente acaba
   de decir, no se contesta y queda en el log como eco.

No importa livekit: se prueba solo.
"""

from __future__ import annotations

import re
import unicodedata

VENTANA_S = 8.0  # despues de esto ya no puede ser eco de lo ultimo que dijo
MIN_PALABRAS = 4
MIN_PARECIDO = 0.8


def _palabras(texto: str) -> list[str]:
    plano = unicodedata.normalize("NFKD", texto or "").encode("ascii", "ignore").decode("ascii").lower()
    return re.findall(r"[a-z0-9]+", plano)


def parecido(oido: str, dicho: str) -> float:
    """Que parte de las palabras oidas estan en lo que dijo el asistente."""
    oidas = _palabras(oido)
    if not oidas:
        return 0.0
    dichas = set(_palabras(dicho))
    return sum(1 for p in oidas if p in dichas) / len(oidas)


def es_eco(oido: str, dicho: str, segundos_desde: float | None) -> bool:
    """Si lo que se transcribio como de la persona es la voz del asistente."""
    if not dicho or segundos_desde is None or segundos_desde > VENTANA_S:
        return False
    if len(_palabras(oido)) < MIN_PALABRAS:
        return False
    return parecido(oido, dicho) >= MIN_PARECIDO
