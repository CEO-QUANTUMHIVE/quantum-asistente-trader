"""Mide cuántas herramientas y caracteres van por pedido, y si elige la correcta.

    uv run python scripts/medir_herramientas.py           # vectores en la PC
    uv run python scripts/medir_herramientas.py --neon    # además lee y guarda la tabla en Neon (DATABASE_URL)

Necesita el modelo de vectores (se baja solo la primera vez, 235 MB).
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import types

FRASES = [
    ("armame un bot de cruce de medias para el US30 en M5", "trader_generar_ea"),
    ("probá el bot en el probador con el último año", "trader_probar_ea"),
    ("que la fábrica proponga tres estrategias nuevas para el oro", "trader_fabrica"),
    ("cargá el resumen de la estrategia de youtube", "trader_fabrica"),
    ("hacé un backtest de la estrategia de ruptura", "trader_backtest"),
    ("comprá 0,1 lotes de US30 con stop de 300 puntos", "trader_preparar_orden"),
    ("confirmá la orden", "trader_confirmar_orden"),
    ("cerrá la posición del oro", "trader_cerrar_posicion"),
    ("mové el stop a break even", "trader_modificar_posicion"),
    ("¿a cuánto está el US30?", "trader_mt5"),
    ("dibujame un nivel en 48.000", "trader_dibujar_nivel"),
    ("poné el RSI en el gráfico", "trader_agregar_indicador"),
    ("¿cómo me fue esta semana?", "trader_bitacora"),
    ("guardá esta estrategia con riesgo de medio por ciento", "trader_guardar_estrategia"),
    ("activá la estrategia Bollinger Apertura", "trader_activar_estrategia"),
    ("pará el bot de ruptura", "trader_detener_ea"),
    ("abrí la página de Deriv", "abrir_url"),
    ("¿hay noticias fuertes hoy para el US30?", "trader_noticias"),
]


def _herramientas():
    from motor_de_voz import evaluar_backtest, herramientas_escritorio, seleccion_herramientas, superherramientas
    from motor_de_voz.bots import herramientas as bots
    from motor_de_voz.fabrica import herramientas as fabrica

    p = types.SimpleNamespace()
    tools = (herramientas_escritorio.para(p, "x", trader=True) + superherramientas.registrar(p, "x")
             + bots.registrar(p, "x", None) + evaluar_backtest.registrar() + fabrica.registrar(p, "x"))
    seleccion = seleccion_herramientas.Seleccion(todas=False)
    tools.append(seleccion_herramientas.herramienta(seleccion))
    return tools, seleccion


def _tam(tools) -> int:
    from livekit.agents.llm import utils

    return sum(len(json.dumps(utils.build_legacy_openai_schema(t), ensure_ascii=False)) for t in tools)


async def main() -> None:
    a = argparse.ArgumentParser()
    a.add_argument("--neon", action="store_true")
    args = a.parse_args()
    from motor_de_voz import memoria_herramientas, vectores
    from motor_de_voz.seleccion_herramientas import Seleccion

    tools, _ = _herramientas()
    await vectores.compartido.precalentar()
    almacen = memoria_herramientas.HerramientasEnNeon(os.environ["DATABASE_URL"]) if args.neon else None
    indice = await memoria_herramientas.cargar(tools, vectores.compartido, almacen)
    todas = _tam(tools)
    print(f"todas: {len(tools)} herramientas, {todas} caracteres (~{todas // 3.5:.0f} tokens)")
    aciertos = 0
    for frase, esperada in FRASES:
        s = Seleccion(todas=False)
        s.indice = indice
        elegidas = s.elegir(tools, frase, vector=await vectores.compartido.vector(frase))
        nombres = [memoria_herramientas.nombre_de(t) for t in elegidas]
        ok = esperada in nombres
        aciertos += ok
        tam = _tam(elegidas)
        print(f"{'OK ' if ok else 'NO '} {len(elegidas):2d} herr. {tam:6d} car. (~{tam // 3.5:.0f} tok) | {frase} -> {esperada}")
        if not ok:
            print("     trajo:", ", ".join(n for n, _ in indice.buscar(frase, await vectores.compartido.vector(frase), k=10)))
    print(f"aciertos: {aciertos}/{len(FRASES)}")


if __name__ == "__main__":
    asyncio.run(main())
