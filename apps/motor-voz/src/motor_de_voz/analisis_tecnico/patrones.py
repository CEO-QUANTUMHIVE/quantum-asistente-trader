"""Patrones de velas deterministas. Devuelve hechos, no recomendaciones."""

from __future__ import annotations


def _cuerpo(vela: dict[str, float]) -> float:
    return abs(vela["close"] - vela["open"])


def _rango(vela: dict[str, float]) -> float:
    return vela["high"] - vela["low"]


def _alcista(vela: dict[str, float]) -> bool:
    return vela["close"] > vela["open"]


def detectar_patrones(velas: list[dict[str, float]]) -> list[dict[str, object]]:
    if not velas:
        return []
    actual = velas[-1]
    rango = _rango(actual)
    if rango <= 0:
        return []
    cuerpo = _cuerpo(actual)
    mecha_superior = actual["high"] - max(actual["open"], actual["close"])
    mecha_inferior = min(actual["open"], actual["close"]) - actual["low"]
    encontrados: list[dict[str, object]] = []

    def agregar(nombre: str, sesgo: str, **datos: object) -> None:
        encontrados.append({"nombre": nombre, "sesgo": sesgo, **datos})

    if cuerpo / rango <= 0.1:
        agregar("doji", "neutral", cuerpo_relativo=cuerpo / rango)
    if mecha_inferior >= max(cuerpo * 2, rango * 0.5) and mecha_superior <= rango * 0.2:
        agregar("hammer", "alcista")
    if mecha_superior >= max(cuerpo * 2, rango * 0.5) and mecha_inferior <= rango * 0.2:
        agregar("shooting_star", "bajista")

    if len(velas) >= 2:
        previa = velas[-2]
        if _alcista(actual) and not _alcista(previa) and actual["open"] <= previa["close"] and actual["close"] >= previa["open"]:
            agregar("bullish_engulfing", "alcista")
        if not _alcista(actual) and _alcista(previa) and actual["open"] >= previa["close"] and actual["close"] <= previa["open"]:
            agregar("bearish_engulfing", "bajista")
        if actual["high"] < previa["high"] and actual["low"] > previa["low"]:
            agregar("inside_bar", "neutral")
        if actual["high"] > previa["high"] and actual["low"] < previa["low"]:
            agregar("outside_bar", "neutral")

    if len(velas) >= 3:
        primera, segunda, tercera = velas[-3:]
        cuerpo_primero, cuerpo_segundo = _cuerpo(primera), _cuerpo(segunda)
        mitad_primera = (primera["open"] + primera["close"]) / 2
        if not _alcista(primera) and cuerpo_segundo <= cuerpo_primero * 0.4 and _alcista(tercera) and tercera["close"] > mitad_primera:
            agregar("morning_star", "alcista")
        if _alcista(primera) and cuerpo_segundo <= cuerpo_primero * 0.4 and not _alcista(tercera) and tercera["close"] < mitad_primera:
            agregar("evening_star", "bajista")

    if len(velas) >= 4:
        ultimas = velas[-4:]
        if all(ultimas[i]["high"] > ultimas[i - 1]["high"] and ultimas[i]["low"] > ultimas[i - 1]["low"] for i in range(1, 4)):
            agregar("higher_highs_higher_lows", "alcista")
        if all(ultimas[i]["high"] < ultimas[i - 1]["high"] and ultimas[i]["low"] < ultimas[i - 1]["low"] for i in range(1, 4)):
            agregar("lower_highs_lower_lows", "bajista")

    return encontrados
