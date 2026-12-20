"""Puente local y privado entre Quantum Trader y el terminal MetaTrader 5 activo."""

from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import datetime, timedelta, timezone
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
    def __init__(
        self,
        mt5: Any,
        ruta_terminal: str | None = None,
        ruta_autorizaciones: str | None = None,
    ) -> None:
        self.mt5 = mt5
        self.ruta_terminal = ruta_terminal
        # Las autorizaciones de cuentas con dinero real viven junto al ejecutable:
        # es el mismo Windows user que instaló, y así sobreviven a un reinicio
        # sin tener que pedirle nada a nadie.
        self.ruta_autorizaciones = ruta_autorizaciones or os.path.join(
            os.path.dirname(os.path.abspath(sys.argv[0])), "autorizaciones.json"
        )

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
        resultado = self._mandar_con_llenado(pedido, self.mt5.order_check)
        if resultado is None:
            raise RuntimeError(f"MT5 no pudo revisar la orden: {self.mt5.last_error()}")
        return {"pedido": pedido, "revision": serializar(resultado)}

    def simbolo(self, datos: dict[str, Any]) -> dict[str, Any]:
        """Las reglas del símbolo en este bróker, con su nombre exacto.

        Cada bróker le agrega lo suyo ("US30" es "US30.cash" en FTMO): si hay un
        solo símbolo que empieza así, es ese; si hay varios, se listan.
        """
        self.estado()
        pedido = str(datos.get("simbolo", "")).strip()
        if not pedido:
            raise ValueError("Falta el símbolo.")
        info = self.mt5.symbol_info(pedido)
        if info is None:
            nombres = [str(s.name) for s in self.mt5.symbols_get() or ()]
            iguales = [n for n in nombres if n.lower() == pedido.lower()]
            parecidos = iguales or [n for n in nombres if n.lower().startswith(pedido.lower())]
            if len(parecidos) != 1:
                detalle = f" Parecidos: {', '.join(parecidos[:10])}." if parecidos else ""
                raise ValueError(f"El símbolo {pedido} no existe en este bróker.{detalle}")
            info = self.mt5.symbol_info(parecidos[0])
        # trade_tick_value queda en 0 hasta que el símbolo está en Observación.
        if not info.visible and self.mt5.symbol_select(info.name, True):
            info = self.mt5.symbol_info(info.name)
        return {
            "simbolo": info.name,
            "punto": info.point,
            "digitos": info.digits,
            "loteMinimo": info.volume_min,
            "loteMaximo": info.volume_max,
            "lotePaso": info.volume_step,
            "distanciaMinima": info.trade_stops_level,
            "spread": info.spread,
            "valorPunto": info.trade_tick_value * info.point / (info.trade_tick_size or info.point),
        }

    def costos(self, datos: dict[str, Any]) -> dict[str, Any]:
        """Comisión, swap y cargos de cada posición, sumados y con su signo.

        El historial del MCP de MT5 no los trae. Los días de margen son porque
        MT5 compara contra la hora del servidor y el rango puede venir en otra.
        """
        self.estado()
        margen = timedelta(days=1)
        desde = datetime.fromisoformat(str(datos.get("desde"))) - margen
        hasta = datetime.fromisoformat(str(datos.get("hasta"))) + margen
        tratos = self.mt5.history_deals_get(desde, hasta)
        if tratos is None:
            raise RuntimeError(f"MT5 no devolvió el historial: {self.mt5.last_error()}")
        costos: dict[str, float] = {}
        for t in tratos:
            if t.position_id:
                clave = str(t.position_id)
                costos[clave] = round(costos.get(clave, 0.0) + t.commission + t.swap + t.fee, 2)
        return {"costos": costos}

    def resultados(self, datos: dict[str, Any]) -> dict[str, Any]:
        """Lo que hizo cada bot en esta cuenta, separado por número mágico.

        Se agrupa por posición y no por trato: si la persona cierra a mano la
        operación de un bot, el trato de salida no lleva el número del bot.
        """
        estado = self.estado()
        tratos = self.mt5.history_deals_get(datetime(2000, 1, 1), datetime.now() + timedelta(days=2))
        abiertas = self.mt5.positions_get()
        if tratos is None or abiertas is None:
            raise RuntimeError(f"MT5 no devolvió el historial: {self.mt5.last_error()}")
        en_curso = {p.ticket for p in abiertas}
        de_quien = {t.position_id: t.magic for t in tratos if t.entry == 0 and t.position_id}
        netos: dict[int, float] = {}
        cierre: dict[int, int] = {}
        for t in tratos:
            if t.position_id in de_quien and t.position_id not in en_curso:
                netos[t.position_id] = netos.get(t.position_id, 0.0) + t.profit + t.commission + t.swap + t.fee
                cierre[t.position_id] = max(cierre.get(t.position_id, 0), t.time_msc)
        salida: dict[str, Any] = {}
        for magico in datos.get("magicos") or []:
            propias = sorted((p for p in netos if de_quien[p] == magico), key=cierre.__getitem__)
            acumulado = pico = caida = 0.0
            for p in propias:
                acumulado += netos[p]
                pico = max(pico, acumulado)
                caida = max(caida, pico - acumulado)
            suyas = [p for p in abiertas if p.magic == magico]
            salida[str(magico)] = {
                "neta": round(acumulado, 2),
                "operaciones": len(propias),
                "ganadoras": sum(1 for p in propias if netos[p] > 0),
                "drawdown": round(caida, 2),
                "abiertas": len(suyas),
                "flotante": round(sum(p.profit + p.swap for p in suyas), 2),
            }
            # Con `detalle` (lo pide el corte por desvío): cada operación cerrada,
            # en orden, como [posición, neto]. Sin pedirlo la respuesta no cambia.
            if datos.get("detalle"):
                salida[str(magico)]["detalle"] = [[int(p), round(netos[p], 2)] for p in propias[-500:]]
        return {"cuenta": str(estado["cuentaActiva"]), "resultados": salida}

    def riesgo(self, datos: dict[str, Any]) -> dict[str, Any]:
        """Lo que hace falta para hacer cumplir los límites de una estrategia.

        Saldo, equity, resultado y operaciones del día del bróker, y el precio y
        el valor del punto del símbolo. "Hoy" es el día del servidor: se corta
        con la hora del último tick, que MT5 da en hora del servidor, igual que
        la de los tratos. Así no importa la zona horaria de la PC.
        """
        estado = self.estado()
        cuenta = self.mt5.account_info()
        pedido = str(datos.get("simbolo", "") or "").strip()
        simbolo = self.simbolo({"simbolo": pedido}) if pedido else None
        tick = self.mt5.symbol_info_tick(simbolo["simbolo"]) if simbolo else None
        if simbolo and tick is None:
            raise RuntimeError(f"No pude obtener el precio actual de {simbolo['simbolo']}.")
        # Sin símbolo (el guardián mira la cuenta entera) la hora del servidor
        # sale de la información del terminal.
        ahora_servidor = int(getattr(tick, "time", 0) or 0) if tick else self._hora_servidor()
        inicio_dia = ahora_servidor - ahora_servidor % 86_400
        tratos = self.mt5.history_deals_get(datetime.now() - timedelta(days=3), datetime.now() + timedelta(days=2))
        abiertas = self.mt5.positions_get()
        if tratos is None or abiertas is None:
            raise RuntimeError(f"MT5 no devolvió el historial: {self.mt5.last_error()}")
        de_hoy = [t for t in tratos if int(t.time) >= inicio_dia]
        # entry 0 es entrada; 1, 2 y 3 son salida, reversa y cierre por opuesta.
        cerrado_hoy = sum(t.profit + t.commission + t.swap + t.fee for t in de_hoy if t.entry != 0)
        # La comisión de entrada también es plata del día, aunque la posición siga abierta.
        cerrado_hoy += sum(t.commission + t.fee for t in de_hoy if t.entry == 0)
        return {
            "cuenta": estado["cuentaActiva"],
            "demo": estado["demo"],
            "moneda": estado["moneda"],
            "balance": float(cuenta.balance),
            "equity": float(cuenta.equity),
            "resultadoCerradoHoy": round(cerrado_hoy, 2),
            "operacionesHoy": sum(1 for t in de_hoy if t.entry == 0),
            "posicionesAbiertas": len(abiertas),
            "posiciones": [
                {
                    "ticket": int(p.ticket),
                    "simbolo": str(getattr(p, "symbol", "")),
                    "magico": int(getattr(p, "magic", 0) or 0),
                    "volumen": float(getattr(p, "volume", 0) or 0),
                    "flotante": round(float(getattr(p, "profit", 0) or 0) + float(getattr(p, "swap", 0) or 0), 2),
                    # 0 = sin SL o sin TP en el broker: el guardian lo avisa.
                    "sl": float(getattr(p, "sl", 0) or 0),
                    "tp": float(getattr(p, "tp", 0) or 0),
                    # Para el supervisor de riesgo: cuanto se pierde si salta el stop.
                    "precioApertura": float(getattr(p, "price_open", 0) or 0),
                    "lado": "compra" if int(getattr(p, "type", 0) or 0) == 0 else "venta",
                }
                for p in abiertas
            ],
            "horaServidor": ahora_servidor,
            "diaServidor": datetime.fromtimestamp(inicio_dia, timezone.utc).strftime("%Y-%m-%d"),
            "simbolo": simbolo,
            "bid": float(tick.bid) if tick else None,
            "ask": float(tick.ask) if tick else None,
        }

    def _hora_servidor(self) -> int:
        """La hora del servidor del bróker, en segundos, sin depender de un símbolo."""
        for nombre in ("EURUSD", "US30", "XAUUSD"):
            tick = self.mt5.symbol_info_tick(nombre)
            if tick is not None and getattr(tick, "time", 0):
                return int(tick.time)
        for simbolo in self.mt5.symbols_get() or ():
            if getattr(simbolo, "visible", False):
                tick = self.mt5.symbol_info_tick(simbolo.name)
                if tick is not None and getattr(tick, "time", 0):
                    return int(tick.time)
        raise RuntimeError("No pude saber la hora del servidor: no hay ningún símbolo con precio.")

    def enviar(self, datos: dict[str, Any]) -> dict[str, Any]:
        estado = self.estado()
        self._exigir_permiso_operar(estado, datos)
        pedido = self._pedido(datos)
        resultado = self._mandar_con_llenado(pedido)
        if resultado is None:
            raise RuntimeError(f"MT5 no pudo enviar la orden: {self.mt5.last_error()}")
        return {"pedido": pedido, "resultado": serializar(resultado)}

    def cerrar(self, datos: dict[str, Any]) -> dict[str, Any]:
        estado = self.estado()
        self._exigir_permiso_operar(estado, datos)
        ticket = self._posicion_requerida(datos)
        posiciones = self.mt5.positions_get(ticket=ticket)
        if not posiciones:
            raise ValueError(f"La posición {ticket} no está abierta en este terminal.")
        posicion = posiciones[0]
        compra = posicion.type == self.mt5.POSITION_TYPE_BUY
        simbolo = str(posicion.symbol)
        tick = self.mt5.symbol_info_tick(simbolo)
        if tick is None:
            raise RuntimeError(f"No pude obtener el precio actual de {simbolo}.")
        pedido: dict[str, Any] = {
            # Cerrar es operar al revés sobre la misma posición.
            "action": self.mt5.TRADE_ACTION_DEAL,
            "symbol": simbolo,
            "volume": float(datos.get("cantidad") or posicion.volume),
            "type": self.mt5.ORDER_TYPE_SELL if compra else self.mt5.ORDER_TYPE_BUY,
            "price": tick.bid if compra else tick.ask,
            "position": ticket,
            "deviation": 20,
            "magic": 8142026,
            "comment": "Quantum Trader beta",
            "type_time": self.mt5.ORDER_TIME_GTC,
            "type_filling": self.mt5.ORDER_FILLING_RETURN,
        }
        resultado = self._mandar_con_llenado(pedido)
        if resultado is None:
            raise RuntimeError(f"MT5 no pudo cerrar la posición: {self.mt5.last_error()}")
        return {"pedido": pedido, "resultado": serializar(resultado)}

    def modificar(self, datos: dict[str, Any]) -> dict[str, Any]:
        estado = self.estado()
        self._exigir_permiso_operar(estado, datos)
        ticket = self._posicion_requerida(datos)
        simbolo = self._nombre_exacto(str(datos.get("simbolo", "")).strip())
        if not simbolo:
            raise ValueError("Falta el símbolo de la posición a mover.")
        pedido: dict[str, Any] = {
            "action": self.mt5.TRADE_ACTION_SLTP,
            "symbol": simbolo,
            "position": ticket,
        }
        for clave in ("sl", "tp"):
            if clave in datos:
                # MT5 entiende 0 como "sin stop loss" ni "sin take profit".
                pedido[clave] = 0.0 if datos[clave] in (None, "", 0) else float(datos[clave])
        if len(pedido) == 3:
            raise ValueError("Falta el stop loss o el take profit a mover.")
        resultado = self.mt5.order_send(pedido)
        if resultado is None:
            raise RuntimeError(f"MT5 no pudo mover la posición: {self.mt5.last_error()}")
        return {"pedido": pedido, "resultado": serializar(resultado)}

    # TRADE_RETCODE_INVALID_FILL: el bróker no acepta ese modo de llenado y la
    # orden NO se ejecutó, así que reintentar con otro no la duplica.
    RETCODE_LLENADO_INVALIDO = 10030

    def _mandar_con_llenado(self, pedido: dict[str, Any], mandar: Any = None) -> Any:
        """Manda con RETURN, como siempre; si el bróker no lo acepta, con el que acepte.

        Deriv y otros brókers con ejecución de mercado sólo aceptan FOK o IOC.
        Se mira `filling_mode` del símbolo (1 = FOK, 2 = IOC).
        """
        # La vista previa usa lo mismo con order_check, que valida y no opera.
        mandar = mandar or self.mt5.order_send
        resultado = mandar(pedido)
        if resultado is None or getattr(resultado, "retcode", None) != self.RETCODE_LLENADO_INVALIDO:
            return resultado
        info = self.mt5.symbol_info(pedido["symbol"])
        modos = int(getattr(info, "filling_mode", 0) or 0)
        for bandera, nombre in ((1, "ORDER_FILLING_FOK"), (2, "ORDER_FILLING_IOC")):
            if modos & bandera and hasattr(self.mt5, nombre):
                pedido["type_filling"] = getattr(self.mt5, nombre)
                resultado = mandar(pedido)
                if resultado is None or getattr(resultado, "retcode", None) != self.RETCODE_LLENADO_INVALIDO:
                    return resultado
        return resultado

    def autorizaciones(self) -> dict[str, Any]:
        """Las cuentas con dinero real que ya quedaron autorizadas en este equipo.

        El panel lee esto en vez de llevar su propia copia: si no, puede decir
        "autorizada" una cuenta que el puente no va a dejar operar.
        """
        return {
            "cuentas": [
                {"login": login, **datos}
                for login, datos in sorted(self._leer_autorizaciones().items())
            ]
        }

    def autorizar(self, datos: dict[str, Any]) -> dict[str, Any]:
        estado = self.estado()
        login = str(datos.get("login") or estado["cuentaActiva"]).strip()
        if login != str(estado["cuentaActiva"]):
            raise ValueError(
                f"La cuenta {login} no es la que está abierta en este terminal "
                f"({estado['cuentaActiva']})."
            )
        autorizaciones = self._leer_autorizaciones()
        autorizaciones[login] = {
            "servidor": str(datos.get("servidor") or estado["servidor"]),
            "autorizadaEn": datetime.now().isoformat(timespec="seconds"),
        }
        self._escribir_autorizaciones(autorizaciones)
        return {"autorizada": True, "cuenta": login, "demo": bool(estado["demo"])}

    def revocar(self, datos: dict[str, Any]) -> dict[str, Any]:
        login = str(datos.get("login", "")).strip()
        autorizaciones = self._leer_autorizaciones()
        autorizaciones.pop(login, None)
        self._escribir_autorizaciones(autorizaciones)
        return {"autorizada": False, "cuenta": login}

    def _exigir_permiso_operar(self, estado: dict[str, Any], datos: dict[str, Any]) -> None:
        if datos.get("confirmacionUsuario") is not True:
            raise PermissionError("Falta la confirmación expresa del usuario.")
        if estado["demo"]:
            return
        login = str(estado["cuentaActiva"])
        if login not in self._leer_autorizaciones():
            raise PermissionError(
                f"La cuenta {login} tiene dinero real y todavía no la autorizaste. "
                "Se hace una vez desde el panel, y queda registrada."
            )

    def _posicion_requerida(self, datos: dict[str, Any]) -> int:
        ticket = datos.get("positionId")
        if ticket in (None, "", 0, "0"):
            raise ValueError("Falta el identificador de la posición.")
        return int(ticket)

    def _leer_autorizaciones(self) -> dict[str, Any]:
        try:
            with open(self.ruta_autorizaciones, "r", encoding="utf-8") as archivo:
                datos = json.load(archivo)
            return datos if isinstance(datos, dict) else {}
        except (OSError, json.JSONDecodeError):
            return {}

    def _escribir_autorizaciones(self, autorizaciones: dict[str, Any]) -> None:
        carpeta = os.path.dirname(self.ruta_autorizaciones)
        if carpeta:
            os.makedirs(carpeta, exist_ok=True)
        with open(self.ruta_autorizaciones, "w", encoding="utf-8") as archivo:
            json.dump(autorizaciones, archivo, ensure_ascii=False, indent=2)

    def _nombre_exacto(self, pedido: str) -> str:
        """El nombre tal como lo tiene el bróker, sin importar mayúsculas.

        Los sintéticos de Deriv se llaman "Volatility 75 Index": pasarlo a
        mayúsculas, como se hacía, lo dejaba sin encontrar.
        """
        listar = getattr(self.mt5, "symbols_get", None)
        for simbolo in (listar() if listar else None) or ():
            if str(simbolo.name).lower() == pedido.lower():
                return str(simbolo.name)
        # Sin lista del bróker: como antes, en mayúsculas si así existe.
        if self.mt5.symbol_info(pedido.upper()) is not None:
            return pedido.upper()
        return pedido

    def _pedido(self, datos: dict[str, Any]) -> dict[str, Any]:
        simbolo = self._nombre_exacto(str(datos.get("simbolo", "")).strip())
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
        # SL y TP siempre puestos en el broker desde el envio (20/12/2026): si se
        # corta internet o se cuelga la PC, la posicion queda protegida igual.
        sl = float(datos.get("stopLoss") or 0)
        tp = float(datos.get("takeProfit") or 0)
        if sl <= 0 or tp <= 0:
            raise ValueError("Ninguna orden sale sin stop loss y take profit puestos en el bróker.")
        if (compra and not sl < precio < tp) or (not compra and not tp < precio < sl):
            raise ValueError("El stop loss y el take profit quedan del lado equivocado del precio.")
        pedido["sl"] = sl
        pedido["tp"] = tp
        return pedido


def crear_manejador(adaptador: AdaptadorMt5, token: str):
    class Manejador(BaseHTTPRequestHandler):
        server_version = "QuantumMt5/0.1"

        def do_GET(self) -> None:  # noqa: N802
            if self.headers.get("Authorization") != f"Bearer {token}":
                self._responder(401, {"error": "Canal local no autorizado."})
                return
            if self.path not in {"/health", "/autorizaciones"}:
                self._responder(404, {"error": "Ruta inexistente."})
                return
            if self.path == "/autorizaciones":
                self._ejecutar(adaptador.autorizaciones)
            else:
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
            elif self.path == "/costos":
                self._ejecutar(lambda: adaptador.costos(datos))
            elif self.path == "/resultados":
                self._ejecutar(lambda: adaptador.resultados(datos))
            elif self.path == "/simbolo":
                self._ejecutar(lambda: adaptador.simbolo(datos))
            elif self.path == "/riesgo":
                self._ejecutar(lambda: adaptador.riesgo(datos))
            elif self.path == "/order":
                self._ejecutar(lambda: adaptador.enviar(datos))
            elif self.path == "/close":
                self._ejecutar(lambda: adaptador.cerrar(datos))
            elif self.path == "/modify":
                self._ejecutar(lambda: adaptador.modificar(datos))
            elif self.path == "/autorizar":
                self._ejecutar(lambda: adaptador.autorizar(datos))
            elif self.path == "/revocar":
                self._ejecutar(lambda: adaptador.revocar(datos))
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
