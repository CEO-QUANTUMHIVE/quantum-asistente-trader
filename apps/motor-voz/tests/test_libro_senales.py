"""Libro de senales y modo sombra: sin MT5, con un `enviar` falso."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest

from motor_de_voz.bots import modo_sombra
from motor_de_voz.bots.libro_senales import (
    EJECUTADA,
    ENVIADA,
    FALLIDA,
    INCIERTA,
    RECHAZADA,
    SOMBRA,
    VALIDADA,
    VENCIDA,
    LibroSenales,
    TransicionInvalida,
)

AHORA = datetime(2026, 12, 19, 14, 0, tzinfo=UTC)


def _senal(**extra):
    base = {
        "id": "s-1",
        "estrategia": "fadegap",
        "version": "1.0",
        "simbolo": "US30.cash",
        "lado": "compra",
        "creada_utc": AHORA.isoformat(),
        "vence_utc": (AHORA + timedelta(minutes=2)).isoformat(),
    }
    return {**base, **extra}


@pytest.fixture
def libro(tmp_path):
    libro = LibroSenales(tmp_path / "libro.sqlite")
    yield libro
    libro.cerrar()


class Enviador:
    def __init__(self, respuesta=None, error=None):
        self.llamadas = []
        self.respuesta = (
            respuesta if respuesta is not None else {"ok": True, "ticket": 77}
        )
        self.error = error

    async def __call__(self, senal):
        self.llamadas.append(senal)
        if self.error:
            raise self.error
        return self.respuesta


# --- contrato ------------------------------------------------------------


def test_acepta_una_senal_valida(libro):
    r = libro.recibir(_senal(stop=100.0, precio=110.0, tipo="limite", tp=130.0), AHORA)
    assert r.aceptada and r.estado == VALIDADA
    assert libro.ver("s-1")["datos"]["tipo"] == "limite"


@pytest.mark.parametrize(
    ("extra", "motivo"),
    [
        ({"lote": 0.5}, "no lleva lote"),
        ({"confianza": 0.9}, "campos desconocidos"),
        ({"lado": "largo"}, "lado"),
        ({"tipo": "limite"}, "necesita precio"),
        ({"precio": 100.0, "stop": 105.0}, "stop"),
        ({"creada_utc": "2026-12-19T14:00:00"}, "zona horaria"),
        ({"vence_utc": (AHORA + timedelta(hours=2)).isoformat()}, "vigencia"),
        ({"creada_utc": (AHORA + timedelta(minutes=1)).isoformat()}, "futuro"),
        (
            {
                "creada_utc": (AHORA - timedelta(minutes=5)).isoformat(),
                "vence_utc": (AHORA - timedelta(minutes=1)).isoformat(),
            },
            "vencida",
        ),
    ],
)
def test_rechaza_con_motivo_y_lo_guarda(libro, extra, motivo):
    r = libro.recibir(_senal(**extra), AHORA)
    assert not r.aceptada and r.estado == RECHAZADA
    assert motivo in r.motivo
    assert libro.ver("s-1")["estado"] == RECHAZADA


def test_una_senal_repetida_no_entra_dos_veces(libro):
    assert libro.recibir(_senal(), AHORA).aceptada
    r = libro.recibir(_senal(), AHORA)
    assert not r.aceptada and "repetida" in r.motivo
    assert len(libro.listar()) == 1


def test_no_se_saltan_estados(libro):
    libro.recibir(_senal(), AHORA)
    with pytest.raises(TransicionInvalida):
        libro.marcar("s-1", EJECUTADA)


# --- camino real -----------------------------------------------------------


async def test_envia_una_sola_vez_y_guarda_el_ticket(libro):
    libro.recibir(_senal(), AHORA)
    enviar = Enviador()
    r = await modo_sombra.procesar(libro, "s-1", enviar, ahora=AHORA)
    assert r["estado"] == EJECUTADA and len(enviar.llamadas) == 1
    assert libro.ver("s-1")["ticket"] == "77"
    # Procesarla de nuevo no la reenvia.
    r = await modo_sombra.procesar(libro, "s-1", enviar, ahora=AHORA)
    assert r["estado"] == EJECUTADA and len(enviar.llamadas) == 1


async def test_rechazo_de_mt5_queda_fallida(libro):
    libro.recibir(_senal(), AHORA)
    r = await modo_sombra.procesar(
        libro, "s-1", Enviador({"ok": False, "mensaje": "10030"}), ahora=AHORA
    )
    assert r["estado"] == FALLIDA and libro.ver("s-1")["motivo"] == "10030"


async def test_sin_respuesta_queda_incierta_y_se_concilia(libro):
    libro.recibir(_senal(), AHORA)
    r = await modo_sombra.procesar(
        libro, "s-1", Enviador(error=TimeoutError("puente mudo")), ahora=AHORA
    )
    assert r["estado"] == INCIERTA
    assert [f["id"] for f in libro.por_conciliar()] == ["s-1"]
    assert modo_sombra.conciliar(libro, "s-1", 991)["estado"] == EJECUTADA


async def test_vencida_al_procesar_no_se_envia(libro):
    libro.recibir(_senal(), AHORA)
    enviar = Enviador()
    r = await modo_sombra.procesar(
        libro, "s-1", enviar, ahora=AHORA + timedelta(minutes=3)
    )
    assert r["estado"] == VENCIDA and enviar.llamadas == []


# --- reinicio --------------------------------------------------------------


def test_un_reinicio_con_orden_en_vuelo_no_la_duplica(tmp_path):
    ruta = tmp_path / "libro.sqlite"
    libro = LibroSenales(ruta)
    libro.recibir(_senal(), AHORA)
    libro.recibir(_senal(id="s-2"), AHORA)
    libro.marcar("s-1", ENVIADA, ahora=AHORA)  # se corto aca, antes de la respuesta
    libro.cerrar()

    otro = LibroSenales(ruta)
    resumen = otro.al_arrancar(AHORA + timedelta(minutes=5))
    assert resumen == {"inciertas": ["s-1"], "vencidas": ["s-2"]}
    assert otro.ver("s-1")["estado"] == INCIERTA
    assert otro.listar(VALIDADA) == []
    # La misma senal que llega otra vez despues del reinicio se rechaza.
    assert not otro.recibir(_senal(), AHORA).aceptada
    otro.cerrar()


# --- sombra ----------------------------------------------------------------


async def test_en_sombra_registra_y_no_envia(libro):
    libro.poner_en_sombra("fadegap")
    libro.recibir(_senal(stop=99.0, motivo="gap de apertura"), AHORA)
    enviar = Enviador()
    r = await modo_sombra.procesar(
        libro, "s-1", enviar, precio_referencia=101.5, ahora=AHORA
    )
    assert r["estado"] == SOMBRA and r["enviada"] is False and enviar.llamadas == []
    resumen = modo_sombra.resumen_sombra(libro)
    assert resumen["total"] == 1 and resumen["por_estrategia"] == {"fadegap": 1}
    assert resumen["senales"][0]["precio_referencia"] == 101.5
    assert resumen["senales"][0]["motivo_senal"] == "gap de apertura"


async def test_la_sombra_es_por_estrategia_y_viene_apagada(libro):
    libro.poner_en_sombra("otra")
    libro.recibir(_senal(), AHORA)
    enviar = Enviador()
    assert (await modo_sombra.procesar(libro, "s-1", enviar, ahora=AHORA))[
        "estado"
    ] == EJECUTADA
    libro.poner_en_sombra("otra", False)
    assert not libro.en_sombra("otra")
