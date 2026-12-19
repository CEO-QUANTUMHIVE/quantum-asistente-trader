"""La nota del turno: que dice segun el turno, y que nunca queda guardada."""

from __future__ import annotations

from datetime import date

from livekit import rtc
from livekit.agents import llm

from motor_de_voz import notas_del_turno as notas


def test_siempre_pide_datos_de_herramienta() -> None:
    texto = notas.armar(hablada=False, pantalla_posible=False, hay_imagen=False)
    assert notas.DATOS in texto
    assert notas.VOZ not in texto
    assert notas.SIN_PANTALLA not in texto


def test_dice_que_dia_es() -> None:
    assert date.today().isoformat() in notas.armar(hablada=False, pantalla_posible=False, hay_imagen=False)


def test_hablada_pide_respuesta_corta() -> None:
    assert notas.VOZ in notas.armar(hablada=True, pantalla_posible=False, hay_imagen=False)


def test_sin_imagen_avisa_que_no_ve_la_pantalla() -> None:
    # Lo que fallo en vivo: "ahora ves?" sin pantalla compartida y el modelo
    # contesto "ahora si, me llega la pantalla".
    assert notas.SIN_PANTALLA in notas.armar(hablada=True, pantalla_posible=True, hay_imagen=False)


def test_con_imagen_no_dice_que_no_ve() -> None:
    assert notas.SIN_PANTALLA not in notas.armar(hablada=True, pantalla_posible=True, hay_imagen=True)


def _mensaje_con_imagen() -> llm.ChatMessage:
    cuadro = rtc.VideoFrame(2, 2, rtc.VideoBufferType.RGBA, bytes(16))
    return llm.ChatMessage(role="user", content=["que ves?", llm.ImageContent(image=cuadro)])


def test_pega_la_nota_en_el_ultimo_mensaje_del_usuario() -> None:
    ctx = llm.ChatContext()
    ctx.add_message(role="user", content="hola")
    ctx.add_message(role="assistant", content="hola, que miramos?")
    ctx.add_message(role="user", content="cuanto tengo en la cuenta?")

    con_nota = notas.pegar_en(ctx, hablada=True, pantalla_posible=True)

    ultimo = con_nota.items[-1]
    assert ultimo.content[0] == "cuanto tengo en la cuenta?"
    assert notas.VOZ in ultimo.content[-1]
    assert notas.SIN_PANTALLA in ultimo.content[-1]
    # El primer mensaje del usuario no recibe nada: la nota es del turno.
    assert con_nota.items[0].content == ["hola"]


def test_no_toca_el_historial_original() -> None:
    # Si la nota quedara en el mensaje original, iria al historial de la
    # sesion y a la memoria de Neon, y se acumularia turno tras turno.
    ctx = llm.ChatContext()
    ctx.add_message(role="user", content="cuanto tengo en la cuenta?")

    notas.pegar_en(ctx, hablada=True, pantalla_posible=True)

    assert ctx.items[-1].content == ["cuanto tengo en la cuenta?"]


def test_con_la_foto_del_turno_no_avisa_que_falta() -> None:
    ctx = llm.ChatContext(items=[_mensaje_con_imagen()])

    con_nota = notas.pegar_en(ctx, hablada=True, pantalla_posible=True)

    assert notas.SIN_PANTALLA not in con_nota.items[-1].content[-1]
    # La foto sigue en el mensaje que va al modelo.
    assert any(getattr(p, "type", None) == "image_content" for p in con_nota.items[-1].content)


def test_despues_de_una_herramienta_la_nota_sigue_en_el_mensaje_del_usuario() -> None:
    ctx = llm.ChatContext()
    ctx.add_message(role="user", content="cuanto tengo?")
    ctx.items.append(llm.FunctionCall(call_id="1", name="trader_estado_mt5", arguments="{}"))
    ctx.items.append(llm.FunctionCallOutput(call_id="1", name="trader_estado_mt5", output="{}", is_error=False))

    con_nota = notas.pegar_en(ctx, hablada=False, pantalla_posible=False)

    assert notas.DATOS in con_nota.items[0].content[-1]
    assert con_nota.items[-1].type == "function_call_output"


def test_sin_mensaje_del_usuario_no_hace_nada() -> None:
    ctx = llm.ChatContext()
    ctx.add_message(role="system", content="instrucciones")

    con_nota = notas.pegar_en(ctx, hablada=True, pantalla_posible=True)

    assert [i.content for i in con_nota.items] == [["instrucciones"]]


def test_el_aviso_de_la_app_llega_como_turno_del_usuario() -> None:
    ctx = llm.ChatContext()
    ctx.add_message(role="system", content="prompt largo")
    ctx.add_message(role="user", content="prefiero respuestas cortas")
    ctx.add_message(role="assistant", content="dale")
    ctx.add_message(role="system", content=notas.como_aviso("se cerro una operacion, pregunta el setup"))

    convertido = notas.avisos_como_mensaje(ctx)

    assert [i.role for i in convertido.items] == ["system", "user", "assistant", "user"]
    assert convertido.items[-1].content[0].startswith(notas.MARCA_AVISO)
    # El original no se toca: es el historial de la sesion.
    assert ctx.items[-1].role == "system"
    # Y la nota del turno va pegada al aviso, no al mensaje anterior.
    con_nota = notas.pegar_en(convertido, hablada=False, pantalla_posible=False)
    assert len(con_nota.items[-1].content) == 2
    assert con_nota.items[1].content == ["prefiero respuestas cortas"]


def test_las_instrucciones_sin_marca_siguen_siendo_de_sistema() -> None:
    ctx = llm.ChatContext()
    ctx.add_message(role="system", content="prompt largo")
    ctx.add_message(role="user", content="hola")
    ctx.add_message(role="system", content="instrucciones de la voz")

    assert notas.avisos_como_mensaje(ctx) is ctx
