"""Preparar y confirmar con las herramientas de verdad: solo Electron es de mentira.

Las piezas tenian sus tests y la union no: toda orden valida reventaba despues
de preparada. Lo que contesta Electron copia la forma de `servicio.ts`.
"""

from __future__ import annotations

import asyncio
import json

import pytest

from motor_de_voz import herramientas_escritorio as he
from motor_de_voz.bots.libro_ordenes import LibroOrdenes
from motor_de_voz.comite import Comite


@pytest.fixture
def app(monkeypatch, tmp_path):
    enviadas = []
    estado = {"retcode": 10009}

    async def ejecutar(_p, _d, nombre, args):
        if nombre == "trader_preparar_orden":
            return json.dumps({**args, "id": "orden-1", "cuenta": "DEMO",
                               "limites": {"estrategia": "Prueba", "cumple": True}})
        enviadas.append(args)
        rc = estado["retcode"]
        return json.dumps({"cuenta": "DEMO", "ejecutada": rc == 10009, "retcode": rc,
                           "detalle": {"resultado": {"retcode": rc, "order": 77}}})

    libro = LibroOrdenes(tmp_path / "l.sqlite")
    monkeypatch.setattr(he, "_ejecutar", ejecutar)
    monkeypatch.setattr(he, "_LIBRO_ORDENES", libro)
    monkeypatch.setattr(he, "_COMITE", Comite({}))
    tools = {t.info.name: t for t in he.para(None, "d", trader=True)}

    def llamar(nombre, **kw):
        return json.loads(asyncio.run(tools[nombre](**kw)))

    yield llamar, enviadas, estado
    libro.libro._db.close()


def _preparar(llamar):
    return llamar("trader_preparar_orden", simbolo="US30", lado="compra", cantidad=0.1, stop_loss=49417)


def test_preparar_no_envia_y_confirmar_envia_una_sola_vez(app):
    llamar, enviadas, _ = app
    preparada = _preparar(llamar)
    assert preparada["libro"] == {"estado": "validada", "estrategia": "Prueba"} and enviadas == []
    r = llamar("trader_confirmar_orden", id="orden-1")
    assert r["libro"]["estado"] == "ejecutada" and r["libro"]["ticket"] == "77"
    repetida = llamar("trader_confirmar_orden", id="orden-1")
    assert repetida["libro"]["ok"] is False and len(enviadas) == 1


def test_si_el_broker_la_rechaza_no_figura_ejecutada(app):
    llamar, _, estado = app
    estado["retcode"] = 10027  # Algo Trading apagado
    _preparar(llamar)
    r = llamar("trader_confirmar_orden", id="orden-1")
    assert r["libro"]["ok"] is False and "10027" in r["libro"]["mensaje"]
