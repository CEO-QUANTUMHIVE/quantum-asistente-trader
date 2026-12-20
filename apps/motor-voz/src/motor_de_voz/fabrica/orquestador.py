"""Que EA va en que cuenta, con que limites: varios activos y horarios a la vez.

El orquestador no manda ordenes ni pone EAs: arma un plan que ejecuta la app
(`trader_operar_ea`, `trader_detener_ea`, `trader_guardar_estrategia`), que ya
tiene el cartel de Windows, los limites por estrategia y el guardian de cuenta.

Reglas:
- sombra: no lleva EA. La sombra se calcula en Python con velas nuevas
  (`circuito.revisar_sombra`). Cero riesgo y cero espacio en MT5.
- demo: EA en la cuenta demo, generado con InpSoloDemo=true.
- real: EA en la cuenta real, InpSoloDemo=false y atado a ESA cuenta.
- esperando_ok_real: sigue en demo hasta el ok.
- El EA filtra su horario solo (InpHoraDesde/Hasta): puede quedar puesto todo
  el dia; no hace falta prenderlo y apagarlo por hora.
- Topes por cuenta: cuantos EAs a la vez y cuantos por activo. Si sobran, van
  primero los de mejor t en datos no vistos; el resto espera.
- Lo que bajo de etapa o se descarto y tiene EA puesto: se saca.

LIMITE CONOCIDO (TRASPASO.md): hoy la app abre UN bot por MetaTrader con
[StartUp]. Hasta que la PC resuelva varios bots en un terminal, el plan puede
pedir mas EAs de los que la app puede poner; el plan lo avisa.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from motor_de_voz.fabrica.registro import DEMO, ESPERANDO_OK_REAL, REAL, SOMBRA


@dataclass(frozen=True)
class Topes:
    max_eas_demo: int = 6
    max_eas_real: int = 3
    max_por_activo: int = 2
    eas_por_terminal_soportados: int = 1  # sube cuando la app pueda poner varios


def _cuenta_destino(c: dict[str, Any]) -> str | None:
    if c["etapa"] in (DEMO, ESPERANDO_OK_REAL):
        return "demo"
    if c["etapa"] == REAL:
        return "real"
    return None


def _fuerza(c: dict[str, Any]) -> float:
    for paso in reversed(c.get("historial") or []):
        t = (paso.get("datos") or {}).get("t")
        if t is not None:
            return float(t)
    return 0.0


def limites_para(c: dict[str, Any]) -> dict[str, Any]:
    """Los limites de la estrategia, en el formato de `limites-estrategia.ts`.

    Salen de la estrategia (resumen de YouTube o lo que fijo Sergio para la de
    la IA), no del codigo. Lo que la estrategia no dice, no se pone: el
    guardian de cuenta sigue cuidando la cuenta entera.
    """
    e, riesgo = c["especificacion"], c.get("riesgo") or {}
    limites: dict[str, Any] = {"stopLossObligatorio": True, "loteMaximo": e["lote"]}
    if e.get("tp_puntos") and e.get("stop_puntos"):
        limites["ratioMinimo"] = round(e["tp_puntos"] / e["stop_puntos"], 2)
    if riesgo.get("riesgo_pct"):
        limites["riesgoPorOperacionPct"] = riesgo["riesgo_pct"]
    if riesgo.get("perdida_diaria_pct"):
        limites["perdidaDiariaMaxPct"] = riesgo["perdida_diaria_pct"]
    if riesgo.get("operaciones_max_dia"):
        limites["operacionesMaxDia"] = int(riesgo["operaciones_max_dia"])
    if riesgo.get("lote_maximo"):
        limites["loteMaximo"] = min(e["lote"], riesgo["lote_maximo"])
    if e.get("hora_desde", -1) >= 0:
        # Sin zona: la hora del servidor de MT5 es la que usan el EA y el backtest.
        limites["horario"] = [{"desde": f"{e['hora_desde']:02d}:00", "hasta": f"{e['hora_hasta'] % 24:02d}:00"}]
    return {"activos": [e["simbolo"]], "limites": limites, "porActivo": []}


def planificar(candidatas: list[dict[str, Any]], puestos: dict[str, str], topes: Topes | None = None) -> dict[str, Any]:
    """`puestos`: nombre del EA -> "demo" | "real", los que la app tiene puestos ahora."""
    t = topes or Topes()
    por_cuenta: dict[str, list[dict[str, Any]]] = {"demo": [], "real": []}
    for c in candidatas:
        destino = _cuenta_destino(c)
        if destino:
            por_cuenta[destino].append(c)
    elegidos: dict[str, str] = {}
    esperan: list[dict[str, str]] = []
    for cuenta, tope in (("real", t.max_eas_real), ("demo", t.max_eas_demo)):
        por_activo: dict[str, int] = {}
        for c in sorted(por_cuenta[cuenta], key=_fuerza, reverse=True):
            activo = c["especificacion"]["simbolo"].upper()
            if sum(1 for v in elegidos.values() if v == cuenta) >= tope:
                esperan.append({"nombre": c["nombre"], "motivo": f"tope de {tope} EAs en {cuenta}"})
            elif por_activo.get(activo, 0) >= t.max_por_activo:
                esperan.append({"nombre": c["nombre"], "motivo": f"tope de {t.max_por_activo} EAs en {activo}"})
            else:
                elegidos[c["nombre"]] = cuenta
                por_activo[activo] = por_activo.get(activo, 0) + 1
    acciones: list[dict[str, Any]] = []
    for nombre, cuenta in puestos.items():
        if elegidos.get(nombre) != cuenta:
            acciones.append({"accion": "detener", "nombre": nombre, "cuenta": cuenta})
    por_nombre = {c["nombre"]: c for c in candidatas}
    for nombre, cuenta in elegidos.items():
        if puestos.get(nombre) != cuenta:
            c = por_nombre[nombre]
            acciones.append({
                "accion": "poner",
                "nombre": nombre,
                "cuenta": cuenta,
                "solo_demo": cuenta == "demo",
                "limites": limites_para(c),
            })
    avisos = []
    for cuenta in ("demo", "real"):
        n = sum(1 for v in elegidos.values() if v == cuenta)
        if n > t.eas_por_terminal_soportados:
            avisos.append(
                f"{cuenta}: el plan pide {n} EAs y hoy la app pone {t.eas_por_terminal_soportados} por MetaTrader"
            )
    sombra = [c["nombre"] for c in candidatas if c["etapa"] == SOMBRA]
    return {"acciones": acciones, "puestos_despues": elegidos, "esperan": esperan,
            "en_sombra": sombra, "avisos": avisos}
