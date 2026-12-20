"""Verifica contra Neon que la memoria traiga solo lo relevante, con topes.

    uv run python scripts/verificar_memoria.py "¿cómo iba el bot de Bollinger?"

Usa DATABASE_URL del .env. No escribe nada (salvo crear la tabla de
herramientas si falta). Imprime, para el primer agente con temas: cuántos
temas hay guardados, cuántos van en el turno y cuántos caracteres suman; lo
mismo para recuerdos y estrategias; y si se pasan los topes.
"""

from __future__ import annotations

import asyncio
import os
import sys
from datetime import UTC, datetime


async def main() -> int:
    try:
        from dotenv import load_dotenv

        load_dotenv()
    except ImportError:
        pass
    import psycopg

    from motor_de_voz import episodios, memoria_racional, vectores
    from motor_de_voz.episodios_neon import TemasEnNeon

    url = os.environ.get("DATABASE_URL")
    if not url:
        print("falta DATABASE_URL")
        return 2
    texto = sys.argv[1] if len(sys.argv) > 1 else "¿cómo iba el bot de Bollinger?"
    with psycopg.connect(url) as conn, conn.cursor() as cur:
        cur.execute("SELECT extversion FROM pg_extension WHERE extname = 'vector'")
        fila = cur.fetchone()
        print("pgvector:", fila[0] if fila else "NO INSTALADO")
        for tabla in ("temas", "recuerdos", "herramientas"):
            cur.execute("SELECT to_regclass(%s)", (tabla,))
            existe = cur.fetchone()[0] is not None
            total = 0
            if existe:
                cur.execute(f"SELECT count(*) FROM {tabla}")  # noqa: S608 - nombre fijo
                total = cur.fetchone()[0]
            print(f"tabla {tabla}: {'existe' if existe else 'NO EXISTE'}, filas {total}")
        cur.execute("SELECT agente_id, count(*) FROM temas GROUP BY agente_id ORDER BY count(*) DESC LIMIT 1")
        fila = cur.fetchone()
    if not fila:
        print("sin temas guardados todavia")
        return 0
    agente_id, cantidad = fila
    await vectores.compartido.precalentar()
    vector = await vectores.compartido.vector(texto)
    banco = episodios.BancoTemas(await TemasEnNeon(url, agente_id).cargar())
    lineas = episodios.para_el_turno(banco, vector, datetime.now(UTC), datetime.now(UTC), texto)
    caracteres = sum(len(x) for x in lineas)
    print(f"agente {agente_id}: {cantidad} temas guardados; van {len(lineas)} en el turno, {caracteres} caracteres")
    for x in lineas:
        print("  -", x[:160])
    tope = episodios.TEMAS_POR_TURNO + episodios.TEMAS_RECIENTES
    ok = len(lineas) <= tope and caracteres <= tope * (episodios.CARACTERES_TEMA_EN_PROMPT + 120)
    print("estrategias en el prompt: tope", memoria_racional.ESTRATEGIAS_EN_PROMPT, "de",
          memoria_racional.CARACTERES_ESTRATEGIA, "caracteres cada una")
    print("RESULTADO:", "OK, solo lo relevante y con tope" if ok else "SE PASA DEL TOPE")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
