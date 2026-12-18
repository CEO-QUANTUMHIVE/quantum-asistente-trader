import json

from motor_de_voz import cierres


def _payload(*ops):
    return json.dumps({"cierres": list(ops)})


def test_pregunta_por_una_operacion_sin_leer_precios_ni_ids_en_voz():
    texto = cierres.instrucciones(
        _payload({"positionId": "604420439", "simbolo": "US30.cash", "lado": "venta", "profit": -16.6, "motivoCierre": "Stop loss"})
    )
    assert texto is not None
    assert "venta de US30, perdió unos 17 dólares (cierre por Stop loss)" in texto
    assert "trader_bitacora_anotar (positionId 604420439)" in texto
    assert "UNA sola frase" in texto and "No leas precios ni ids" in texto


def test_varias_operaciones_van_en_un_solo_aviso():
    texto = cierres.instrucciones(
        _payload(
            {"positionId": "1", "simbolo": "US30.cash", "lado": "venta", "profit": 5.9},
            {"positionId": "2", "simbolo": "US100.cash", "lado": "compra", "profit": 226.55},
        )
    )
    assert texto is not None
    assert "2 operaciones" in texto
    assert "positionId 1, 2" in texto
    assert "ganó unos 227 dólares" in texto


def test_aviso_vacio_o_roto_no_genera_respuesta():
    assert cierres.instrucciones("no es json") is None
    assert cierres.instrucciones(_payload()) is None
    assert cierres.instrucciones(_payload({"simbolo": "US30"})) is None
