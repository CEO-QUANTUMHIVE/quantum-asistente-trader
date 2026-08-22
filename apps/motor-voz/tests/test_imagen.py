"""La foto se mira una vez y se tira.

Mensajes falsos: lo unico que hace falta es que tengan un `content` y que las
partes de imagen se distingan por `type == "image_content"`, igual que
`llm.ImageContent`.
"""

from __future__ import annotations

from motor_de_voz.imagen import FotoDelTurno, pide_ver_grafico


class _Parte:
    def __init__(self, type: str) -> None:  # noqa: A002 - es el nombre del campo real
        self.type = type


class _Texto(str):
    """El texto llega como str pelado, sin atributo `type`."""


class _MensajeFalso:
    def __init__(self, *partes: object) -> None:
        self.content: list[object] = list(partes)


def _con_foto() -> _MensajeFalso:
    return _MensajeFalso(_Texto("mira el grafico"), _Parte("image_content"))


def test_olvidar_saca_la_imagen_y_deja_el_texto() -> None:
    mensaje = _con_foto()
    foto = FotoDelTurno()
    foto.pegada_en(mensaje)

    foto.olvidar()

    assert mensaje.content == ["mira el grafico"]
    assert foto.hay_foto is False


def test_olvidar_de_mas_no_rompe_nada() -> None:
    mensaje = _con_foto()
    foto = FotoDelTurno()
    foto.pegada_en(mensaje)

    foto.olvidar()
    foto.olvidar()

    assert mensaje.content == ["mira el grafico"]


def test_una_foto_nueva_borra_la_anterior() -> None:
    # El segundo cinturon: si un turno adjunta imagen y nunca genera
    # respuesta, el `olvidar()` del final no corre. La foto siguiente
    # tiene que limpiarla igual.
    primero = _con_foto()
    segundo = _con_foto()
    foto = FotoDelTurno()

    foto.pegada_en(primero)
    foto.pegada_en(segundo)

    assert primero.content == ["mira el grafico"], "la vieja se fue"
    assert len(segundo.content) == 2, "la nueva sigue viva hasta que se conteste"


def test_sin_foto_no_toca_ningun_mensaje() -> None:
    foto = FotoDelTurno()
    foto.olvidar()
    assert foto.hay_foto is False


def test_saca_todas_las_imagenes_del_mensaje() -> None:
    # Un turno no deberia pegar dos, pero si pasara no queda ninguna.
    mensaje = _MensajeFalso(
        _Texto("mira"), _Parte("image_content"), _Parte("image_content"), _Parte("audio_content")
    )
    foto = FotoDelTurno()
    foto.pegada_en(mensaje)

    foto.olvidar()

    assert [getattr(p, "type", "texto") for p in mensaje.content] == ["texto", "audio_content"]


# --- cuando el pedido cuenta como "mira esto" -------------------------------
#
# Los cuatro primeros salieron de una sesion real (2026-08-22): ninguno
# disparaba, y el modelo, en vez de avisar que no veia nada, describia
# niveles sacados del texto anterior como si los estuviera mirando.


def test_dispara_con_los_pedidos_que_fallaron_en_vivo() -> None:
    for pedido in (
        "que vez",
        "mira el grafico",
        "mira ahi te marque una entrada con mi stup en la pantalla la vez",
        "marcame las veces que se salio de las bandas el precio y reboto",
        "fijate en las velas de la ultima hora",
        "mira el RSI",
        "analiza el chart",
        "MIRA EL GRAFICO",
        "mirá el gráfico",
    ):
        assert pide_ver_grafico(pedido) is True, pedido


def test_no_dispara_con_charla_normal() -> None:
    for pedido in (
        "hola como andas",
        "cual es el precio del oro",
        "acordate de que opero en la sesion de londres",
        "prepara una orden de compra",
        "mira que raro lo que paso ayer",
        "cambia a 15 minutos",
    ):
        assert pide_ver_grafico(pedido) is False, pedido
