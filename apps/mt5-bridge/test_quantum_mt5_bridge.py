import json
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
    TRADE_ACTION_SLTP = 6
    ORDER_TYPE_BUY = 0
    ORDER_TYPE_SELL = 1
    ORDER_TYPE_BUY_LIMIT = 2
    ORDER_TYPE_SELL_LIMIT = 3
    ORDER_TYPE_BUY_STOP = 4
    ORDER_TYPE_SELL_STOP = 5
    ORDER_TIME_GTC = 0
    ORDER_FILLING_RETURN = 2
    POSITION_TYPE_BUY = 0
    POSITION_TYPE_SELL = 1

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
    def positions_get(self, ticket=None):
        # Una posición abierta de compra: cerrar debe mandar la venta.
        return [SimpleNamespace(ticket=ticket, type=0, volume=0.1, symbol="EURUSD")]


def test_estado_usa_la_cuenta_que_ya_esta_abierta_en_el_terminal():
    estado = AdaptadorMt5(Mt5Falso()).estado()
    assert estado["cuentaActiva"] == "1001"
    assert estado["demo"] is True


def test_prepara_sin_ejecutar():
    mt5 = Mt5Falso()
    resultado = AdaptadorMt5(mt5).preparar({
        "simbolo": "eurusd", "lado": "compra", "tipo": "mercado", "cantidad": 0.1,
        "stopLoss": 1.20, "takeProfit": 1.30,
    })
    assert resultado["pedido"]["symbol"] == "EURUSD"
    assert (resultado["pedido"]["sl"], resultado["pedido"]["tp"]) == (1.20, 1.30)
    assert mt5.enviados == []


def test_bloquea_dinero_real_aunque_haya_confirmacion():
    with pytest.raises(PermissionError, match="dinero real"):
        AdaptadorMt5(Mt5Falso(demo=False)).enviar({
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


def _adaptador(demo: bool, carpeta) -> AdaptadorMt5:
    return AdaptadorMt5(
        Mt5Falso(demo=demo),
        ruta_autorizaciones=str(carpeta / "autorizaciones.json"),
    )


ORDEN = {
    "simbolo": "EURUSD", "lado": "compra", "tipo": "mercado",
    "cantidad": 0.1, "confirmacionUsuario": True, "stopLoss": 1.20, "takeProfit": 1.30,
}


def test_demo_sigue_operando_sin_pasar_por_el_consentimiento(tmp_path):
    adaptador = _adaptador(demo=True, carpeta=tmp_path)

    resultado = adaptador.enviar(dict(ORDEN))

    assert resultado["pedido"]["symbol"] == "EURUSD"


def test_live_sin_autorizar_se_niega(tmp_path):
    adaptador = _adaptador(demo=False, carpeta=tmp_path)

    with pytest.raises(PermissionError, match="autoriz"):
        adaptador.enviar(dict(ORDEN))


def test_live_autorizada_envia_y_queda_registrada(tmp_path):
    adaptador = _adaptador(demo=False, carpeta=tmp_path)
    adaptador.autorizar({"login": "1001", "servidor": "Quantum-Real"})

    resultado = adaptador.enviar(dict(ORDEN))

    assert resultado["pedido"]["symbol"] == "EURUSD"
    assert (tmp_path / "autorizaciones.json").exists()


def test_revocar_vuelve_a_bloquear(tmp_path):
    adaptador = _adaptador(demo=False, carpeta=tmp_path)
    adaptador.autorizar({"login": "1001"})
    adaptador.revocar({"login": "1001"})

    with pytest.raises(PermissionError):
        adaptador.enviar(dict(ORDEN))


def test_cerrar_manda_la_operacion_contraria(tmp_path):
    mt5 = Mt5Falso()
    adaptador = AdaptadorMt5(mt5, ruta_autorizaciones=str(tmp_path / "a.json"))

    adaptador.cerrar({"positionId": 55, "cantidad": 0.1, "confirmacionUsuario": True})

    pedido = mt5.enviados[-1]
    assert pedido["action"] == mt5.TRADE_ACTION_DEAL
    # La posición era de compra, así que cerrar es vender.
    assert pedido["type"] == mt5.ORDER_TYPE_SELL
    assert pedido["volume"] == 0.1
    assert pedido["position"] == 55


def test_mover_sl_quita_el_que_queda_en_cero(tmp_path):
    mt5 = Mt5Falso()
    adaptador = AdaptadorMt5(mt5, ruta_autorizaciones=str(tmp_path / "a.json"))

    adaptador.modificar({
        "positionId": 55, "simbolo": "EURUSD", "sl": None, "tp": 1.5,
        "confirmacionUsuario": True,
    })

    pedido = mt5.enviados[-1]
    assert pedido["action"] == mt5.TRADE_ACTION_SLTP
    assert pedido["position"] == 55
    # MT5 entiende 0 como "sin stop loss".
    assert pedido["sl"] == 0.0
    assert pedido["tp"] == 1.5


def test_cerrar_tambien_exige_el_consentimiento_en_live(tmp_path):
    adaptador = _adaptador(demo=False, carpeta=tmp_path)

    # Con la confirmación del usuario puesta, lo que falta es el registro de
    # la cuenta: el consentimiento no se puede saltear.
    with pytest.raises(PermissionError, match="autoriz"):
        adaptador.cerrar({"positionId": 55, "cantidad": 0.1, "confirmacionUsuario": True})


def test_cerrar_sin_posicion_abierta_avisa(tmp_path):
    mt5 = Mt5Falso()
    mt5.positions_get = lambda ticket=None: []
    adaptador = AdaptadorMt5(mt5, ruta_autorizaciones=str(tmp_path / "a.json"))

    with pytest.raises(ValueError, match="55"):
        adaptador.cerrar({"positionId": 55, "cantidad": 0.1, "confirmacionUsuario": True})


def test_costos_suma_entrada_y_salida_de_cada_posicion(tmp_path):
    mt5 = Mt5Falso()
    trato = lambda p, c, s=0.0: SimpleNamespace(position_id=p, commission=c, swap=s, fee=0.0)
    mt5.history_deals_get = lambda _d, _h: [trato(0, -9.0), trato(5, -1.6), trato(5, -1.6, -0.5), trato(6, 0.0)]
    adaptador = AdaptadorMt5(mt5, ruta_autorizaciones=str(tmp_path / "a.json"))
    rango = {"desde": "2026-12-01T00:00:00", "hasta": "2026-12-02T00:00:00"}
    assert adaptador.costos(rango) == {"costos": {"5": -3.7, "6": 0.0}}
    mt5.history_deals_get = lambda _d, _h: None
    with pytest.raises(RuntimeError, match="historial"):
        adaptador.costos(rango)


def test_resultados_separa_por_bot_y_cuenta_el_cierre_a_mano(tmp_path):
    mt5 = Mt5Falso()
    def trato(pos, magic, entry, profit, t, comision=0.0):
        return SimpleNamespace(position_id=pos, magic=magic, entry=entry, profit=profit, time_msc=t,
                               commission=comision, swap=0.0, fee=0.0)
    mt5.history_deals_get = lambda _d, _h: [
        trato(0, 0, 0, 10000.0, 0),
        trato(1, 7, 0, 0.0, 1, -1.0), trato(1, 7, 1, 50.0, 2, -1.0),
        trato(2, 7, 0, 0.0, 3), trato(2, 0, 1, -30.0, 4),  # la cerro la persona
        trato(3, 7, 0, 0.0, 5),  # sigue abierta
        trato(4, 8, 0, 0.0, 6), trato(4, 8, 1, 99.0, 7),
    ]
    mt5.positions_get = lambda: [SimpleNamespace(ticket=3, magic=7, profit=4.0, swap=-0.5)]
    r = AdaptadorMt5(mt5, ruta_autorizaciones=str(tmp_path / "a.json")).resultados({"magicos": [7, 9]})
    assert r["resultados"]["7"] == {
        "neta": 18.0, "operaciones": 2, "ganadoras": 1, "drawdown": 30.0, "abiertas": 1, "flotante": 3.5,
    }
    assert r["resultados"]["9"]["operaciones"] == 0
    detalle = AdaptadorMt5(mt5, ruta_autorizaciones=str(tmp_path / "a.json")).resultados({"magicos": [7], "detalle": True})
    assert detalle["resultados"]["7"]["detalle"] == [[1, 48.0], [2, -30.0]]


def _mt5_con_simbolos(*nombres):
    mt5 = Mt5Falso()
    ficha = lambda n: SimpleNamespace(
        name=n, point=0.01, digits=2, volume_min=0.01, volume_max=50.0, volume_step=0.01, visible=True,
        trade_stops_level=10, spread=150, trade_tick_value=0.1, trade_tick_size=0.1,
    )
    mt5.symbol_info = lambda n: ficha(n) if n in nombres else None
    mt5.symbols_get = lambda: [ficha(n) for n in nombres]
    return mt5


def test_simbolo_encuentra_el_nombre_que_usa_el_broker(tmp_path):
    adaptador = AdaptadorMt5(_mt5_con_simbolos("EURUSD", "US30.cash"), ruta_autorizaciones=str(tmp_path / "a.json"))
    datos = adaptador.simbolo({"simbolo": "us30"})
    assert datos["simbolo"] == "US30.cash"
    assert datos["distanciaMinima"] == 10
    assert datos["valorPunto"] == pytest.approx(0.01)


def test_simbolo_ambiguo_o_inexistente_no_elige(tmp_path):
    adaptador = AdaptadorMt5(_mt5_con_simbolos("US30.cash", "US30.fut"), ruta_autorizaciones=str(tmp_path / "a.json"))
    with pytest.raises(ValueError, match="US30.cash, US30.fut"):
        adaptador.simbolo({"simbolo": "US30"})
    with pytest.raises(ValueError, match="no existe"):
        adaptador.simbolo({"simbolo": "NADA"})


def test_cerrar_exige_la_confirmacion_del_usuario(tmp_path):
    mt5 = Mt5Falso()
    adaptador = AdaptadorMt5(mt5, ruta_autorizaciones=str(tmp_path / "a.json"))

    with pytest.raises(PermissionError, match="confirmaci"):
        adaptador.cerrar({"positionId": 55, "cantidad": 0.1})


def test_lista_las_autorizaciones_que_hay(tmp_path):
    adaptador = _adaptador(demo=False, carpeta=tmp_path)
    adaptador.autorizar({"login": "1001", "servidor": "Quantum-Real"})

    listado = adaptador.autorizaciones()

    assert listado["cuentas"][0]["login"] == "1001"
    assert listado["cuentas"][0]["servidor"] == "Quantum-Real"
    assert listado["cuentas"][0]["autorizadaEn"]


def test_sin_autorizaciones_devuelve_lista_vacia(tmp_path):
    assert _adaptador(demo=True, carpeta=tmp_path).autorizaciones() == {"cuentas": []}


def test_las_autorizaciones_tambien_piden_el_token_local(tmp_path):
    servidor = ThreadingHTTPServer(
        ("127.0.0.1", 0),
        crear_manejador(_adaptador(demo=True, carpeta=tmp_path), "secreto"),
    )
    hilo = Thread(target=servidor.serve_forever, daemon=True)
    hilo.start()
    url = f"http://127.0.0.1:{servidor.server_port}/autorizaciones"
    try:
        with pytest.raises(HTTPError) as error:
            urlopen(url, timeout=2)
        assert error.value.code == 401
        respuesta = urlopen(Request(url, headers={"Authorization": "Bearer secreto"}), timeout=2)
        assert json.loads(respuesta.read()) == {"cuentas": []}
    finally:
        servidor.shutdown()
        servidor.server_close()


def test_riesgo_cuenta_lo_del_dia_del_servidor(tmp_path):
    dia = 20_000 * 86_400
    mt5 = Mt5Falso()
    mt5.account_info = lambda: SimpleNamespace(
        login=1001, server="Quantum-Demo", currency="USD", trade_mode=0,
        trade_allowed=True, balance=10_000.0, equity=9_900.0,
    )
    mt5.symbol_info = lambda _s: SimpleNamespace(
        visible=True, name="US30.cash", point=0.01, digits=2, volume_min=0.01,
        volume_max=100, volume_step=0.01, trade_stops_level=0, spread=5,
        trade_tick_value=0.01, trade_tick_size=0.01,
    )
    mt5.symbol_info_tick = lambda _s: SimpleNamespace(ask=40_001.0, bid=40_000.0, time=dia + 3_600)
    trato = lambda tiempo, entrada, ganancia: SimpleNamespace(
        time=tiempo, entry=entrada, profit=ganancia, commission=-2.0, swap=0.0, fee=0.0,
    )
    mt5.history_deals_get = lambda _d, _h: [
        trato(dia - 100, 0, 0.0),      # entrada de ayer: no cuenta
        trato(dia + 10, 1, -150.0),    # salida de hoy
        trato(dia + 20, 0, 0.0),       # entrada de hoy
    ]
    mt5.positions_get = lambda ticket=None: [SimpleNamespace(ticket=5, symbol="US30.cash", magic=81000001, volume=0.5, profit=-20.0, swap=-1.0)]
    adaptador = AdaptadorMt5(mt5, ruta_autorizaciones=str(tmp_path / "a.json"))

    datos = adaptador.riesgo({"simbolo": "US30"})

    assert datos["balance"] == 10_000.0 and datos["equity"] == 9_900.0
    assert datos["resultadoCerradoHoy"] == -154.0
    assert datos["operacionesHoy"] == 1
    assert datos["simbolo"]["simbolo"] == "US30.cash"
    assert datos["ask"] == 40_001.0
    assert datos["posiciones"] == [
        {"ticket": 5, "simbolo": "US30.cash", "magico": 81000001, "volumen": 0.5, "flotante": -21.0,
         "sl": 0.0, "tp": 0.0, "precioApertura": 0.0, "lado": "compra"}
    ]
    assert datos["diaServidor"] == "2024-10-04"

    sin_simbolo = adaptador.riesgo({})
    assert sin_simbolo["simbolo"] is None and sin_simbolo["ask"] is None
    assert sin_simbolo["resultadoCerradoHoy"] == -154.0


def test_un_sintetico_con_espacios_se_encuentra_y_prueba_otro_llenado(tmp_path):
    mt5 = Mt5Falso()
    mt5.ORDER_FILLING_FOK = 0
    mt5.ORDER_FILLING_IOC = 1
    nombres = {"Volatility 75 Index"}
    mt5.symbol_info = lambda s: SimpleNamespace(visible=True, filling_mode=1) if s in nombres else None
    mt5.symbols_get = lambda: [SimpleNamespace(name="Volatility 75 Index")]
    intentos = []

    def order_send(pedido):
        intentos.append(dict(pedido))
        codigo = 10030 if pedido["type_filling"] == mt5.ORDER_FILLING_RETURN else 10009
        return SimpleNamespace(retcode=codigo, order=9)

    mt5.order_send = order_send
    adaptador = AdaptadorMt5(mt5, ruta_autorizaciones=str(tmp_path / "a.json"))

    adaptador.enviar({
        "simbolo": "volatility 75 index", "lado": "compra", "cantidad": 0.01, "confirmacionUsuario": True,
        "stopLoss": 1.0, "takeProfit": 2.0,
    })

    assert [i["symbol"] for i in intentos] == ["Volatility 75 Index", "Volatility 75 Index"]
    assert intentos[1]["type_filling"] == mt5.ORDER_FILLING_FOK

    # La vista previa prueba lo mismo, y no manda nada.
    revisados = []

    def order_check(pedido):
        revisados.append(pedido["type_filling"])
        return SimpleNamespace(retcode=10030 if len(revisados) == 1 else 0, comment="")

    mt5.order_check = order_check
    adaptador.preparar({"simbolo": "Volatility 75 Index", "lado": "compra", "cantidad": 0.01,
                        "stopLoss": 1.0, "takeProfit": 2.0})
    assert len(revisados) == 2 and len(intentos) == 2


def test_ninguna_orden_sale_sin_sl_y_tp_del_lado_correcto():
    adaptador = AdaptadorMt5(Mt5Falso())
    base = {"simbolo": "EURUSD", "lado": "compra", "tipo": "mercado", "cantidad": 0.1}
    with pytest.raises(ValueError, match="sin stop loss y take profit"):
        adaptador.preparar(dict(base))
    with pytest.raises(ValueError, match="sin stop loss y take profit"):
        adaptador.preparar({**base, "stopLoss": 1.20})
    with pytest.raises(ValueError, match="lado equivocado"):
        adaptador.preparar({**base, "stopLoss": 1.30, "takeProfit": 1.20})
    with pytest.raises(ValueError, match="lado equivocado"):
        adaptador.preparar({**base, "lado": "venta", "stopLoss": 1.20, "takeProfit": 1.30})
