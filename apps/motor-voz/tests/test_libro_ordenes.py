"""El libro de senales enchufado a las ordenes: armar la senal y leer el envio."""

import asyncio
import json
from datetime import datetime, timezone
from pathlib import Path

import pytest

from motor_de_voz.bots import modo_sombra
from motor_de_voz.bots.libro_ordenes import LibroOrdenes, leer_envio, ruta_libro, senal_de_preparada

AHORA = datetime(2026, 12, 19, 15, 0, tzinfo=timezone.utc)

PREPARADA = json.dumps({
    "id": "orden-1", "simbolo": "US30", "lado": "compra", "tipo": "mercado", "cantidad": 0.5,
    "stopLoss": 39_900.0, "takeProfit": 40_200.0,
    "limites": {"estrategia": "Bollinger", "cumple": True},
})


def test_la_senal_sale_de_la_orden_preparada_con_su_estrategia():
    senal = senal_de_preparada(PREPARADA, AHORA)
    assert senal["id"] == "orden-1" and senal["estrategia"] == "Bollinger"
    assert senal["stop"] == 39_900.0 and senal["tp"] == 40_200.0
    assert "cantidad" not in senal  # el lote no va en la senal


def test_sin_estrategia_activa_es_manual_y_un_error_no_es_senal():
    sin = json.loads(PREPARADA)
    del sin["limites"]
    assert senal_de_preparada(json.dumps(sin), AHORA)["estrategia"] == "manual"
    assert senal_de_preparada('{"ok": false, "mensaje": "x"}', AHORA) is None


def test_leer_envio():
    hecho = json.dumps({"ejecutada": True, "retcode": 10009, "detalle": {"resultado": {"order": 77}}})
    assert leer_envio(hecho) == {"ok": True, "ticket": "77", "mensaje": "ejecutada"}
    frenada = json.dumps({"estado": "bloqueada_por_estrategia", "violaciones": ["Lote alto."]})
    assert leer_envio(frenada)["ok"] is False
    with pytest.raises(RuntimeError):
        leer_envio(json.dumps({"ok": False, "tipo": "RPC_TIMEOUT", "mensaje": "30 s"}))
    with pytest.raises(RuntimeError):
        leer_envio("no es json")


def test_en_sombra_no_se_manda_y_un_timeout_queda_incierta(tmp_path):
    libro = LibroOrdenes(tmp_path / "libro.sqlite").libro
    enviados = []

    async def enviar(senal):
        enviados.append(senal)
        return leer_envio(json.dumps({"ok": False, "tipo": "RPC_TIMEOUT", "mensaje": "30 s"}))

    libro.poner_en_sombra("Bollinger")
    libro.recibir(senal_de_preparada(PREPARADA, AHORA), AHORA)
    sombra = asyncio.run(modo_sombra.procesar(libro, "orden-1", enviar, ahora=AHORA))
    assert sombra["estado"] == "sombra" and enviados == []

    libro.poner_en_sombra("Bollinger", False)
    otra = json.loads(PREPARADA)
    otra["id"] = "orden-2"
    libro.recibir(senal_de_preparada(json.dumps(otra), AHORA), AHORA)
    incierta = asyncio.run(modo_sombra.procesar(libro, "orden-2", enviar, ahora=AHORA))
    assert incierta["estado"] == "incierta" and len(enviados) == 1


def test_el_libro_vive_en_la_pc_de_quien_opera():
    assert str(ruta_libro({"LOCALAPPDATA": "C:/Users/s/AppData/Local"})).replace("\\", "/").endswith(
        "QuantumTrader/libro-senales.sqlite"
    )
    assert ruta_libro({"QH_LIBRO_SENALES": "/x/y.sqlite"}) == Path("/x/y.sqlite")
