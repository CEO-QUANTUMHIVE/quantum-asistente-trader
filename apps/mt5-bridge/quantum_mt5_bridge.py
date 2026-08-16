"""Puente local y privado entre Quantum Trader y el terminal MetaTrader 5 activo."""

from __future__ import annotations

import argparse
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any


def serializar(valor: Any) -> Any:
    if hasattr(valor, "_asdict"):
        return {clave: serializar(dato) for clave, dato in valor._asdict().items()}
    if isinstance(valor, (list, tuple)):
        return [serializar(dato) for dato in valor]
    if isinstance(valor, dict):
        return {str(clave): serializar(dato) for clave, dato in valor.items()}
    return valor


class AdaptadorMt5:
    def __init__(self, mt5: Any, ruta_terminal: str | None = None) -> None:
        self.mt5 = mt5
        self.ruta_terminal = ruta_terminal

    def estado(self) -> dict[str, Any]:
        kwargs = {"timeout": 5_000}
        if self.ruta_terminal:
            kwargs["path"] = self.ruta_terminal
        if not self.mt5.initialize(**kwargs):
            raise RuntimeError(f"MT5 no pudo inicializarse: {self.mt5.last_error()}")
        cuenta = self.mt5.account_info()
        terminal = self.mt5.terminal_info()
        if cuenta is None or terminal is None:
            raise RuntimeError(f"MT5 no informó una cuenta activa: {self.mt5.last_error()}")
        demo = cuenta.trade_mode == self.mt5.ACCOUNT_TRADE_MODE_DEMO
        return {
            "cuentas": [str(cuenta.login)],
            "cuentaActiva": str(cuenta.login),
            "servidor": cuenta.server,
            "moneda": cuenta.currency,
            "demo": demo,
            "conectado": bool(terminal.connected),
            "operacionPermitida": bool(cuenta.trade_allowed and terminal.trade_allowed),
        }

    def preparar(self, datos: dict[str, Any]) -> dict[str, Any]:
        self.estado()
        pedido = self._pedido(datos)
        resultado = self.mt5.order_check(pedido)
        if resultado is None:
            raise RuntimeError(f"MT5 no pudo revisar la orden: {self.mt5.last_error()}")
        return {"pedido": pedido, "revision": serializar(resultado)}

    def enviar_demo(self, datos: dict[str, Any]) -> dict[str, Any]:
        estado = self.estado()
        if not estado["demo"]:
            raise PermissionError("La beta bloquea operaciones en cuentas con dinero real.")
        if datos.get("confirmacionUsuario") is not True:
            raise PermissionError("Falta la confirmación expresa del usuario.")
        pedido = self._pedido(datos)
        resultado = self.mt5.order_send(pedido)
        if resultado is None:
            raise RuntimeError(f"MT5 no pudo enviar la orden: {self.mt5.last_error()}")
        return {"pedido": pedido, "resultado": serializar(resultado)}

    def _pedido(self, datos: dict[str, Any]) -> dict[str, Any]:
        simbolo = str(datos.get("simbolo", "")).strip().upper()
        lado = str(datos.get("lado", "")).strip().lower()
        tipo = str(datos.get("tipo", "mercado")).strip().lower()
        cantidad = float(datos.get("cantidad", 0))
        if not simbolo or lado not in {"compra", "venta"} or cantidad <= 0:
            raise ValueError("Símbolo, lado y cantidad son obligatorios.")
        info = self.mt5.symbol_info(simbolo)
        if info is None:
            raise ValueError(f"El símbolo {simbolo} no existe en este terminal.")
        if not info.visible and not self.mt5.symbol_select(simbolo, True):
            raise RuntimeError(f"No pude habilitar {simbolo} en Observación del mercado.")
        tick = self.mt5.symbol_info_tick(simbolo)
        if tick is None:
            raise RuntimeError(f"No pude obtener el precio actual de {simbolo}.")

        compra = lado == "compra"
        if tipo == "mercado":
            accion = self.mt5.TRADE_ACTION_DEAL
            tipo_mt5 = self.mt5.ORDER_TYPE_BUY if compra else self.mt5.ORDER_TYPE_SELL
            precio = tick.ask if compra else tick.bid
        elif tipo in {"limite", "stop"}:
            accion = self.mt5.TRADE_ACTION_PENDING
            mapa = {
                ("limite", True): self.mt5.ORDER_TYPE_BUY_LIMIT,
                ("limite", False): self.mt5.ORDER_TYPE_SELL_LIMIT,
                ("stop", True): self.mt5.ORDER_TYPE_BUY_STOP,
                ("stop", False): self.mt5.ORDER_TYPE_SELL_STOP,
            }
            tipo_mt5 = mapa[(tipo, compra)]
            precio = float(datos.get("precio", 0))
            if precio <= 0:
                raise ValueError("Las órdenes límite o stop requieren precio.")
        else:
            raise ValueError("Tipo de orden inválido.")

        pedido: dict[str, Any] = {
            "action": accion,
            "symbol": simbolo,
            "volume": cantidad,
            "type": tipo_mt5,
            "price": precio,
            "deviation": 20,
            "magic": 8142026,
            "comment": "Quantum Trader beta",
            "type_time": self.mt5.ORDER_TIME_GTC,
            "type_filling": self.mt5.ORDER_FILLING_RETURN,
        }
        if datos.get("stopLoss"):
            pedido["sl"] = float(datos["stopLoss"])
        if datos.get("takeProfit"):
            pedido["tp"] = float(datos["takeProfit"])
        return pedido


def crear_manejador(adaptador: AdaptadorMt5, token: str):
    class Manejador(BaseHTTPRequestHandler):
        server_version = "QuantumMt5/0.1"

        def do_GET(self) -> None:  # noqa: N802
            if self.headers.get("Authorization") != f"Bearer {token}":
                self._responder(401, {"error": "Canal local no autorizado."})
                return
            if self.path != "/health":
                self._responder(404, {"error": "Ruta inexistente."})
                return
            self._ejecutar(adaptador.estado)

        def do_POST(self) -> None:  # noqa: N802
            if self.headers.get("Authorization") != f"Bearer {token}":
                self._responder(401, {"error": "Canal local no autorizado."})
                return
            try:
                largo = min(int(self.headers.get("Content-Length", "0")), 32_768)
                datos = json.loads(self.rfile.read(largo) or b"{}")
                if not isinstance(datos, dict):
                    raise ValueError("El pedido debe ser un objeto.")
            except (ValueError, json.JSONDecodeError) as error:
                self._responder(400, {"error": str(error)})
                return
            if self.path == "/preview":
                self._ejecutar(lambda: adaptador.preparar(datos))
            elif self.path == "/order":
                self._ejecutar(lambda: adaptador.enviar_demo(datos))
            else:
                self._responder(404, {"error": "Ruta inexistente."})

        def log_message(self, _format: str, *_args: Any) -> None:
            return

        def _ejecutar(self, accion) -> None:
            try:
                self._responder(200, accion())
            except PermissionError as error:
                self._responder(403, {"error": str(error)})
            except (ValueError, RuntimeError) as error:
                self._responder(409, {"error": str(error)})
            except Exception as error:  # pragma: no cover - defensa del proceso local
                self._responder(500, {"error": f"Error local de MT5: {error}"})

        def _responder(self, estado: int, datos: dict[str, Any]) -> None:
            cuerpo = json.dumps(datos, ensure_ascii=False).encode("utf-8")
            self.send_response(estado)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(cuerpo)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(cuerpo)

    return Manejador


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=18765)
    parser.add_argument("--token", default=os.environ.get("QH_MT5_LOCAL_TOKEN", ""))
    parser.add_argument("--path", default=None, help="Ruta al terminal MT5 (terminal64.exe)")
    args = parser.parse_args()
    if not args.token:
        raise SystemExit("Falta el token local.")
    import MetaTrader5 as mt5

    servidor = ThreadingHTTPServer(
        ("127.0.0.1", args.port),
        crear_manejador(AdaptadorMt5(mt5, args.path), args.token),
    )
    try:
        servidor.serve_forever()
    finally:
        mt5.shutdown()


if __name__ == "__main__":
    main()
