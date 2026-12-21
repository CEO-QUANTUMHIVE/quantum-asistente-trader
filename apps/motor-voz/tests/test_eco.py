"""La voz que se traba y se corta sola (Sergio, 21/12/2026)."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace

import pytest

from motor_de_voz import agente, eco

DICHO = "El último fractal alcista está en cuarenta y cuatro mil trescientos ochenta, arriba del máximo anterior."


def test_su_propia_voz_es_eco():
    assert eco.es_eco("el último fractal alcista está en cuarenta y cuatro mil", DICHO, 1.5)


def test_lo_que_dice_la_persona_no_es_eco():
    assert not eco.es_eco("pará, marcame el cincuenta por ciento del último swing", DICHO, 1.5)


def test_pasado_un_rato_no_es_eco():
    assert not eco.es_eco("el último fractal alcista está en cuarenta y cuatro mil", DICHO, 20)


def test_dos_palabras_sueltas_no_alcanzan():
    assert not eco.es_eco("fractal alcista", DICHO, 1.0)


def test_el_agente_no_se_contesta_a_si_mismo():
    a = agente.Agente("prompt", "")
    a.dijo(DICHO)
    mensaje = SimpleNamespace(text_content="el último fractal alcista está en cuarenta y cuatro mil", content=[])
    with pytest.raises(agente.StopResponse):
        asyncio.run(a.on_user_turn_completed(None, mensaje))


def test_la_persona_si_recibe_respuesta():
    a = agente.Agente("prompt", "")
    a.dijo(DICHO)
    mensaje = SimpleNamespace(text_content="marcame el cincuenta por ciento", content=["marcame el cincuenta por ciento"])
    asyncio.run(a.on_user_turn_completed(None, mensaje))  # no levanta StopResponse
