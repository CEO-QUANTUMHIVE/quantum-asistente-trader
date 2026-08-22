"""La foto del grafico vale para el turno que la pidio y nada mas.

`Agente.on_user_turn_completed` le pega un cuadro de la ventana compartida al
mensaje del usuario cuando pide mirar el grafico. Ese mensaje **queda en el
historial**: livekit-agents lo inserta en el chat context
(`voice/agent_activity.py`, `self._agent._chat_ctx.insert(new_message)`) y
nada del framework saca las imagenes despues -- no hay una sola mencion de
`ImageContent` en toda la capa `voice/`.

Sin este modulo, entonces, cada mirada al grafico se re-manda entera en todos
los pedidos que siguen. A 1280x720 son 1196 visual tokens por foto (Claude
cobra por parches de 28x28: ceil(1280/28) * ceil(720/28) = 46 * 26), o sea
mas o menos lo que pesa INSTRUCCIONES_TRADER, repetido en cada turno hasta
que se corta la sesion. Y lo caro no es la plata: a la quinta mirada el
modelo tiene cinco fotos del mismo chart en momentos distintos y ninguna
manera de saber cual es la de ahora.

La foto se mira una vez y se tira. Lo que el modelo entendio queda en su
propia respuesta, que sigue en el historial como texto; si mas tarde hace
falta mirar de nuevo, se saca una foto nueva. Por eso el prompt le pide que
deje escrito lo que vio: eso es lo que sobrevive.

Este modulo no importa livekit a proposito -- filtra por el discriminador
`type == "image_content"` que trae `llm.ImageContent`, asi el test lo
ejercita con mensajes falsos.
"""

from __future__ import annotations

import unicodedata
from typing import Any

TIPO_IMAGEN = "image_content"

# Que cuenta como "mirá esto". Hace falta una palabra de cada lista: sola,
# "mira" no distingue "mira el grafico" de "mira que raro". La lista crecio
# despues de ver una sesion real: "que vez" (con z), "marcame las veces que
# se salio de las bandas" y "mira ahi te marque una entrada" no disparaban
# ninguna, y el modelo, en vez de decir que no veia nada, describia niveles
# sacados del texto anterior como si los estuviera mirando.
ACCIONES = (
    "mira", "mire", "miro", "fijate", "fijese",
    "analiza", "revisa", "observa", "detecta", "identifica",
    "marca", "marcame", "senala", "senalame", "mostra", "mostrame",
    "ves el", "vez el", "ver el", "que hay",
)

# Estas ya son un pedido de vision por si solas y no necesitan objeto: "que
# ves" a secas no tiene con que emparejarse, y sin embargo es la forma mas
# directa de pedir que mire. Va con y sin la "z" del tipeo rapido.
PEDIDOS_DIRECTOS = (
    "que ves", "que vez", "que estas viendo", "que se ve",
    "ves algo", "ves esto", "lo ves", "la vez", "lo vez",
)
OBJETOS = (
    "grafico", "chart", "pantalla", "tradingview", "trading view",
    "bandas", "banda", "velas", "vela", "rsi", "indicador", "indicadores",
    "zona", "aca", "aqui", "ahi", "esto",
)


def pide_ver_grafico(texto: str) -> bool:
    """Detecta un pedido explicito de vision sin dejarla encendida siempre."""
    normalizado = "".join(
        caracter
        for caracter in unicodedata.normalize("NFD", texto.lower())
        if unicodedata.category(caracter) != "Mn"
    )
    if any(pedido in normalizado for pedido in PEDIDOS_DIRECTOS):
        return True
    return any(accion in normalizado for accion in ACCIONES) and any(
        objeto in normalizado for objeto in OBJETOS
    )


class FotoDelTurno:
    """Se acuerda a que mensaje se le pego una foto, para poder sacarla."""

    def __init__(self) -> None:
        self._mensaje: Any = None

    @property
    def hay_foto(self) -> bool:
        return self._mensaje is not None

    def pegada_en(self, mensaje: Any) -> None:
        """Anota el mensaje que acaba de recibir la foto.

        Antes borra la anterior: nunca puede haber dos fotos vivas. Es el
        segundo cinturon, para el caso raro en que un turno adjunte una
        imagen y despues no llegue a generar respuesta (turno cancelado,
        sesion cerrandose): ahi el `olvidar()` del final nunca corre.
        """
        self.olvidar()
        self._mensaje = mensaje

    def olvidar(self) -> None:
        """Saca la foto del historial. Se puede llamar de mas sin problema."""
        mensaje, self._mensaje = self._mensaje, None
        if mensaje is None:
            return
        # Se edita la lista en el lugar (`[:]`) y no se reasigna `content`:
        # `ChatMessage` es un modelo de pydantic y la misma lista puede estar
        # referenciada desde el historial de la sesion. Asi la foto desaparece
        # de todas las vistas a la vez, sin pasar por validacion de campo.
        mensaje.content[:] = [
            parte for parte in mensaje.content if getattr(parte, "type", None) != TIPO_IMAGEN
        ]
