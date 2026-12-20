"""Lo que escribe el modelo en una orden: se traduce o se rechaza, no se adivina."""

from __future__ import annotations

import asyncio
import json

import pytest

from motor_de_voz import argumentos_orden as ao
from motor_de_voz import herramientas_escritorio as he


def test_traduce_lo_que_manda_el_modelo():
    assert ao.tipo("Market") == "mercado" and ao.lado("BUY") == "compra"
    assert ao.tipo("merc") == "mercado" and ao.lado("ven") == "venta"
    assert ao.numero("stop_loss", "") is None
    assert ao.numero("stop_loss", "39900.5") == 39900.5


@pytest.mark.parametrize("valor", ["", "m", "co", "x"])
def test_un_lado_dudoso_es_error(valor):
    with pytest.raises(ValueError, match="compra o venta"):
        ao.lado(valor)


@pytest.mark.parametrize("valor", ["200 puntos", "39,900.5", "39.900,5", "nan"])
def test_un_stop_que_no_se_entiende_no_pasa_por_sin_stop(valor):
    with pytest.raises(ValueError, match="stop_loss"):
        ao.numero("stop_loss", valor)


def test_un_lado_raro_no_llega_a_la_app(monkeypatch):
    enviados = []

    async def ejecutar(*args):
        enviados.append(args)
        return "{}"

    monkeypatch.setattr(he, "_ejecutar", ejecutar)
    preparar = next(t for t in he.para(None, "d", trader=True) if t.info.name == "trader_preparar_orden")
    r = json.loads(asyncio.run(preparar(simbolo="US30", lado="arriba", cantidad=1)))
    assert r["ok"] is False and "compra o venta" in r["mensaje"] and enviados == []
    asyncio.run(preparar(simbolo="US30", lado="buy", tipo="market", cantidad="0.1", stop_loss=""))
    datos = enviados[0][3]
    assert (datos["lado"], datos["tipo"], datos["cantidad"], datos["stopLoss"]) == ("compra", "mercado", 0.1, None)
