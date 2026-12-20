"""Voseo y pronunciacion de simbolos antes del TTS (20/12/2026)."""

from __future__ import annotations

import pytest

from motor_de_voz import config
from motor_de_voz.transformaciones import normalizar
from motor_de_voz.voseo import a_voseo, pronunciar, rioplatense


@pytest.mark.parametrize(
    "entrada,salida",
    [
        ("Tienes que mirar el stop.", "Tenés que mirar el stop."),
        ("¿Puedes confirmarlo? Fíjate en el horario.", "¿Podés confirmarlo? Fijate en el horario."),
        ("Dime si quieres entrar.", "Decime si querés entrar."),
        ("Esto es para ti, tú decides.", "Esto es para vos, vos decides."),
        ("Eres consistente cuando sabes esperar.", "Sos consistente cuando sabés esperar."),
        ("Tengo ganas de operar y él mira el gráfico.", "Tengo ganas de operar y él mira el gráfico."),
        ("Vos tenés razón.", "Vos tenés razón."),
    ],
)
def test_voseo(entrada, salida):
    assert a_voseo(entrada) == salida


@pytest.mark.parametrize(
    "entrada,salida",
    [
        ("Compré US30 en la apertura.", "Compré iu es treinta en la apertura."),
        ("el us30.cash y el US30m", "el iu es treinta y el iu es treinta"),
        ("XAUUSD subió y EURUSD bajó", "oro subió y euro dólar bajó"),
        ("Poné el SL y el TP en MT5.", "Poné el stop loss y el take profit en MetaTrader cinco."),
        ("sl en minúscula no se toca", "sl en minúscula no se toca"),
    ],
)
def test_simbolos(entrada, salida):
    assert pronunciar(entrada) == salida


def test_la_cadena_completa_dice_numeros_y_simbolos():
    t = normalizar("Tienes el US30 en 34.000 puntos.")
    assert t == "Tenés el iu es treinta en treinta y cuatro mil puntos."


def test_el_punto_final_no_se_pierde():
    assert rioplatense("Estás en US30.") == "Estás en iu es treinta."


def test_archivo_de_pronunciacion_extra(tmp_path, monkeypatch):
    import importlib
    import json

    from motor_de_voz import voseo

    ruta = tmp_path / "p.json"
    ruta.write_text(json.dumps({"US30": "el Dow"}), encoding="utf-8")
    monkeypatch.setenv("PRONUNCIACION_ARCHIVO", str(ruta))
    importlib.reload(voseo)
    try:
        assert voseo.pronunciar("US30 arriba") == "el Dow arriba"
    finally:
        monkeypatch.delenv("PRONUNCIACION_ARCHIVO")
        importlib.reload(voseo)


def test_voz_argentina_por_defecto_y_configurable():
    assert config.voz_fish("") == config.VOZ_FISH_ARGENTINO
    assert config.voz_fish("abc123") == "abc123"
    assert config.voz_fish("default") == ""
