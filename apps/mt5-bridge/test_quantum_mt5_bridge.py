from types import SimpleNamespace
from http.server import ThreadingHTTPServer
from threading import Thread
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import pytest

from quantum_mt5_bridge import AdaptadorMt5, crear_manejador


class Mt5Falso:
    ACCOUNT_TRADE_MODE_DEMO = 0
    TRADE_ACTION_DEAL = 1
    TRADE_ACTION_PENDING = 5
    ORDER_TYPE_BUY = 0
    ORDER_TYPE_SELL = 1
    ORDER_TYPE_BUY_LIMIT = 2
    ORDER_TYPE_SELL_LIMIT = 3
    ORDER_TYPE_BUY_STOP = 4
    ORDER_TYPE_SELL_STOP = 5
    ORDER_TIME_GTC = 0
    ORDER_FILLING_RETURN = 2

    def __init__(self, demo=True):
        self.demo = demo
        self.enviados = []

    def initialize(self, **_kwargs): return True
    def last_error(self): return (0, "ok")
    def account_info(self):
        return SimpleNamespace(
            login=1001, server="Quantum-Demo", currency="USD",
            trade_mode=0 if self.demo else 2, trade_allowed=True,
        )
    def terminal_info(self): return SimpleNamespace(connected=True, trade_allowed=True)
    def symbol_info(self, _symbol): return SimpleNamespace(visible=True)
    def symbol_select(self, _symbol, _visible): return True
    def symbol_info_tick(self, _symbol): return SimpleNamespace(ask=1.25, bid=1.24)
    def order_check(self, request): return SimpleNamespace(retcode=0, comment="Done", request=request)
    def order_send(self, request):
        self.enviados.append(request)
        return SimpleNamespace(retcode=10009, order=77)


def test_estado_usa_la_cuenta_que_ya_esta_abierta_en_el_terminal():
    estado = AdaptadorMt5(Mt5Falso()).estado()
    assert estado["cuentaActiva"] == "1001"
    assert estado["demo"] is True


def test_prepara_sin_ejecutar():
    mt5 = Mt5Falso()
    resultado = AdaptadorMt5(mt5).preparar({
        "simbolo": "eurusd", "lado": "compra", "tipo": "mercado", "cantidad": 0.1,
    })
    assert resultado["pedido"]["symbol"] == "EURUSD"
    assert mt5.enviados == []


def test_bloquea_dinero_real_aunque_haya_confirmacion():
    with pytest.raises(PermissionError, match="dinero real"):
        AdaptadorMt5(Mt5Falso(demo=False)).enviar_demo({
            "simbolo": "EURUSD", "lado": "compra", "tipo": "mercado",
            "cantidad": 0.1, "confirmacionUsuario": True,
        })


def test_el_estado_de_la_cuenta_tambien_exige_el_token_local():
    servidor = ThreadingHTTPServer(
        ("127.0.0.1", 0), crear_manejador(AdaptadorMt5(Mt5Falso()), "secreto"),
    )
    hilo = Thread(target=servidor.serve_forever, daemon=True)
    hilo.start()
    url = f"http://127.0.0.1:{servidor.server_port}/health"
    try:
        with pytest.raises(HTTPError) as error:
            urlopen(url, timeout=2)
        assert error.value.code == 401
        respuesta = urlopen(Request(url, headers={"Authorization": "Bearer secreto"}), timeout=2)
        assert respuesta.status == 200
    finally:
        servidor.shutdown()
        servidor.server_close()
