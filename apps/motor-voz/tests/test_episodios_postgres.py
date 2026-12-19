"""El SQL de los temas contra un Postgres de verdad (con pgvector).

Corre solo con `PRUEBA_POSTGRES_URL` apuntando a una base DESCARTABLE. Se
niega a correr contra Neon: este test crea tablas y escribe filas.
"""

import asyncio
import os

import pytest

URL = os.environ.get("PRUEBA_POSTGRES_URL", "")

pytestmark = pytest.mark.skipif(not URL, reason="sin PRUEBA_POSTGRES_URL")


def test_no_corre_contra_neon():
    assert "neon" not in URL.lower(), "este test escribe: nunca contra la memoria real"


def test_agrega_actualiza_y_carga_temas():
    assert "neon" not in URL.lower()
    from motor_de_voz.episodios_neon import TemasEnNeon
    from motor_de_voz.memoria import Memoria

    contexto = Memoria(URL).cargar_contexto("prueba-episodios", sala="sala-prueba", limite_mensajes=0)
    almacen = TemasEnNeon(URL, contexto.agente_id)
    vector = [0.0] * 384
    vector[0] = 1.0

    async def correr():
        id_ = await almacen.agregar("Armaron un EA de cruce de medias para EURUSD", vector, cita="armemos un EA de medias")
        otro = list(vector)
        otro[1] = 0.5
        await almacen.actualizar(id_, "Compilaron el EA de cruce de medias y lo probaron", otro, cita="ya lo compile")
        return id_, await almacen.cargar()

    id_, temas = asyncio.run(correr())
    tema = next(t for t in temas if t.id == id_)
    assert tema.texto == "Compilaron el EA de cruce de medias y lo probaron"
    assert tema.veces == 2
    assert tema.cita == "ya lo compile"
    assert tema.vector[1] == pytest.approx(0.5)
    assert tema.fecha.tzinfo is not None


def test_un_agente_no_ve_ni_toca_los_temas_de_otro():
    from motor_de_voz.episodios_neon import TemasEnNeon
    from motor_de_voz.memoria import Memoria

    mem = Memoria(URL)
    a = TemasEnNeon(URL, mem.cargar_contexto("prueba-a", sala="s", limite_mensajes=0).agente_id)
    b = TemasEnNeon(URL, mem.cargar_contexto("prueba-b", sala="s", limite_mensajes=0).agente_id)
    vector = [0.1] * 384

    async def correr():
        id_a = await a.agregar("Tema privado del usuario A sobre su estrategia", vector)
        await b.actualizar(id_a, "B intenta pisar el tema de A", vector)
        return id_a, await a.cargar(), await b.cargar()

    id_a, de_a, de_b = asyncio.run(correr())
    assert all(t.id != id_a for t in de_b)
    assert next(t for t in de_a if t.id == id_a).texto == "Tema privado del usuario A sobre su estrategia"
