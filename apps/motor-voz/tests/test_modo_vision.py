"""Vision unida al boton Aprender: que modelo y que nota van en cada turno."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace

import pytest

from motor_de_voz import agente, aprendizaje, motores
from motor_de_voz import notas_del_turno as notas
from motor_de_voz.config import cargar

BASE = {
    "LIVEKIT_URL": "wss://ejemplo",
    "LIVEKIT_API_KEY": "k",
    "LIVEKIT_API_SECRET": "s",
    "GROQ_API_KEY": "g",
    "SIN_VOZ": "1",
    "MOTOR": "pipeline",
    "GROQ_LLM_MODEL": "modelo-texto",
}


def _config(**extra):
    return cargar({**BASE, **extra})


# --- Que modelo usa el modo ensenanza -----------------------------------------


def test_sin_configurar_la_vision_y_texto_sin_vision_usa_el_de_vision_de_groq():
    # 21/12/2026: antes iba el mismo LLM de texto, que no ve imagenes.
    assert motores.modelo_de_vision(_config()) == ("groq", "qwen/qwen3.8-27b")


def test_si_el_de_texto_ya_ve_imagenes_usa_el_mismo_llm():
    assert motores.modelo_de_vision(_config(GROQ_LLM_MODEL="qwen/qwen3.8-27b")) is None
    assert motores.llm_de_vision(_config(GROQ_LLM_MODEL="qwen/qwen3.8-27b")) is None


def test_un_modelo_de_vision_del_mismo_proveedor():
    assert motores.modelo_de_vision(_config(VISION_LLM_MODEL="modelo-vision")) == ("groq", "modelo-vision")


def test_otro_proveedor_exige_su_modelo():
    with pytest.raises(motores.MotorNoDisponible, match="VISION_LLM_MODEL"):
        motores.modelo_de_vision(
            _config(VISION_LLM_PROVEEDOR="bedrock", AWS_ACCESS_KEY_ID="a", AWS_SECRET_ACCESS_KEY="b")
        )
    elegido = motores.modelo_de_vision(
        _config(
            VISION_LLM_PROVEEDOR="bedrock",
            VISION_LLM_MODEL="us.anthropic.un-modelo",
            AWS_ACCESS_KEY_ID="a",
            AWS_SECRET_ACCESS_KEY="b",
        )
    )
    assert elegido == ("bedrock", "us.anthropic.un-modelo")


def test_vision_en_bedrock_pide_las_claves_de_aws():
    with pytest.raises(Exception, match="AWS_ACCESS_KEY_ID"):
        _config(VISION_LLM_PROVEEDOR="bedrock", VISION_LLM_MODEL="x")


def test_un_proveedor_desconocido_no_arranca():
    with pytest.raises(motores.MotorNoDisponible, match="desconocido"):
        motores.modelo_de_vision(_config(VISION_LLM_PROVEEDOR="otro", VISION_LLM_MODEL="x"))


def test_el_llm_de_vision_se_crea_con_su_modelo(monkeypatch):
    creados = []
    monkeypatch.setitem(motores._LLM_PIPELINE, "groq", lambda c: creados.append(c.llm_model) or "llm")
    assert motores.llm_de_vision(_config(VISION_LLM_MODEL="modelo-vision")) == "llm"
    assert creados == ["modelo-vision"]


# --- La nota del turno -------------------------------------------------------


def test_sin_aprender_no_ve_y_usa_los_datos():
    texto = notas.armar(hablada=False, pantalla_posible=True, hay_imagen=False, vision=False)
    assert notas.SIN_VISION in texto
    assert notas.SIN_PANTALLA not in texto


def test_con_aprender_y_sin_compartir_pide_compartir():
    texto = notas.armar(hablada=False, pantalla_posible=True, hay_imagen=False, vision=True)
    assert notas.SIN_PANTALLA in texto
    assert notas.SIN_VISION not in texto


def test_los_datos_nunca_salen_de_la_imagen():
    assert "no lo leas de una imagen" in notas.DATOS


# --- El agente: captura y modelo segun el boton -------------------------------


class _Mensaje:
    def __init__(self):
        self.content = ["hola"]


def _agente(aprendiendo: bool, llm_vision=None):
    modo = aprendizaje.ModoAprendizaje()
    modo.recibir('{"modo_aprendizaje": %s}' % ("true" if aprendiendo else "false"))
    cuadros = []

    async def cuadro():
        cuadros.append(1)
        return None  # sin frame: no hace falta armar una imagen de verdad

    a = agente.Agente("prompt", "", imagen_actual=cuadro, modo_aprendizaje=modo, llm_vision=llm_vision)
    return a, cuadros


@pytest.mark.parametrize("aprendiendo,pide_cuadro", [(False, False), (True, True)])
def test_la_captura_se_pide_solo_con_aprender(aprendiendo, pide_cuadro):
    a, cuadros = _agente(aprendiendo)
    asyncio.run(a.mirar_si_lo_piden(_Mensaje()))
    assert bool(cuadros) is pide_cuadro


@pytest.mark.parametrize("aprendiendo,usa_vision", [(False, False), (True, True)])
def test_el_modelo_cambia_con_el_boton(monkeypatch, aprendiendo, usa_vision):
    a, _ = _agente(aprendiendo, llm_vision="modelo-vision")
    usados = []

    async def nada():
        return
        yield

    monkeypatch.setattr(a, "_llm_node_con", lambda modelo, *args: usados.append(modelo) or nada())
    monkeypatch.setattr(agente.Agent.default, "llm_node", lambda *args: usados.append("texto") or nada())
    monkeypatch.setattr(agente.notas_del_turno, "avisos_como_mensaje", lambda ctx: ctx)
    monkeypatch.setattr(agente.notas_del_turno, "pegar_en", lambda ctx, **kw: ctx)
    monkeypatch.setattr(type(a), "session", property(lambda self: SimpleNamespace(output=SimpleNamespace(audio_enabled=False))))
    ctx = SimpleNamespace(messages=lambda: [SimpleNamespace(role="user")])

    async def correr():
        async for _ in a.llm_node(ctx, [], None):
            pass

    asyncio.run(correr())
    assert usados == (["modelo-vision"] if usa_vision else ["texto"])
