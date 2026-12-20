"""La fabrica sin el asistente, para correrla sola en la PC (tarea programada).

    uv run python -m motor_de_voz.fabrica ciclo --velas US30_M5.csv --cantidad 5 --horario 16-18
    uv run python -m motor_de_voz.fabrica resumen docs/fabrica/resumenes/ejemplo.md
    uv run python -m motor_de_voz.fabrica estado

Usa GROQ_API_KEY del .env. Si la IA falla, la vuelta se frena y lo dice; al azar solo con --sin-ia.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys

from motor_de_voz.fabrica import datos, servicio
from motor_de_voz.fabrica.registro import Registro, ruta_registro


def main(argv: list[str] | None = None) -> int:
    try:
        from dotenv import load_dotenv

        load_dotenv()
    except ImportError:
        pass
    p = argparse.ArgumentParser(prog="fabrica")
    sub = p.add_subparsers(dest="orden", required=True)
    ciclo = sub.add_parser("ciclo")
    ciclo.add_argument("--velas", required=True)
    ciclo.add_argument("--cantidad", type=int, default=5)
    ciclo.add_argument("--vueltas", type=int, default=1)
    ciclo.add_argument("--horario", default="")
    ciclo.add_argument("--punto", type=float, default=0.0)
    ciclo.add_argument("--spread", type=float, default=0.0)
    ciclo.add_argument("--comision", type=float, default=0.0)
    ciclo.add_argument("--deslizamiento", type=float, default=0.0)
    ciclo.add_argument("--sin-ia", action="store_true")
    resumen = sub.add_parser("resumen")
    resumen.add_argument("ruta")
    resumen.add_argument("--velas", default="", help="CSV de QH_ExportarVelas para pasar el filtro")
    resumen.add_argument("--punto", type=float, default=0.0)
    resumen.add_argument("--spread", type=float, default=0.0)
    sub.add_parser("estado")
    sub.add_parser("plan")
    a = p.parse_args(argv)
    reg = Registro(ruta_registro())
    if a.orden == "estado":
        salida = servicio.estado(reg)
    elif a.orden == "plan":
        salida = servicio.plan(reg)
    elif a.orden == "resumen":
        async def _velas(simbolo: str, temporalidad: str) -> datos.Historial:
            h = datos.leer_csv(a.velas)
            h.punto = h.punto or a.punto or None
            return h

        salida = asyncio.run(servicio.cargar_resumen(reg, a.ruta, _velas if a.velas else None,
                                                     spread_puntos=a.spread or None))
    else:
        h = datos.leer_csv(a.velas)
        h.punto = h.punto or a.punto or None
        desde, hasta = (int(x) for x in a.horario.split("-")) if a.horario else (-1, -1)
        salida = []
        for _ in range(max(1, a.vueltas)):
            salida.append(asyncio.run(servicio.proponer_y_probar(
                reg, h, a.cantidad, hora_desde=desde, hora_hasta=hasta, comision_puntos=a.comision,
                deslizamiento_puntos=a.deslizamiento, spread_puntos=a.spread or None, usar_ia=not a.sin_ia,
            )))
    print(json.dumps(salida, ensure_ascii=False, indent=2, default=str))
    return 0


if __name__ == "__main__":
    sys.exit(main())
