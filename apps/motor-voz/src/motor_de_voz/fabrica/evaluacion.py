"""El filtro: costos reales, datos que la IA no vio y correccion por pruebas multiples.

Como se parten las velas (de la mas vieja a la mas nueva):

    | entrenamiento (60 %) | no visto 1 | no visto 2 | no visto 3 | no visto 4 |

- La IA ve SOLO los numeros del entrenamiento: con eso propone y corrige.
- Si el entrenamiento no gana, la estrategia se descarta sin mirar lo no visto:
  asi lo no visto se gasta solo en las que valen la pena.
- Lo no visto se juzga con una prueba t de la ganancia media por operacion,
  en multiplos del riesgo (R), contra una exigencia corregida por Bonferroni:
  0,05 dividido la cantidad de estrategias que ya miraron lo no visto. Con 100
  pruebas hace falta p < 0,0005. Es duro a proposito: con muchas pruebas, alguna
  "gana" por azar, y eso es justo lo que paso con los EAs del 19/12 (p de 12 a 30 %).
- Ademas: varios tramos no vistos tienen que ganar (no una racha), el factor de
  beneficio tiene que pasar un minimo y cada operacion tiene que ganar al menos
  dos veces lo que cuesta (en real el spread se abre).
- Se informa tambien el Sharpe deflactado (Bailey y Lopez de Prado, 2014) como
  segunda opinion; no decide.

Limites que hay que decir: Bonferroni acumulado en el tiempo es una aproximacion
(las primeras estrategias se juzgaron con menos pruebas encima); el backtest es
sobre velas, sin ticks, y por eso despues viene el probador de MT5 con el spread
y la comision del broker.
"""

from __future__ import annotations

import math
import statistics
from collections.abc import Sequence
from dataclasses import asdict, dataclass, field
from typing import Any

from motor_de_voz.bots import backtest
from motor_de_voz.bots.especificacion import Especificacion
from motor_de_voz.bots.senales import Vela
from motor_de_voz.evaluar_backtest import probabilidad_azar

ALFA = 0.05


@dataclass(frozen=True)
class Costos:
    """Lo que cuesta cada operacion, en puntos del simbolo.

    spread: se paga al entrar la compra y al salir la venta (como el backtest).
    comision y deslizamiento: se restan de cada operacion, ida y vuelta.
    """

    spread_puntos: float
    comision_puntos: float = 0.0
    deslizamiento_puntos: float = 0.0

    @property
    def por_operacion(self) -> float:
        return self.spread_puntos + self.comision_puntos + self.deslizamiento_puntos


@dataclass(frozen=True)
class Criterios:
    fraccion_entrenamiento: float = 0.6
    tramos_no_vistos: int = 4
    # entrenamiento: si no pasa esto, ni se mira lo no visto
    min_operaciones_entrenamiento: int = 30
    min_factor_entrenamiento: float = 1.1
    # no visto
    min_operaciones_no_vistas: int = 50
    min_factor_no_visto: float = 1.2
    min_tramos_ganadores: int = 3
    min_costos_por_operacion: float = 2.0  # gana al menos 2 veces lo que cuesta
    max_caida_r: float = 15.0  # peor caida en multiplos del riesgo
    alfa: float = ALFA


@dataclass
class Tramo:
    operaciones: int
    r_neto: float
    media_r: float | None
    factor_beneficio: float | None
    acierto: float | None
    caida_max_r: float
    puntos_netos: float
    media_puntos: float | None


@dataclass
class Resultado:
    pasa: bool
    etapa: str  # "entrenamiento" o "no_visto": hasta donde llego
    motivos: list[str]
    entrenamiento: Tramo
    no_visto: Tramo | None = None
    tramos: list[Tramo] = field(default_factory=list)
    t: float | None = None
    p: float | None = None
    p_azar_bootstrap: float | None = None
    alfa_corregido: float | None = None
    pruebas: int | None = None
    sharpe_deflactado: float | None = None
    advertencias: list[str] = field(default_factory=list)

    def como_dict(self) -> dict[str, Any]:
        return asdict(self)

    def para_la_ia(self) -> dict[str, Any]:
        """Lo unico que la IA puede ver: el entrenamiento y si se descarto ahi."""
        return {
            "entrenamiento": asdict(self.entrenamiento),
            "descartada_en_entrenamiento": self.etapa == "entrenamiento" and not self.pasa,
        }


def _cdf_normal(x: float) -> float:
    return 0.5 * math.erfc(-x / math.sqrt(2))


def _inversa_normal(p: float) -> float:
    """Cuantil de la normal estandar (Acklam), suficiente para el Sharpe deflactado."""
    if not 0 < p < 1:
        raise ValueError("p fuera de (0, 1)")
    a = (-3.969683028665376e01, 2.209460984245205e02, -2.759285104469687e02,
         1.383577518672690e02, -3.066479806614716e01, 2.506628277459239e00)
    b = (-5.447609879822406e01, 1.615858368580409e02, -1.556989798598866e02,
         6.680131188771972e01, -1.328068155288572e01)
    c = (-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e00,
         -2.549732539343734e00, 4.374664141464968e00, 2.938163982698783e00)
    d = (7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e00, 3.754408661907416e00)
    bajo = 0.02425
    if p < bajo:
        q = math.sqrt(-2 * math.log(p))
        return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / (
            (((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    if p > 1 - bajo:
        return -_inversa_normal(1 - p)
    q = p - 0.5
    r = q * q
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (
        ((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)


def prueba_t(valores: Sequence[float]) -> tuple[float, float]:
    """t y p de una cola (la media es mayor que cero). Aproximacion normal: con
    50 operaciones o mas la diferencia con la t de Student es chica."""
    n = len(valores)
    if n < 2:
        return 0.0, 1.0
    desvio = statistics.stdev(valores)
    if desvio == 0:
        return (math.inf, 0.0) if statistics.fmean(valores) > 0 else (0.0, 1.0)
    t = statistics.fmean(valores) / (desvio / math.sqrt(n))
    return t, 1 - _cdf_normal(t)


def sharpe_deflactado(valores: Sequence[float], pruebas: int) -> float | None:
    """Probabilidad de que el Sharpe por operacion sea real despues de `pruebas` intentos.

    Sharpe esperado del mejor de N estrategias sin ventaja, con la varianza de
    los Sharpe aproximada por 1/(n-1) (simplificacion: no hay registro de los
    Sharpe de todas las pruebas). Mayor a 0,95: buena senal.
    """
    n = len(valores)
    if n < 10 or pruebas < 1:
        return None
    desvio = statistics.stdev(valores)
    if desvio == 0:
        return None
    sr = statistics.fmean(valores) / desvio
    m = statistics.fmean(valores)
    asimetria = sum((x - m) ** 3 for x in valores) / n / desvio**3
    curtosis = sum((x - m) ** 4 for x in valores) / n / desvio**4
    var_sr = 1 / (n - 1)
    euler = 0.5772156649
    if pruebas == 1:
        sr0 = 0.0
    else:
        sr0 = math.sqrt(var_sr) * (
            (1 - euler) * _inversa_normal(1 - 1 / pruebas)
            + euler * _inversa_normal(1 - 1 / (pruebas * math.e))
        )
    denominador = 1 - asimetria * sr + (curtosis - 1) / 4 * sr**2
    if denominador <= 0:
        return None
    z = (sr - sr0) * math.sqrt(n - 1) / math.sqrt(denominador)
    return round(_cdf_normal(z), 4)


def _tramo(e: Especificacion, puntos: list[float]) -> Tramo:
    rs = [p / e.stop_puntos for p in puntos]
    ganado = sum(x for x in puntos if x > 0)
    perdido = -sum(x for x in puntos if x < 0)
    acumulado = pico = caida = 0.0
    for r in rs:
        acumulado += r
        pico = max(pico, acumulado)
        caida = max(caida, pico - acumulado)
    n = len(puntos)
    return Tramo(
        operaciones=n,
        r_neto=round(sum(rs), 3),
        media_r=round(statistics.fmean(rs), 4) if n else None,
        factor_beneficio=round(ganado / perdido, 3) if perdido else None,
        acierto=round(sum(1 for x in puntos if x > 0) / n, 4) if n else None,
        caida_max_r=round(caida, 3),
        puntos_netos=round(sum(puntos), 2),
        media_puntos=round(sum(puntos) / n, 2) if n else None,
    )


def operaciones_netas(
    e: Especificacion, velas: Sequence[Vela], punto: float, costos: Costos
) -> tuple[list[float], list[int], int]:
    """Puntos netos por operacion (con spread, comision y deslizamiento), el
    indice de la vela de entrada de cada una y cuantas fueron ambiguas."""
    indices: list[int] = []
    ops, ambiguas = backtest.simular(e, velas, punto, costos.spread_puntos, indices)
    extra = costos.comision_puntos + costos.deslizamiento_puntos
    return [o.puntos - extra for o in ops], indices, ambiguas


def evaluar(
    e: Especificacion,
    velas: Sequence[Vela],
    punto: float,
    costos: Costos,
    pruebas_previas: int,
    criterios: Criterios | None = None,
) -> Resultado:
    """Juzga una estrategia. `pruebas_previas`: cuantas ya miraron lo no visto
    (todas, de cualquier origen). Si esta tambien lo mira, cuenta como una mas."""
    c = criterios or Criterios()
    if punto <= 0:
        raise ValueError("punto tiene que ser mayor que 0 (SYMBOL_POINT de MT5).")
    if costos.spread_puntos <= 0:
        raise ValueError("spread_puntos tiene que ser el spread real (mayor que 0): sin costos todo gana.")
    puntos, indices, ambiguas = operaciones_netas(e, velas, punto, costos)
    corte = int(len(velas) * c.fraccion_entrenamiento)
    adentro = [p for p, i in zip(puntos, indices) if i < corte]
    afuera = [(p, i) for p, i in zip(puntos, indices) if i >= corte]
    advertencias = []
    if ambiguas:
        advertencias.append(f"{ambiguas} operaciones tocaron SL y TP en la misma vela: se conto SL.")

    entrenamiento = _tramo(e, adentro)
    motivos = []
    if entrenamiento.operaciones < c.min_operaciones_entrenamiento:
        motivos.append(
            f"entrenamiento: {entrenamiento.operaciones} operaciones, hacen falta {c.min_operaciones_entrenamiento}"
        )
    if entrenamiento.r_neto <= 0:
        motivos.append("entrenamiento: pierde con costos")
    elif (entrenamiento.factor_beneficio or 0) < c.min_factor_entrenamiento:
        motivos.append(
            f"entrenamiento: factor de beneficio {entrenamiento.factor_beneficio} < {c.min_factor_entrenamiento}"
        )
    if motivos:
        return Resultado(False, "entrenamiento", motivos, entrenamiento, advertencias=advertencias)

    pruebas = pruebas_previas + 1
    alfa = c.alfa / pruebas
    rs = [p / e.stop_puntos for p, _ in afuera]
    no_visto = _tramo(e, [p for p, _ in afuera])
    largo = max(1, (len(velas) - corte) // c.tramos_no_vistos)
    tramos = []
    for k in range(c.tramos_no_vistos):
        desde = corte + k * largo
        hasta = len(velas) if k == c.tramos_no_vistos - 1 else desde + largo
        tramos.append(_tramo(e, [p for p, i in afuera if desde <= i < hasta]))
    t, p = prueba_t(rs)
    p_boot = probabilidad_azar(rs) if len(rs) > 1 else 1.0
    motivos = []
    if no_visto.operaciones < c.min_operaciones_no_vistas:
        motivos.append(f"no visto: {no_visto.operaciones} operaciones, hacen falta {c.min_operaciones_no_vistas}")
    if p >= alfa:
        motivos.append(
            f"no visto: p={p:.4g}, con {pruebas} pruebas hace falta p<{alfa:.2g} (puede ser azar)"
        )
    if (no_visto.factor_beneficio or 0) < c.min_factor_no_visto:
        motivos.append(f"no visto: factor de beneficio {no_visto.factor_beneficio} < {c.min_factor_no_visto}")
    ganadores = sum(1 for tr in tramos if tr.r_neto > 0)
    if ganadores < c.min_tramos_ganadores:
        motivos.append(f"no visto: gana en {ganadores} de {len(tramos)} tramos, hacen falta {c.min_tramos_ganadores}")
    if no_visto.media_puntos is not None and costos.por_operacion > 0:
        veces = no_visto.media_puntos / costos.por_operacion
        if veces < c.min_costos_por_operacion:
            motivos.append(
                f"no visto: gana {veces:.1f} veces lo que cuesta cada operacion, hacen falta {c.min_costos_por_operacion:g}"
            )
    if no_visto.caida_max_r > c.max_caida_r:
        motivos.append(f"no visto: peor caida {no_visto.caida_max_r:.1f}R > {c.max_caida_r:g}R")
    return Resultado(
        pasa=not motivos,
        etapa="no_visto",
        motivos=motivos,
        entrenamiento=entrenamiento,
        no_visto=no_visto,
        tramos=tramos,
        t=round(t, 3) if math.isfinite(t) else None,
        p=round(p, 6),
        p_azar_bootstrap=round(p_boot, 4),
        alfa_corregido=alfa,
        pruebas=pruebas,
        sharpe_deflactado=sharpe_deflactado(rs, pruebas),
        advertencias=advertencias,
    )


def degradacion(aciertos: int, operaciones: int, acierto_esperado: float) -> float:
    """P de ver tan pocos aciertos (o menos) si la estrategia rinde como en el backtest.

    Con SL y TP fijos cada operacion es casi binaria (gana el TP o pierde el
    SL), asi que el porcentaje de acierto resume el rendimiento sin depender
    del valor del punto ni del lote: sirve igual en puntos (sombra) y en plata
    (demo, real). Binomial exacta, cola izquierda.
    """
    if operaciones <= 0:
        return 1.0
    p = min(max(acierto_esperado, 1e-9), 1 - 1e-9)
    total = 0.0
    for k in range(0, aciertos + 1):
        total += math.comb(operaciones, k) * p**k * (1 - p) ** (operaciones - k)
    return min(1.0, total)
