"""Vision real y lectura del grafico con datos (pedido de Sergio, 21/12/2026)."""

from __future__ import annotations

import asyncio

import pytest

from motor_de_voz import afirmaciones, agente, aprendizaje, motores, vision, vista_grafico
from motor_de_voz import notas_del_turno as notas
from motor_de_voz.analisis_tecnico import estructura
from motor_de_voz.config import cargar

BASE = {
    "LIVEKIT_URL": "wss://ejemplo",
    "LIVEKIT_API_KEY": "k",
    "LIVEKIT_API_SECRET": "s",
    "GROQ_API_KEY": "g",
    "SIN_VOZ": "1",
    "MOTOR": "pipeline",
    "GROQ_LLM_MODEL": "openai/gpt-oss-20b",
}


def _config(**extra):
    return cargar({**BASE, **extra})


# --- Que modelo ve ------------------------------------------------------------


def test_gpt_oss_y_qwen36_no_ven_imagenes():
    assert not vision.acepta_imagenes("groq", "openai/gpt-oss-20b", env={})
    assert not vision.acepta_imagenes("groq", "qwen/qwen3.6-27b", env={})
    assert vision.acepta_imagenes("groq", "qwen/qwen3.8-27b", env={})
    assert vision.acepta_imagenes("bedrock", "us.anthropic.claude-x", env={})


def test_un_modelo_nuevo_se_habilita_sin_tocar_codigo():
    assert vision.acepta_imagenes("groq", "otro/modelo", env={"QH_VISION_ACEPTA_IMAGENES": "1"})


def test_con_gpt_oss_de_texto_aprender_usa_qwen38():
    assert motores.modelo_de_vision(_config()) == ("groq", "qwen/qwen3.8-27b")
    assert motores.vision_disponible(_config())


def test_si_fuerzan_un_modelo_que_no_ve_se_sabe():
    assert not motores.vision_disponible(_config(VISION_LLM_MODEL="openai/gpt-oss-20b"))


def test_el_env_manda_sobre_el_defecto():
    assert motores.modelo_de_vision(_config(VISION_LLM_MODEL="meta-models/muse-spark-open")) == (
        "groq",
        "meta-models/muse-spark-open",
    )


# --- El cuadro tiene que ser de ahora -------------------------------------------


def test_un_cuadro_viejo_no_se_manda():
    ahora = [100.0]
    vivo = vision.CuadroVivo(reloj=lambda: ahora[0])
    vivo.nuevo("cuadro")
    assert vivo.fresco(30) == "cuadro"
    ahora[0] = 140.0
    assert vivo.fresco(30) is None
    assert vivo.edad_s() == 40.0


def test_dejar_de_compartir_borra_el_cuadro():
    vivo = vision.CuadroVivo(reloj=lambda: 0.0)
    vivo.nuevo("cuadro")
    vivo.limpiar()
    assert vivo.fresco(30) is None


# --- El agente no le manda fotos a un modelo ciego ------------------------------


class _Mensaje:
    def __init__(self):
        self.content = ["hola"]


def _agente(vision_lista=True, cuadro=None, compartiendo=False, dibujos=None):
    modo = aprendizaje.ModoAprendizaje()
    modo.recibir('{"modo_aprendizaje": true}')
    pedidos = []

    async def imagen_actual():
        pedidos.append(1)
        return cuadro

    async def leer():
        return dibujos.pop(0) if dibujos else None

    a = agente.Agente(
        "prompt",
        "",
        imagen_actual=imagen_actual,
        modo_aprendizaje=modo,
        vision_lista=vision_lista,
        pantalla_compartida=lambda: compartiendo,
        leer_dibujos=leer if dibujos is not None else None,
    )
    return a, pedidos


def test_modelo_sin_vision_no_pide_captura():
    a, pedidos = _agente(vision_lista=False)
    asyncio.run(a.mirar_si_lo_piden(_Mensaje()))
    assert pedidos == []
    texto = notas.armar(hablada=False, pantalla_posible=True, hay_imagen=False, vision=True, modelo_ve=False)
    assert notas.MODELO_SIN_VISION in texto


def test_compartiendo_sin_cuadro_fresco_avisa_que_no_ve():
    a, _ = _agente(cuadro=None, compartiendo=True)
    asyncio.run(a.mirar_si_lo_piden(_Mensaje()))
    assert a._cuadro_viejo is True
    texto = notas.armar(hablada=False, pantalla_posible=True, hay_imagen=False, vision=True, cuadro_viejo=True)
    assert notas.CUADRO_VIEJO in texto


def test_la_nota_dice_de_cuando_es_la_imagen():
    texto = notas.armar(hablada=False, pantalla_posible=True, hay_imagen=True, vision=True, edad_imagen=3.2)
    assert "de hace 3 s" in texto
    assert "trader_estructura_precio" in texto


def test_vi_que_dibujaste_sale_de_los_datos():
    fib = {"id": "a", "tipo": "fib_retracement", "puntos": [
        {"precio": 100.0, "time": "t1"}, {"precio": 200.0, "time": "t2"}], "50%": 150.0}
    a, _ = _agente(dibujos=[[], [fib]], compartiendo=True)
    asyncio.run(a.mirar_si_lo_piden(_Mensaje()))
    assert a._dibujos_turno == []
    asyncio.run(a.mirar_si_lo_piden(_Mensaje()))
    assert len(a._dibujos_turno) == 1
    assert "dibujó un fib_retracement de 100 (t1) a 200 (t2)" in a._dibujos_turno[0]
    assert "50 % en 150" in a._dibujos_turno[0]


def test_el_vigia_sabe_si_hubo_imagen():
    a, _ = _agente(dibujos=[], compartiendo=False)
    a.vigia = afirmaciones.Vigia()
    a.vigia.con_imagen = True
    asyncio.run(a.mirar_si_lo_piden(_Mensaje()))  # cuadro None: no hubo imagen
    assert a.vigia.con_imagen is False


# --- Fractales, swings, tendencia y Fibonacci ------------------------------------


def _velas(altos_bajos):
    return [
        {"time": i, "open": (h + l) / 2, "high": h, "low": l, "close": (h + l) / 2}
        for i, (h, l) in enumerate(altos_bajos)
    ]


# Sube con maximos y minimos mas altos: minimo 90, maximo 110, minimo 100,
# maximo 120 y un retroceso que deja un minimo en 109.
SERIE = _velas([
    (105, 95), (103, 92), (101, 90), (104, 93), (106, 96),
    (108, 99), (110, 103), (107, 101), (105, 100), (106, 102),
    (112, 104), (116, 108), (120, 111), (117, 110), (115, 109),
    (116, 112), (118, 113),
])


def test_ultimo_fractal_alcista_y_bajista():
    r = estructura.resumir(SERIE)
    assert r["fractal_alcista"]["precio"] == 120
    assert r["fractal_bajista"]["precio"] == 109
    assert r["fractal_alcista"]["velas_atras"] == 4


def test_las_ultimas_velas_no_confirman_fractal():
    # La ultima vela es el maximo, pero no tiene dos velas a la derecha.
    serie = SERIE[:-2] + _velas([(130, 120)])
    puntos = estructura.fractales(serie)
    assert all(p.precio != 130 for p in puntos)


def test_swings_alternan_y_tendencia_alcista():
    r = estructura.resumir(SERIE)
    tipos = [s["tipo"] for s in r["swings"]]
    assert all(a != b for a, b in zip(tipos, tipos[1:]))
    assert r["tendencia"]["direccion"] == "alcista"


def test_tendencia_bajista():
    espejo = _velas([(200 - l, 200 - h) for h, l in [(v["high"], v["low"]) for v in SERIE]])
    assert estructura.resumir(espejo)["tendencia"]["direccion"] == "bajista"


def test_fibonacci_50_y_sentido():
    f = estructura.fibonacci(100, 200)
    assert f["50%"] == 150
    assert f["niveles"]["0%"] == 200 and f["niveles"]["100%"] == 100
    assert f["niveles"]["61.8%"] == pytest.approx(138.2)
    assert estructura.fibonacci(200, 100)["niveles"]["61.8%"] == pytest.approx(161.8)


def test_fibonacci_del_ultimo_tramo():
    r = estructura.resumir(SERIE)
    tramo = r["fibonacci_ultimo_tramo"]
    # El ultimo tramo es la bajada de 120 a 109: el 50 % del retroceso, 114,5.
    assert (tramo["inicio"], tramo["fin"]) == (120, 109)
    assert tramo["50%"] == 114.5


def test_pocas_velas_no_inventa():
    with pytest.raises(ValueError):
        estructura.resumir(SERIE[:4])


# --- Dibujos de TradingView -------------------------------------------------------


def test_un_fibonacci_dibujado_trae_sus_niveles():
    respuesta = {"success": True, "dibujos": [
        {"id": "x1", "type": "fib_retracement", "puntos": [
            {"time": 1766300000, "price": 44120.0}, {"time": 1766310000, "price": 44380.0}]},
        {"id": "x2", "type": "horizontal_line", "puntos": [{"time": 1766300000, "price": 44200.0}]},
    ]}
    dibujos = vista_grafico.describir_dibujos(respuesta)
    assert dibujos[0]["50%"] == 44250.0
    assert dibujos[0]["puntos"][0]["time"].endswith("UTC")
    assert "niveles" not in dibujos[1]


def test_sin_tradingview_no_hay_dibujos():
    with pytest.raises(ValueError):
        vista_grafico.describir_dibujos({"success": False, "error": "TradingView no conectado"})


def test_cambios_movio_y_borro():
    a = {"id": "a", "tipo": "trend_line", "puntos": [{"precio": 1.0, "time": "t"}]}
    b = {"id": "a", "tipo": "trend_line", "puntos": [{"precio": 2.0, "time": "t"}]}
    assert "movió" in vista_grafico.cambios({"a": a}, [b])[0]
    assert "borró" in vista_grafico.cambios({"a": a}, [])[0]
    assert vista_grafico.cambios({"a": a}, [a]) == []


# --- Guardia: no dice que ve sin imagen ni datos -----------------------------------


@pytest.mark.parametrize("texto", [
    "Sí, veo el gráfico del US30.",
    "Ahí vi que dibujaste un Fibonacci.",
    "Tu Fibonacci está bien puesto.",
])
def test_dice_que_ve(texto):
    assert afirmaciones.dice_que_ve(texto)


@pytest.mark.parametrize("texto", [
    "No veo la pantalla ahora.",
    "No lo veo, ¿lo compartiste?",
    "¿Querés que mire el gráfico?",
])
def test_no_dice_que_ve(texto):
    assert afirmaciones.dice_que_ve(texto) is None


def test_sin_imagen_ni_lectura_se_corrige():
    v = afirmaciones.Vigia()
    v.mensaje_de_la_persona()
    assert "no te llegó ninguna imagen" in (v.revisar("Sí, lo veo: el 50 % está en 44.300.") or "")


def test_con_imagen_no_se_corrige():
    v = afirmaciones.Vigia()
    v.mensaje_de_la_persona()
    v.respaldo_visual(imagen=True, dibujos=False)
    assert v.revisar("Sí, veo el gráfico.") is None


def test_con_una_lectura_del_grafico_no_se_corrige():
    v = afirmaciones.Vigia()
    v.mensaje_de_la_persona()
    v.herramientas(1, ["trader_leer_dibujos"])
    assert v.revisar("Veo que dibujaste un Fibonacci de 44.120 a 44.380.") is None


def test_otra_herramienta_no_respalda_que_ve():
    v = afirmaciones.Vigia()
    v.mensaje_de_la_persona()
    v.herramientas(1, ["trader_bitacora"])
    assert v.revisar("Veo el Fibonacci que marcaste.") is not None
