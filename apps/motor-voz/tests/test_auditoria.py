from __future__ import annotations

import json
from types import SimpleNamespace

from motor_de_voz import auditoria


class _Sesion:
    def __init__(self):
        self.handlers = {}

    def on(self, evento, f):
        self.handlers[evento] = f


def test_apagada_no_escribe(tmp_path):
    s = _Sesion()
    assert auditoria.enganchar(s, {"QH_CARPETA_CHARLAS": str(tmp_path)}) is None
    assert s.handlers == {} and list(tmp_path.iterdir()) == []


def test_guarda_mensajes_y_herramientas(tmp_path):
    s = _Sesion()
    a = auditoria.enganchar(s, {"QH_GUARDAR_CHARLA": "1", "QH_CARPETA_CHARLAS": str(tmp_path)})
    s.handlers["conversation_item_added"](SimpleNamespace(item=SimpleNamespace(role="user", text_content="hola")))
    s.handlers["function_tools_executed"](SimpleNamespace(
        function_calls=[SimpleNamespace(name="trader_generar_ea", arguments='{"tipo":"rsi"}')],
        function_call_outputs=[SimpleNamespace(output="x" * 5000, is_error=False)],
    ))
    filas = [json.loads(l) for l in a.ruta.read_text(encoding="utf-8").splitlines()]
    assert [f["tipo"] for f in filas] == ["inicio", "mensaje", "herramienta"]
    assert filas[1]["texto"] == "hola" and filas[2]["nombre"] == "trader_generar_ea"
    assert len(filas[2]["respuesta"]) < 4100


def test_guarda_rechazos_y_errores(tmp_path):
    from motor_de_voz import llamada_rechazada

    s = _Sesion()
    antes = list(llamada_rechazada.OYENTES)
    try:
        a = auditoria.enganchar(s, {"QH_GUARDAR_CHARLA": "1", "QH_CARPETA_CHARLAS": str(tmp_path)})
        for oyente in llamada_rechazada.OYENTES[len(antes):]:
            oyente(1, "tool call validation failed: attempted to call tool 'trader_state_o_mb5'")
        s.handlers["error"](SimpleNamespace(error=RuntimeError("se corto"), source=None))
        filas = [json.loads(l) for l in a.ruta.read_text(encoding="utf-8").splitlines()]
        assert [f["tipo"] for f in filas] == ["inicio", "rechazo", "error"]
        assert "trader_state_o_mb5" in filas[1]["detalle"] and filas[2]["detalle"] == "se corto"
    finally:
        llamada_rechazada.OYENTES[:] = antes
