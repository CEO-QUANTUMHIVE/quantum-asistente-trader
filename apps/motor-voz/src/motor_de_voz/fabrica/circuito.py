"""Las reglas para subir y bajar de etapa. Subir hasta demo es solo; real, nunca.

    propuesta --filtro--> aprobada_backtest --probador MT5 + sobreajuste--> sombra --> demo
              --> esperando_ok_real --(ok de Sergio)--> real

- Al pasar el backtest corre la prueba de sobreajuste (`sobreajuste.py`):
  sensibilidad de cada parametro y walk-forward. Si da sobreajustada (o no se
  corrio), `confirmar_mt5` la deja en aprobada_backtest; a sombra solo si la
  persona la fuerza, y queda anotado en el historial.

- Subir a sombra y a demo es automatico cuando los numeros acompanan.
- Pasar a real solo con `aprobar_real`, que exige quien aprobo. Ademas el EA
  para real se genera con InpSoloDemo=false atado a UNA cuenta, y ponerlo en
  el grafico pasa por el cartel de Windows de `trader_operar_ea`: hace falta
  el clic de la persona. Tres trabas, ninguna en el prompt.
- Bajar es automatico: si en sombra, demo o real rinde peor de lo que el
  backtest hace esperable (binomial sobre el porcentaje de acierto) o cae mas
  de lo previsto, vuelve a sombra o se descarta. La estrategia se corrige con
  numeros; la IA no improvisa con plata.

Lo que estas reglas NO pueden saber con pocas operaciones: 20 o 30 trades no
alcanzan para confirmar una ventaja, solo para detectar que algo se rompio
(ejecucion, horario, costos). Por eso la ventaja se juzga en el backtest con
datos no vistos, y sombra/demo son controles de que el mundo real se parece.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from motor_de_voz.bots.especificacion import Especificacion, validar
from motor_de_voz.bots.senales import Vela
from motor_de_voz.fabrica import evaluacion, sobreajuste
from motor_de_voz.fabrica.registro import (
    APROBADA_BACKTEST,
    DEMO,
    DESCARTADA,
    ESPERANDO_OK_REAL,
    PROPUESTA,
    REAL,
    SOMBRA,
    Registro,
    ahora_utc,
)


@dataclass(frozen=True)
class Reglas:
    # probador de MT5 (con spread y comision del broker)
    mt5_min_operaciones: int = 30
    mt5_min_factor: float = 1.1
    # sombra
    sombra_min_dias: int = 10
    sombra_min_operaciones: int = 20
    # demo
    demo_min_dias: int = 20
    demo_min_operaciones: int = 30
    demo_max_operaciones_sin_ganar: int = 60
    # bajar si el acierto es tan bajo que, rindiendo como el backtest, pasaria menos del 5 %
    p_degradacion: float = 0.05
    # bajar si la caida en R pasa esto por la del backtest no visto
    caida_multiplo: float = 1.5
    # prueba de sobreajuste: sin veredicto, o con "sobreajustada", no pasa a sombra (salvo forzar)
    exigir_sobreajuste: bool = True


def especificacion_de(candidata: dict[str, Any]) -> Especificacion:
    return validar(candidata["especificacion"])


def _momento(tiempo: Any) -> datetime | None:
    try:
        if isinstance(tiempo, (int, float)):
            segundos = tiempo / 1000 if tiempo > 10**11 else tiempo
            return datetime.fromtimestamp(segundos, UTC).replace(tzinfo=None)
        texto = str(tiempo).strip()
        if texto[:4].isdigit() and texto[4:5] == ".":
            texto = texto.replace(".", "-", 2)
        momento = datetime.fromisoformat(texto.replace(" ", "T", 1))
        return momento.replace(tzinfo=None)
    except (ValueError, OSError, OverflowError):
        return None


def probar(
    reg: Registro,
    nombre: str,
    velas: Sequence[Vela],
    punto: float,
    costos: evaluacion.Costos,
    criterios: evaluacion.Criterios | None = None,
    ahora: datetime | None = None,
    criterios_sobreajuste: sobreajuste.CriteriosSobreajuste | None = None,
) -> dict[str, Any]:
    """El filtro de backtest. Solo para estrategias en `propuesta`.

    Si pasa, corre tambien la prueba de sobreajuste y guarda el veredicto: lo
    mira `confirmar_mt5` antes de dejarla pasar a sombra."""
    c = reg.ver(nombre)
    if c is None:
        return {"ok": False, "mensaje": f"no hay estrategia {nombre}"}
    if c["etapa"] != PROPUESTA:
        return {"ok": False, "mensaje": f"{c['nombre']} ya esta en {c['etapa']}: el filtro se corre una sola vez"}
    e = especificacion_de(c)
    r = evaluacion.evaluar(e, velas, punto, costos, reg.pruebas(), criterios)
    reg.guardar(c["id"], entrenamiento=r.para_la_ia())
    if r.etapa == "no_visto":
        reg.contar_prueba(c["id"], ahora)
    datos = {
        "pruebas": r.pruebas, "p": r.p, "alfa_corregido": r.alfa_corregido, "t": r.t,
        "sharpe_deflactado": r.sharpe_deflactado,
        "no_visto": r.no_visto.__dict__ if r.no_visto else None,
        "costos": costos.__dict__, "velas": len(velas),
        "desde": str(velas[0].time) if velas else None, "hasta": str(velas[-1].time) if velas else None,
    }
    if r.pasa:
        nv = r.no_visto
        dias = _dias(velas[int(len(velas) * (criterios or evaluacion.Criterios()).fraccion_entrenamiento):])
        reg.guardar(c["id"], referencia={
            "acierto": nv.acierto, "operaciones": nv.operaciones, "media_r": nv.media_r, "caida_max_r": nv.caida_max_r,
            "factor_beneficio": nv.factor_beneficio,
            "operaciones_por_dia": round(nv.operaciones / dias, 3) if dias else None,
        })
        reg.mover(c["id"], APROBADA_BACKTEST, "paso el filtro con datos no vistos", datos, ahora)
        prueba = _guardar_sobreajuste(reg, c["id"], e, velas, punto, costos, criterios_sobreajuste)
        return {"ok": True, "nombre": c["nombre"], "pasa": True, "motivos": r.motivos, **r.como_dict(),
                "sobreajuste": prueba}
    reg.mover(c["id"], DESCARTADA, "; ".join(r.motivos), datos, ahora)
    return {"ok": True, "nombre": c["nombre"], "pasa": r.pasa, "motivos": r.motivos, **r.como_dict()}


def _guardar_sobreajuste(reg: Registro, id_: str, e: Especificacion, velas: Sequence[Vela], punto: float,
                         costos: evaluacion.Costos,
                         criterios: sobreajuste.CriteriosSobreajuste | None) -> dict[str, Any]:
    r = sobreajuste.analizar(e, velas, punto, costos, criterios)
    guardado = sobreajuste.compacto(r)
    referencia = (reg.ver(id_) or {}).get("referencia") or {}
    reg.guardar(id_, referencia={**referencia, "sobreajuste": guardado})
    return {**guardado, "resumen": sobreajuste.para_voz(guardado)}


def probar_sobreajuste(
    reg: Registro,
    nombre: str,
    velas: Sequence[Vela],
    punto: float,
    costos: evaluacion.Costos,
    criterios: sobreajuste.CriteriosSobreajuste | None = None,
) -> dict[str, Any]:
    """Corre (o vuelve a correr) la prueba de sobreajuste de una estrategia que
    ya paso el backtest: para las aprobadas antes de que existiera la prueba, o
    con otras velas o criterios. No cambia la etapa ni suma al conteo de pruebas."""
    c = reg.ver(nombre)
    if c is None:
        return {"ok": False, "mensaje": f"no hay estrategia {nombre}"}
    if c["etapa"] in (PROPUESTA, DESCARTADA):
        return {"ok": False, "mensaje": f"{c['nombre']} esta en {c['etapa']}: primero tiene que pasar el backtest"}
    prueba = _guardar_sobreajuste(reg, c["id"], especificacion_de(c), velas, punto, costos, criterios)
    return {"ok": True, "nombre": c["nombre"], "etapa": c["etapa"], "sobreajuste": prueba}


def _dias(velas: Sequence[Vela]) -> float:
    if len(velas) < 2:
        return 0.0
    a, b = _momento(velas[0].time), _momento(velas[-1].time)
    if a is None or b is None:
        return 0.0
    return max((b - a).total_seconds() / 86400, 1e-9)


@dataclass(frozen=True)
class ReglasPropia:
    """Lo mínimo para que una estrategia propia pase al probador de MT5."""

    min_operaciones: int = 30


def probar_propia(
    reg: Registro,
    nombre: str,
    velas: Sequence[Vela],
    punto: float,
    costos: evaluacion.Costos,
    reglas: ReglasPropia | None = None,
    ahora: datetime | None = None,
    criterios_sobreajuste: sobreajuste.CriteriosSobreajuste | None = None,
) -> dict[str, Any]:
    """Backtest de una estrategia propia (origen `propia`), con costos reales.

    Los parámetros los eligieron la persona y el asistente, así que no se
    separa un tramo "no visto" ni se suma al conteo de pruebas de la IA: se
    mide toda la historia con spread, comisión y deslizamiento. Pasa al
    probador de MT5 si gana neto con suficientes operaciones; desde ahí sigue
    el mismo camino que las demás (MT5, sombra, demo, real con ok).
    """
    g = reglas or ReglasPropia()
    c = reg.ver(nombre)
    if c is None:
        return {"ok": False, "mensaje": f"no hay estrategia {nombre}"}
    if c["origen"] != "propia":
        return {"ok": False, "mensaje": f"{c['nombre']} no es propia: va por el filtro de la fabrica"}
    if c["etapa"] != PROPUESTA:
        return {"ok": False, "mensaje": f"{c['nombre']} ya esta en {c['etapa']}"}
    if punto <= 0 or costos.spread_puntos <= 0:
        raise ValueError("hacen falta el punto y el spread real del simbolo (mayores que 0)")
    e = especificacion_de(c)
    puntos, _, ambiguas = evaluacion.operaciones_netas(e, velas, punto, costos)
    total = evaluacion._tramo(e, puntos)
    mitad = len(puntos) // 2
    mitades = [evaluacion._tramo(e, puntos[:mitad]), evaluacion._tramo(e, puntos[mitad:])]
    dias = _dias(velas)
    datos = {
        "operaciones": total.operaciones, "puntos_netos": total.puntos_netos, "factor_beneficio": total.factor_beneficio,
        "acierto": total.acierto, "caida_max_r": total.caida_max_r, "ambiguas": ambiguas,
        "primera_mitad_puntos": mitades[0].puntos_netos, "segunda_mitad_puntos": mitades[1].puntos_netos,
        "costos": costos.__dict__, "velas": len(velas),
        "desde": str(velas[0].time) if velas else None, "hasta": str(velas[-1].time) if velas else None,
    }
    motivos = []
    if total.operaciones < g.min_operaciones:
        motivos.append(f"{total.operaciones} operaciones en la historia, hacen falta {g.min_operaciones}")
    if total.puntos_netos <= 0:
        motivos.append("pierde con los costos (spread, comision y deslizamiento)")
    if motivos:
        reg.mover(c["id"], DESCARTADA, "; ".join(motivos), datos, ahora)
        return {"ok": True, "nombre": c["nombre"], "pasa": False, "motivos": motivos, **datos,
                "siguiente": "ajustar los parametros y registrarla de nuevo con otro nombre"}
    reg.guardar(c["id"], referencia={
        "acierto": total.acierto, "operaciones": total.operaciones, "media_r": total.media_r,
        "caida_max_r": total.caida_max_r, "factor_beneficio": total.factor_beneficio,
        "operaciones_por_dia": round(total.operaciones / dias, 3) if dias else None,
    })
    reg.mover(c["id"], APROBADA_BACKTEST, "estrategia propia: gana neto con costos", datos, ahora)
    prueba = _guardar_sobreajuste(reg, c["id"], e, velas, punto, costos, criterios_sobreajuste)
    return {"ok": True, "nombre": c["nombre"], "pasa": True, "motivos": [], **datos, "sobreajuste": prueba,
            "siguiente": "probador de MT5 con el EA (codigo_ea) y despues confirmar_mt5"}


def confirmar_mt5(reg: Registro, nombre: str, informe: dict[str, Any], reglas: Reglas | None = None,
                  ahora: datetime | None = None, forzar_sobreajuste: bool = False) -> dict[str, Any]:
    """Con el informe del probador de MT5 ya evaluado (`evaluar_backtest.evaluar_archivo`).

    El probador usa el spread y la comision del broker: si alli no gana o el
    acierto se aleja del backtest en velas, algo de la aproximacion no se
    sostiene y se descarta.
    """
    g = reglas or Reglas()
    c = reg.ver(nombre)
    if c is None or c["etapa"] != APROBADA_BACKTEST:
        return {"ok": False, "mensaje": "solo se confirma una estrategia en aprobada_backtest"}
    n = int(informe.get("operaciones") or 0)
    motivos = []
    if n < g.mt5_min_operaciones:
        motivos.append(f"probador MT5: {n} operaciones, hacen falta {g.mt5_min_operaciones}")
    if (informe.get("ganancia_neta") or 0) <= 0:
        motivos.append("probador MT5: pierde con los costos del broker")
    elif (informe.get("factor_beneficio") or 0) < g.mt5_min_factor:
        motivos.append(f"probador MT5: factor de beneficio {informe.get('factor_beneficio')} < {g.mt5_min_factor}")
    esperado = c["referencia"].get("acierto")
    acierto_pct = informe.get("acierto_pct")
    if esperado and acierto_pct is not None and n:
        p = evaluacion.degradacion(round(n * acierto_pct / 100), n, esperado)
        if p < g.p_degradacion:
            motivos.append(f"probador MT5: acierto {acierto_pct}% muy por debajo del backtest ({esperado:.0%})")
    datos = {k: informe.get(k) for k in ("operaciones", "ganancia_neta", "factor_beneficio", "acierto_pct",
                                         "probabilidad_azar", "archivo")}
    if motivos:
        reg.mover(c["id"], DESCARTADA, "; ".join(motivos), datos, ahora)
        return {"ok": True, "pasa": False, "motivos": motivos}
    # Prueba de sobreajuste: el probador de MT5 confirma la regla, pero no dice
    # si es un pico aislado de esta historia. Sin veredicto, o sobreajustada, se
    # queda en aprobada_backtest (no se descarta: la persona puede forzarla).
    prueba = (c["referencia"] or {}).get("sobreajuste")
    veredicto = (prueba or {}).get("veredicto")
    datos["sobreajuste"] = veredicto
    if g.exigir_sobreajuste and veredicto in (None, sobreajuste.SOBREAJUSTADA):
        if not forzar_sobreajuste:
            if veredicto is None:
                motivo = "falta la prueba de sobreajuste: correla (probar_sobreajuste) antes de sombra"
            else:
                motivo = "prueba de sobreajuste: sobreajustada (" + "; ".join(prueba.get("motivos") or [])[:300] + ")"
            return {"ok": True, "pasa": False, "bloqueada_por_sobreajuste": True, "etapa": APROBADA_BACKTEST,
                    "motivos": [motivo], "sobreajuste": prueba,
                    "siguiente": "queda en aprobada_backtest; pasa a sombra solo si la persona lo fuerza"}
        datos["forzada"] = True
        reg.mover(c["id"], SOMBRA, f"pasa a sombra FORZADA por la persona pese a la prueba de sobreajuste "
                                  f"({veredicto or 'sin correr'})", datos, ahora)
        return {"ok": True, "pasa": True, "etapa": SOMBRA, "forzada": True, "sobreajuste": prueba}
    motivo = "el probador de MT5 confirma: pasa a sombra"
    if veredicto == sobreajuste.DUDOSA:
        motivo += " (sobreajuste: dudosa, vigilar)"
    reg.mover(c["id"], SOMBRA, motivo, datos, ahora)
    return {"ok": True, "pasa": True, "etapa": SOMBRA, "sobreajuste": prueba}


def revisar_sombra(reg: Registro, nombre: str, velas: Sequence[Vela], punto: float,
                   costos: evaluacion.Costos, reglas: Reglas | None = None,
                   ahora: datetime | None = None) -> dict[str, Any]:
    """Que habria pasado desde que entro en sombra, con las velas de ese periodo.

    La sombra corre la MISMA regla sobre velas que llegaron despues: datos que
    nadie vio al elegirla.
    """
    g = reglas or Reglas()
    c = reg.ver(nombre)
    if c is None or c["etapa"] != SOMBRA:
        return {"ok": False, "mensaje": "la estrategia no esta en sombra"}
    desde = datetime.fromisoformat(c["etapa_desde"]).replace(tzinfo=None)
    nuevas = [v for v in velas if (m := _momento(v.time)) is not None and m >= desde]
    e = especificacion_de(c)
    puntos, _, _ = evaluacion.operaciones_netas(e, nuevas, punto, costos) if len(nuevas) > 2 else ([], [], 0)
    momento = ahora or ahora_utc()
    dias = (momento.replace(tzinfo=None) - desde).total_seconds() / 86400
    return _juzgar(reg, c, [p > 0 for p in puntos], [p / e.stop_puntos for p in puntos], dias,
                   g.sombra_min_dias, g.sombra_min_operaciones, None, DEMO, DESCARTADA, g, ahora)


def revisar_cuenta(reg: Registro, nombre: str, resultados: Sequence[float], reglas: Reglas | None = None,
                   ahora: datetime | None = None) -> dict[str, Any]:
    """Demo o real: con el resultado en plata de cada operacion cerrada del EA (su magic).

    En demo, si pasa, queda ESPERANDO el ok de Sergio. En real, solo puede bajar.
    """
    g = reglas or Reglas()
    c = reg.ver(nombre)
    if c is None or c["etapa"] not in (DEMO, REAL):
        return {"ok": False, "mensaje": "la estrategia no esta en demo ni en real"}
    desde = datetime.fromisoformat(c["etapa_desde"])
    dias = ((ahora or ahora_utc()) - desde).total_seconds() / 86400
    perdidas = sorted(-x for x in resultados if x < 0)
    # 1R en plata: la perdida tipica (SL). Con SL fijo la mediana de las perdidas lo aproxima.
    un_r = perdidas[len(perdidas) // 2] if perdidas else None
    rs = [x / un_r for x in resultados] if un_r else []
    if c["etapa"] == DEMO:
        return _juzgar(reg, c, [x > 0 for x in resultados], rs, dias, g.demo_min_dias, g.demo_min_operaciones,
                       sum(resultados), ESPERANDO_OK_REAL, SOMBRA, g, ahora)
    return _juzgar(reg, c, [x > 0 for x in resultados], rs, dias, 0, 10, sum(resultados), None, SOMBRA, g, ahora)


def _juzgar(reg, c, ganadas, rs, dias, min_dias, min_ops, neto, sube_a, baja_a, g, ahora) -> dict[str, Any]:
    n = len(ganadas)
    ref = c["referencia"]
    datos = {"operaciones": n, "dias": round(dias, 1), "aciertos": sum(ganadas), "neto": neto}
    # Bajar: puede pasar antes de juntar la muestra minima (una caida grande no espera).
    motivos_baja = []
    if ref.get("acierto") and n >= 10:
        # El acierto del backtest tambien es una estimacion: se le da dos
        # errores estandar de margen para no bajar por mala suerte de la muestra.
        esperado = ref["acierto"]
        if ref.get("operaciones"):
            esperado -= 2 * (esperado * (1 - esperado) / ref["operaciones"]) ** 0.5
        p = evaluacion.degradacion(sum(ganadas), n, esperado)
        datos["p_degradacion"] = round(p, 4)
        if p < g.p_degradacion:
            motivos_baja.append(
                f"acierto {sum(ganadas)}/{n} muy por debajo del {ref['acierto']:.0%} del backtest (p={p:.3f})"
            )
    if rs and ref.get("caida_max_r"):
        acumulado = pico = caida = 0.0
        for r in rs:
            acumulado += r
            pico = max(pico, acumulado)
            caida = max(caida, pico - acumulado)
        datos["caida_r"] = round(caida, 2)
        if caida > g.caida_multiplo * max(ref["caida_max_r"], 3.0):
            motivos_baja.append(f"caida de {caida:.1f}R, mas de {g.caida_multiplo:g} veces la del backtest")
    if neto is not None and c["etapa"] == DEMO and n >= g.demo_max_operaciones_sin_ganar and neto <= 0:
        motivos_baja.append(f"{n} operaciones en demo y no gana")
    if motivos_baja:
        reg.mover(c["id"], baja_a, "; ".join(motivos_baja), datos, ahora)
        return {"ok": True, "cambio": baja_a, "motivos": motivos_baja, **datos}
    if sube_a is None:
        return {"ok": True, "cambio": None, "mensaje": "sigue igual", **datos}
    falta = []
    if dias < min_dias:
        falta.append(f"{min_dias - dias:.0f} dias mas")
    if n < min_ops:
        falta.append(f"{min_ops - n} operaciones mas")
    if neto is not None and neto <= 0:
        falta.append("que el neto sea positivo")
    if falta:
        return {"ok": True, "cambio": None, "mensaje": "falta: " + ", ".join(falta), **datos}
    motivo = "rinde como el backtest" + (": espera el ok de Sergio para real" if sube_a == ESPERANDO_OK_REAL else "")
    reg.mover(c["id"], sube_a, motivo, datos, ahora)
    return {"ok": True, "cambio": sube_a, **datos}


def aprobar_real(reg: Registro, nombre: str, aprobado_por: str, cuenta_real: int,
                 ahora: datetime | None = None) -> dict[str, Any]:
    """El unico camino a real. Lo llama la herramienta cuando Sergio lo dice."""
    c = reg.ver(nombre)
    if c is None or c["etapa"] != ESPERANDO_OK_REAL:
        return {"ok": False, "mensaje": "solo pasa a real una estrategia que termino la demo y espera el ok"}
    if not aprobado_por.strip():
        return {"ok": False, "mensaje": "falta quien aprueba"}
    if int(cuenta_real) <= 0:
        return {"ok": False, "mensaje": "falta el numero de la cuenta real: el EA queda atado a esa cuenta"}
    reg.mover(c["id"], REAL, f"aprobada para real por {aprobado_por.strip()[:60]}",
              {"cuenta": int(cuenta_real)}, ahora)
    return {"ok": True, "etapa": REAL, "cuenta": int(cuenta_real)}
