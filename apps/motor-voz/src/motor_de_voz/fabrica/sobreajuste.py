"""Prueba de sobreajuste: antes de sombra, la regla tiene que aguantar que la muevan.

Dos pruebas, las dos con costos (spread, comision y deslizamiento) y sobre la
misma historia de velas que usa la fabrica (sirve igual para sinteticos de
Deriv, que operan 24/7: no se mira el horario del mercado):

1. Sensibilidad (meseta o pico). Cada parametro de la regla se mueve alrededor
   del valor elegido (por defecto +-10 % y +-20 %; rango y pasos configurables)
   de a uno por vez, y se corre el backtest de cada variante. Una ventaja real
   es una meseta: los vecinos tambien ganan, un poco menos o un poco mas. Un
   pico aislado (gana solo el valor exacto) es la firma del sobreajuste:
   lo que se encontro es el ruido de esa historia, no una regla.
   - vecinos_ganadores: que parte de las variantes gana neto (con operaciones
     suficientes);
   - retencion: mediana de lo que ganan los vecinos / lo que gana la elegida;
   - pico por parametro: si TODAS las variantes de un parametro pierden, la
     regla depende de ese numero exacto.

2. Walk-forward anclado. La historia se parte en tramos+1 bloques. En cada
   vuelta se elige, entre la regla y sus vecinos, la que mejor gano en todo lo
   anterior (dentro de muestra) y se mide en el bloque siguiente, que no vio
   (fuera de muestra). Eficiencia = ganancia por vela fuera de muestra /
   ganancia por vela dentro de muestra. Cerca de 1: lo que se optimiza se
   sostiene; 0 o negativo: optimizar solo encontro ruido. Se informa tambien
   como le fue a la regla fija en cada bloque.

Veredicto: pasa / dudosa / sobreajustada, el peor de las dos pruebas, con los
numeros. La fabrica no deja pasar a sombra una sobreajustada salvo que la
persona lo fuerce (`circuito.confirmar_mt5(..., forzar_sobreajuste=True)`).

Limites que hay que decir: variar de a un parametro no ve interacciones entre
dos (una meseta en cada eje puede esconder un pico en diagonal); el backtest es
sobre velas, sin ticks; y con pocas operaciones por bloque el walk-forward es
ruidoso, por eso con muestra chica el veredicto no pasa de "dudosa".
"""

from __future__ import annotations

import dataclasses
import statistics
from collections.abc import Sequence
from dataclasses import asdict, dataclass
from typing import Any

from motor_de_voz.bots.especificacion import (
    Especificacion,
    EspecificacionInvalida,
    validar,
)
from motor_de_voz.bots.senales import Vela
from motor_de_voz.fabrica import evaluacion

PASA = "pasa"
DUDOSA = "dudosa"
SOBREAJUSTADA = "sobreajustada"
_GRAVEDAD = {PASA: 0, DUDOSA: 1, SOBREAJUSTADA: 2}

# Los parametros que definen cada tipo de regla (los que se varian).
PARAMETROS: dict[str, tuple[str, ...]] = {
    "cruce_medias": ("media_rapida", "media_lenta", "stop_puntos", "tp_puntos"),
    "rsi": ("rsi_periodo", "rsi_sobreventa", "rsi_sobrecompra", "stop_puntos", "tp_puntos"),
    "ruptura": ("ruptura_velas", "stop_puntos", "tp_puntos"),
    "bollinger_rebote": ("bollinger_periodo", "bollinger_desviaciones", "stop_puntos", "tp_puntos"),
}


@dataclass(frozen=True)
class CriteriosSobreajuste:
    # variacion: cada parametro va de -rango a +rango en `pasos` saltos por lado
    rango: float = 0.2
    pasos: int = 2
    parametros: tuple[str, ...] | None = None  # None: los del tipo de regla
    min_operaciones: int = 30  # una variante con menos no cuenta como ganadora
    # sensibilidad
    pasa_min_vecinos_ganadores: float = 0.8
    pasa_min_retencion: float = 0.5
    sobre_max_vecinos_ganadores: float = 0.5  # por debajo: sobreajustada
    sobre_max_retencion: float = 0.2
    # walk-forward
    wf_tramos: int = 4
    wf_min_operaciones_tramo: int = 5
    pasa_min_eficiencia: float = 0.5
    pasa_min_tramos_ganadores: float = 0.75  # fraccion de bloques fuera de muestra que ganan
    sobre_max_eficiencia: float = 0.0  # en o por debajo: sobreajustada
    sobre_max_tramos_ganadores: float = 0.5  # por debajo: sobreajustada


@dataclass
class _Corrida:
    parametro: str | None  # None: la regla elegida
    valor: float | int | None
    puntos: list[float]
    indices: list[int]

    def total(self, desde: int = 0, hasta: int | None = None) -> tuple[float, int]:
        neto, n = 0.0, 0
        for p, i in zip(self.puntos, self.indices):
            if i >= desde and (hasta is None or i < hasta):
                neto += p
                n += 1
        return neto, n


def _valores(base: float, entero: bool, c: CriteriosSobreajuste) -> list[float | int]:
    """Los vecinos de un valor: +-rango en `pasos` saltos, sin repetir ni el propio."""
    pasos = max(1, int(c.pasos))
    salida: list[float | int] = []
    for k in range(1, pasos + 1):
        fraccion = c.rango * k / pasos
        for signo in (-1, 1):
            v = base * (1 + signo * fraccion)
            if entero:
                v = round(v)
                if v == base:  # periodos chicos: 9 +-10 % redondea a 9
                    v = int(base) + signo * k
            else:
                v = round(v, 4)
            if v != base and v not in salida:
                salida.append(v)
    return salida


def variantes(e: Especificacion, criterios: CriteriosSobreajuste | None = None) -> list[tuple[str, Any, Especificacion]]:
    """(parametro, valor, regla) de cada vecino valido. Los que la validacion
    rechaza (rapida >= lenta, sobreventa >= sobrecompra, periodo < 2) se saltean."""
    c = criterios or CriteriosSobreajuste()
    nombres = c.parametros or PARAMETROS.get(e.tipo, ("stop_puntos", "tp_puntos"))
    salida = []
    for nombre in nombres:
        base = getattr(e, nombre)
        for valor in _valores(base, isinstance(base, int), c):
            datos = {k: getattr(e, k) for k in e.__dataclass_fields__ if k != "extras"}
            datos[nombre] = valor
            try:
                otra = validar(datos)
            except EspecificacionInvalida:
                continue
            salida.append((nombre, valor, otra))
    return salida


def _correr(e: Especificacion, velas: Sequence[Vela], punto: float, costos: evaluacion.Costos,
            parametro: str | None, valor: Any) -> _Corrida:
    puntos, indices, _ = evaluacion.operaciones_netas(e, velas, punto, costos)
    return _Corrida(parametro, valor, puntos, indices)


def _peor(*veredictos: str) -> str:
    return max(veredictos, key=_GRAVEDAD.__getitem__)


def _factor(puntos: list[float]) -> float | None:
    perdido = -sum(x for x in puntos if x < 0)
    return round(sum(x for x in puntos if x > 0) / perdido, 3) if perdido else None


def sensibilidad(base: _Corrida, vecinos: list[_Corrida], c: CriteriosSobreajuste) -> dict[str, Any]:
    neto_base, n_base = base.total()
    por_parametro: dict[str, dict[str, Any]] = {}
    ganadores = 0
    netos = []
    for v in vecinos:
        neto, n = v.total()
        gana = neto > 0 and n >= c.min_operaciones
        ganadores += gana
        netos.append(neto)
        fila = por_parametro.setdefault(v.parametro or "", {"vecinos": [], "ganadores": 0})
        fila["vecinos"].append({"valor": v.valor, "puntos_netos": round(neto, 2), "operaciones": n,
                                "factor_beneficio": _factor(v.puntos)})
        fila["ganadores"] += gana
    picos = [p for p, f in por_parametro.items() if f["vecinos"] and f["ganadores"] == 0]
    fraccion = ganadores / len(vecinos) if vecinos else None
    retencion = (statistics.median(netos) / neto_base) if netos and neto_base > 0 else None

    motivos: list[str] = []
    if not vecinos:
        veredicto = DUDOSA
        motivos.append("sensibilidad: no hubo variantes validas para probar")
    elif neto_base <= 0:
        veredicto = SOBREAJUSTADA
        motivos.append("sensibilidad: la regla elegida no gana en toda la historia con costos")
    else:
        veredicto = PASA
        if picos:
            veredicto = SOBREAJUSTADA
            motivos.append("sensibilidad: pico aislado en " + ", ".join(picos)
                           + " (todas sus variantes pierden: depende del numero exacto)")
        if fraccion is not None and fraccion < c.sobre_max_vecinos_ganadores:
            veredicto = SOBREAJUSTADA
            motivos.append(f"sensibilidad: ganan {ganadores} de {len(vecinos)} variantes "
                           f"(hace falta mas de {c.sobre_max_vecinos_ganadores:.0%})")
        elif fraccion is not None and fraccion < c.pasa_min_vecinos_ganadores:
            veredicto = _peor(veredicto, DUDOSA)
            motivos.append(f"sensibilidad: ganan {ganadores} de {len(vecinos)} variantes "
                           f"(para pasar, {c.pasa_min_vecinos_ganadores:.0%})")
        if retencion is not None and retencion < c.sobre_max_retencion:
            veredicto = SOBREAJUSTADA
            motivos.append(f"sensibilidad: los vecinos ganan {retencion:.0%} de lo que gana la elegida "
                           f"(minimo {c.sobre_max_retencion:.0%})")
        elif retencion is not None and retencion < c.pasa_min_retencion:
            veredicto = _peor(veredicto, DUDOSA)
            motivos.append(f"sensibilidad: los vecinos ganan {retencion:.0%} de lo que gana la elegida "
                           f"(para pasar, {c.pasa_min_retencion:.0%})")
    return {
        "veredicto": veredicto,
        "motivos": motivos,
        "base": {"puntos_netos": round(neto_base, 2), "operaciones": n_base, "factor_beneficio": _factor(base.puntos)},
        "variantes": len(vecinos),
        "vecinos_ganadores": round(fraccion, 3) if fraccion is not None else None,
        "retencion": round(retencion, 3) if retencion is not None else None,
        "picos": picos,
        "por_parametro": por_parametro,
    }


def walk_forward(corridas: list[_Corrida], n_velas: int, c: CriteriosSobreajuste) -> dict[str, Any]:
    """corridas[0] es la regla elegida; el resto, sus vecinos."""
    tramos = max(1, int(c.wf_tramos))
    largo = n_velas // (tramos + 1)
    base = corridas[0]
    vueltas = []
    for k in range(1, tramos + 1):
        corte = k * largo
        hasta = n_velas if k == tramos else corte + largo
        mejor, mejor_neto = base, None
        for corrida in corridas:
            neto, n = corrida.total(0, corte)
            if n >= c.wf_min_operaciones_tramo and (mejor_neto is None or neto > mejor_neto):
                mejor, mejor_neto = corrida, neto
        dentro, n_dentro = mejor.total(0, corte)
        fuera, n_fuera = mejor.total(corte, hasta)
        fija, n_fija = base.total(corte, hasta)
        vueltas.append({
            "elegida": "regla" if mejor is base else f"{mejor.parametro}={mejor.valor}",
            "dentro_puntos": round(dentro, 2), "dentro_operaciones": n_dentro,
            "fuera_puntos": round(fuera, 2), "fuera_operaciones": n_fuera,
            "por_vela_dentro": dentro / corte if corte else 0.0,
            "por_vela_fuera": fuera / max(1, hasta - corte),
            "regla_fija_fuera_puntos": round(fija, 2), "regla_fija_fuera_operaciones": n_fija,
        })
    suma_dentro = sum(v["por_vela_dentro"] for v in vueltas)
    suma_fuera = sum(v["por_vela_fuera"] for v in vueltas)
    eficiencia = suma_fuera / suma_dentro if suma_dentro > 0 else None
    con_muestra = [v for v in vueltas if v["fuera_operaciones"] >= c.wf_min_operaciones_tramo]
    ganan = sum(1 for v in vueltas if v["fuera_puntos"] > 0)
    fraccion = ganan / len(vueltas) if vueltas else 0.0
    for v in vueltas:
        v["por_vela_dentro"] = round(v["por_vela_dentro"], 4)
        v["por_vela_fuera"] = round(v["por_vela_fuera"], 4)

    motivos: list[str] = []
    veredicto = PASA
    if largo < 2:
        return {"veredicto": DUDOSA, "motivos": ["walk-forward: muy pocas velas para partir la historia"],
                "eficiencia": None, "tramos_ganadores": None, "vueltas": []}
    if eficiencia is None:
        veredicto = SOBREAJUSTADA
        motivos.append("walk-forward: dentro de muestra no gana: no hay nada que validar afuera")
    elif eficiencia <= c.sobre_max_eficiencia:
        veredicto = SOBREAJUSTADA
        motivos.append(f"walk-forward: eficiencia {eficiencia:.2f} (fuera de muestra no gana lo que gana adentro)")
    elif eficiencia < c.pasa_min_eficiencia:
        veredicto = DUDOSA
        motivos.append(f"walk-forward: eficiencia {eficiencia:.2f}, para pasar {c.pasa_min_eficiencia:g}")
    if fraccion < c.sobre_max_tramos_ganadores:
        veredicto = SOBREAJUSTADA
        motivos.append(f"walk-forward: gana fuera de muestra en {ganan} de {len(vueltas)} bloques")
    elif fraccion < c.pasa_min_tramos_ganadores:
        veredicto = _peor(veredicto, DUDOSA)
        motivos.append(f"walk-forward: gana fuera de muestra en {ganan} de {len(vueltas)} bloques "
                       f"(para pasar, {c.pasa_min_tramos_ganadores:.0%})")
    if len(con_muestra) < len(vueltas) and veredicto == PASA:
        veredicto = DUDOSA
        motivos.append(f"walk-forward: {len(vueltas) - len(con_muestra)} bloques con menos de "
                       f"{c.wf_min_operaciones_tramo} operaciones: muestra chica")
    return {
        "veredicto": veredicto,
        "motivos": motivos,
        "eficiencia": round(eficiencia, 3) if eficiencia is not None else None,
        "tramos_ganadores": f"{ganan}/{len(vueltas)}",
        "vueltas": vueltas,
    }


def analizar(e: Especificacion, velas: Sequence[Vela], punto: float, costos: evaluacion.Costos,
             criterios: CriteriosSobreajuste | None = None) -> dict[str, Any]:
    """Las dos pruebas y el veredicto. Cada variante se corre una vez sobre toda
    la historia; el walk-forward reparte sus operaciones por vela de entrada."""
    c = criterios or CriteriosSobreajuste()
    if punto <= 0 or costos.spread_puntos <= 0:
        raise ValueError("hacen falta el punto y el spread real del simbolo (mayores que 0)")
    base = _correr(e, velas, punto, costos, None, None)
    vecinos = [_correr(otra, velas, punto, costos, p, v) for p, v, otra in variantes(e, c)]
    s = sensibilidad(base, vecinos, c)
    w = walk_forward([base, *vecinos], len(velas), c)
    veredicto = _peor(s["veredicto"], w["veredicto"])
    _, n_base = base.total()
    motivos = s["motivos"] + w["motivos"]
    if veredicto == PASA and n_base < c.min_operaciones:
        veredicto = DUDOSA
        motivos.append(f"{n_base} operaciones en toda la historia: muestra chica para concluir")
    return {
        "veredicto": veredicto,
        "motivos": motivos,
        "sensibilidad": s,
        "walk_forward": w,
        "velas": len(velas),
        "criterios": asdict(c),
    }


def compacto(r: dict[str, Any]) -> dict[str, Any]:
    """Lo que se guarda en el registro (sin el detalle de cada vecino ni vuelta)."""
    s, w = r["sensibilidad"], r["walk_forward"]
    return {
        "veredicto": r["veredicto"], "motivos": r["motivos"],
        "vecinos_ganadores": s["vecinos_ganadores"], "retencion": s["retencion"], "picos": s["picos"],
        "variantes": s["variantes"], "eficiencia_wf": w["eficiencia"], "tramos_ganadores_wf": w["tramos_ganadores"],
        "velas": r["velas"],
    }


def para_voz(r: dict[str, Any]) -> str:
    """Corto, para escuchar."""
    textos = {
        PASA: "La prueba de sobreajuste pasa: los vecinos de la regla tambien ganan y se sostiene fuera de muestra.",
        DUDOSA: "La prueba de sobreajuste da dudosa: puede pasar a sombra, pero con cuidado.",
        SOBREAJUSTADA: "La prueba de sobreajuste dice sobreajustada: no pasa a sombra salvo que lo fuerces.",
    }
    partes = [textos[r["veredicto"]]]
    vg = r.get("vecinos_ganadores", r.get("sensibilidad", {}).get("vecinos_ganadores"))
    ef = r.get("eficiencia_wf", r.get("walk_forward", {}).get("eficiencia"))
    if vg is not None:
        partes.append(f"Ganan {vg * 100:.0f} por ciento de las variantes.")
    if ef is not None:
        partes.append(f"Eficiencia walk-forward {ef:.2f}.")
    return " ".join(partes)


def con_criterios(**cambios: Any) -> CriteriosSobreajuste:
    """Criterios con algunos valores cambiados (ignora claves desconocidas)."""
    validos = {f.name for f in dataclasses.fields(CriteriosSobreajuste)}
    return CriteriosSobreajuste(**{k: v for k, v in cambios.items() if k in validos})
