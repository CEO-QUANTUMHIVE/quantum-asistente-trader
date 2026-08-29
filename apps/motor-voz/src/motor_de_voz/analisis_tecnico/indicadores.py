"""Indicadores adaptados de technical-mcp: listas estándar, cero dependencias."""

from __future__ import annotations

import math


def _periodo(periodo: int) -> None:
    if not isinstance(periodo, int) or periodo < 1:
        raise ValueError("periodo debe ser un entero positivo")


def _mismo_largo(*series: list[float]) -> None:
    if not series or len({len(serie) for serie in series}) != 1:
        raise ValueError("las series OHLC deben tener el mismo largo")


def sma(valores: list[float], periodo: int) -> list[float | None]:
    _periodo(periodo)
    salida: list[float | None] = [None] * len(valores)
    suma = sum(valores[:periodo])
    if len(valores) >= periodo:
        salida[periodo - 1] = suma / periodo
    for indice in range(periodo, len(valores)):
        suma += valores[indice] - valores[indice - periodo]
        salida[indice] = suma / periodo
    return salida


def ema(valores: list[float], periodo: int) -> list[float | None]:
    _periodo(periodo)
    salida: list[float | None] = [None] * len(valores)
    if len(valores) < periodo:
        return salida
    factor = 2 / (periodo + 1)
    salida[periodo - 1] = sum(valores[:periodo]) / periodo
    for indice in range(periodo, len(valores)):
        anterior = salida[indice - 1]
        assert anterior is not None
        salida[indice] = valores[indice] * factor + anterior * (1 - factor)
    return salida


def rsi(cierres: list[float], periodo: int = 14) -> list[float | None]:
    _periodo(periodo)
    salida: list[float | None] = [None] * len(cierres)
    if len(cierres) < periodo + 1:
        return salida
    cambios = [cierres[i] - cierres[i - 1] for i in range(1, periodo + 1)]
    ganancia = sum(max(cambio, 0) for cambio in cambios) / periodo
    perdida = sum(max(-cambio, 0) for cambio in cambios) / periodo

    def valor() -> float:
        return 100.0 if perdida == 0 else 100 - 100 / (1 + ganancia / perdida)

    salida[periodo] = valor()
    for indice in range(periodo + 1, len(cierres)):
        cambio = cierres[indice] - cierres[indice - 1]
        ganancia = (ganancia * (periodo - 1) + max(cambio, 0)) / periodo
        perdida = (perdida * (periodo - 1) + max(-cambio, 0)) / periodo
        salida[indice] = valor()
    return salida


def bollinger(
    cierres: list[float], periodo: int = 20, desviaciones: float = 2.0
) -> dict[str, list[float | None]]:
    _periodo(periodo)
    if desviaciones <= 0:
        raise ValueError("desviaciones debe ser positivo")
    media = sma(cierres, periodo)
    superior: list[float | None] = [None] * len(cierres)
    inferior: list[float | None] = [None] * len(cierres)
    ancho: list[float | None] = [None] * len(cierres)
    for indice in range(periodo - 1, len(cierres)):
        ventana = cierres[indice - periodo + 1 : indice + 1]
        centro = media[indice]
        assert centro is not None
        desvio = math.sqrt(sum((valor - centro) ** 2 for valor in ventana) / periodo)
        superior[indice] = centro + desviaciones * desvio
        inferior[indice] = centro - desviaciones * desvio
        ancho[indice] = 0.0 if centro == 0 else (superior[indice] - inferior[indice]) / centro
    return {"upper": superior, "middle": media, "lower": inferior, "bandwidth": ancho}


def macd(
    cierres: list[float], rapido: int = 12, lento: int = 26, senal: int = 9
) -> dict[str, list[float | None]]:
    if not rapido < lento:
        raise ValueError("rapido debe ser menor que lento")
    ema_rapida, ema_lenta = ema(cierres, rapido), ema(cierres, lento)
    linea: list[float | None] = [None] * len(cierres)
    for indice, (corta, larga) in enumerate(zip(ema_rapida, ema_lenta)):
        if corta is not None and larga is not None:
            linea[indice] = corta - larga
    validos = [(indice, valor) for indice, valor in enumerate(linea) if valor is not None]
    linea_senal: list[float | None] = [None] * len(cierres)
    histograma: list[float | None] = [None] * len(cierres)
    ema_senal = ema([valor for _, valor in validos], senal)
    for posicion, (indice, valor) in enumerate(validos):
        if ema_senal[posicion] is not None:
            linea_senal[indice] = ema_senal[posicion]
            histograma[indice] = valor - ema_senal[posicion]
    return {"macd": linea, "signal": linea_senal, "histogram": histograma}


def atr(
    maximos: list[float], minimos: list[float], cierres: list[float], periodo: int = 14
) -> list[float | None]:
    _periodo(periodo)
    _mismo_largo(maximos, minimos, cierres)
    salida: list[float | None] = [None] * len(cierres)
    if len(cierres) < periodo + 1:
        return salida
    rangos = [
        max(
            maximos[i] - minimos[i],
            abs(maximos[i] - cierres[i - 1]),
            abs(minimos[i] - cierres[i - 1]),
        )
        for i in range(1, len(cierres))
    ]
    valor = sum(rangos[:periodo]) / periodo
    salida[periodo] = valor
    for indice in range(periodo + 1, len(cierres)):
        valor = (valor * (periodo - 1) + rangos[indice - 1]) / periodo
        salida[indice] = valor
    return salida


def donchian(
    maximos: list[float], minimos: list[float], periodo: int = 20
) -> dict[str, list[float | None]]:
    _periodo(periodo)
    _mismo_largo(maximos, minimos)
    superior: list[float | None] = [None] * len(maximos)
    inferior: list[float | None] = [None] * len(maximos)
    medio: list[float | None] = [None] * len(maximos)
    for indice in range(periodo - 1, len(maximos)):
        superior[indice] = max(maximos[indice - periodo + 1 : indice + 1])
        inferior[indice] = min(minimos[indice - periodo + 1 : indice + 1])
        medio[indice] = (superior[indice] + inferior[indice]) / 2
    return {"upper": superior, "lower": inferior, "middle": medio}


def supertrend(
    maximos: list[float], minimos: list[float], cierres: list[float],
    periodo_atr: int = 10, multiplicador: float = 3.0,
) -> dict[str, list[float | int | None]]:
    _mismo_largo(maximos, minimos, cierres)
    rangos = atr(maximos, minimos, cierres, periodo_atr)
    direccion: list[float | int | None] = [None] * len(cierres)
    superior: list[float | int | None] = [None] * len(cierres)
    inferior: list[float | int | None] = [None] * len(cierres)
    previa_superior = previa_inferior = None
    previa_direccion: int | None = None
    for indice in range(1, len(cierres)):
        if rangos[indice] is None:
            continue
        centro = (maximos[indice] + minimos[indice]) / 2
        arriba = centro + multiplicador * rangos[indice]
        abajo = centro - multiplicador * rangos[indice]
        if previa_superior is not None and previa_inferior is not None:
            arriba = min(arriba, previa_superior) if cierres[indice - 1] < previa_superior else arriba
            abajo = max(abajo, previa_inferior) if cierres[indice - 1] > previa_inferior else abajo
        if previa_direccion is None:
            actual = 1 if cierres[indice] > arriba else -1
        elif previa_direccion == 1:
            actual = 1 if cierres[indice] >= abajo else -1
        else:
            actual = -1 if cierres[indice] <= arriba else 1
        superior[indice], inferior[indice], direccion[indice] = arriba, abajo, actual
        previa_superior, previa_inferior, previa_direccion = arriba, abajo, actual
    return {"direction": direccion, "upper": superior, "lower": inferior}
