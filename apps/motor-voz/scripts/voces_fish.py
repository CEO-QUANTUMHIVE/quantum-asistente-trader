"""Busca voces en español en la biblioteca de Fish Audio y arma muestras para elegir.

    uv run python scripts/voces_fish.py                      # lista voces argentinas
    uv run python scripts/voces_fish.py --buscar rioplatense --muestras 3

Usa FISH_API_KEY del .env. Las muestras (mp3) quedan en ./muestras-fish/ con el
id en el nombre: escuchalas y poné el elegido en FISH_VOICE_ID. Cada muestra
gasta creditos de Fish (una frase corta).

Sin probar contra la API real desde la nube (el host no esta permitido ahi):
los nombres de campos salen de la documentacion de Fish (GET /model, POST /v1/tts).
"""

from __future__ import annotations

import argparse
import json
import os
import pathlib
import sys
import urllib.parse
import urllib.request

API = "https://api.fish.audio"
FRASE = (
    "Che, mirá el iu es treinta: rompió el máximo de la apertura y el stop te queda "
    "a cuarenta puntos. ¿Lo tomamos o esperás el retroceso?"
)


def _pedir(url: str, clave: str, datos: dict | None = None) -> bytes:
    cabeceras = {"Authorization": f"Bearer {clave}"}
    cuerpo = None
    if datos is not None:
        cabeceras["Content-Type"] = "application/json"
        cuerpo = json.dumps(datos).encode()
    with urllib.request.urlopen(urllib.request.Request(url, cuerpo, cabeceras), timeout=60) as r:
        return r.read()


def buscar(clave: str, titulo: str, cantidad: int) -> list[dict]:
    q = urllib.parse.urlencode({"title": titulo, "language": "es", "sort_by": "task_count",
                                "page_size": cantidad})
    return json.loads(_pedir(f"{API}/model?{q}", clave)).get("items", [])


def main() -> int:
    try:
        from dotenv import load_dotenv

        load_dotenv()
    except ImportError:
        pass
    p = argparse.ArgumentParser()
    p.add_argument("--buscar", action="append", default=[])
    p.add_argument("--cantidad", type=int, default=10)
    p.add_argument("--muestras", type=int, default=0, help="cuantas voces de la lista convertir en muestra")
    p.add_argument("--modelo", default=os.environ.get("FISH_MODEL", "s2.1-pro"))
    a = p.parse_args()
    clave = os.environ.get("FISH_API_KEY", "")
    if not clave:
        print("falta FISH_API_KEY en el .env", file=sys.stderr)
        return 1
    vistas: dict[str, dict] = {}
    for titulo in a.buscar or ["argentino", "argentina", "rioplatense"]:
        for v in buscar(clave, titulo, a.cantidad):
            vistas.setdefault(v["_id"], v)
    voces = sorted(vistas.values(), key=lambda v: v.get("task_count", 0), reverse=True)
    for v in voces:
        print(f"{v['_id']}  {v.get('title', '')[:40]:40}  usos={v.get('task_count', 0):>7}  "
              f"idiomas={','.join(v.get('languages') or [])}")
    carpeta = pathlib.Path("muestras-fish")
    for v in voces[: a.muestras]:
        carpeta.mkdir(exist_ok=True)
        audio = _tts(clave, v["_id"], a.modelo)
        (carpeta / f"{v['_id']}.mp3").write_bytes(audio)
        print(f"muestra: {carpeta / (v['_id'] + '.mp3')}")
    return 0


def _tts(clave: str, voz: str, modelo: str) -> bytes:
    pedido = urllib.request.Request(
        f"{API}/v1/tts",
        json.dumps({"text": FRASE, "reference_id": voz, "format": "mp3"}).encode(),
        {"Authorization": f"Bearer {clave}", "Content-Type": "application/json", "model": modelo},
    )
    with urllib.request.urlopen(pedido, timeout=120) as r:
        return r.read()


if __name__ == "__main__":
    sys.exit(main())
