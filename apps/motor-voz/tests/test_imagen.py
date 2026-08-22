"""La foto se mira una vez y se tira.

Mensajes falsos: lo unico que hace falta es que tengan un `content` y que las
partes de imagen se distingan por `type == "image_content"`, igual que
`llm.ImageContent`.
"""

from __future__ import annotations

from motor_de_voz.imagen import FotoDelTurno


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
