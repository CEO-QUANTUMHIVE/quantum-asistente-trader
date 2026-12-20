from motor_de_voz.bots.herramientas import a_hora_servidor, diferencia_servidor, generar, horario_pedido

BASE = {"nombre": "Rupt", "simbolo": "US30", "temporalidad": "M5", "tipo": "ruptura", "ruptura_velas": 10,
        "stop_puntos": 2000, "tp_puntos": 2000}


def test_lee_el_horario_que_dijo_la_persona():
    assert horario_pedido("ruptura de 20 velas de 16 a 18") == (16, 18)
    assert horario_pedido("ruptura entre las 9 y las 11 hs") == (9, 11)
    assert horario_pedido("ruptura de 20 velas") is None


def test_sin_horario_no_se_genera_si_lo_pidio():
    r = generar(dict(BASE), "ruptura de 10 velas de 16 a 18")
    assert r["ok"] is False and r["tipo"] == "FALTA_HORARIO"
    r = generar({**BASE, "hora_desde": 21, "hora_hasta": 23}, "ruptura de 10 velas de 16 a 18")
    assert r["ok"] is True and "21" in r["estrategia"]


def test_pasa_de_hora_argentina_a_hora_del_servidor():
    # Argentina UTC-3, servidor UTC+2: las 16 son las 21
    assert a_hora_servidor(16, -3, 2) == 21
    assert a_hora_servidor(23, -3, 2) == 4


def test_diferencia_del_servidor_y_hora_vieja():
    assert diferencia_servidor({"utc_time": "2026-12-21T14:00:05Z", "trade_server_last_known_time": "2026-12-21T16:00:00"}) == 2
    assert diferencia_servidor({"utc_time": "2026-12-20T14:00:00Z", "trade_server_last_known_time": "2026-12-18T23:31:00"}) is None
    assert diferencia_servidor({"error": "x"}) is None
