"""Actualiza las variables AWS del .env del worker sin tocar el resto ni imprimirlas.

Uso (en el servidor): python3 actualizar-credenciales-aws.py access-key.json
El JSON de entrada es la salida de `aws iam create-access-key` y se borra
apenas se lee, este haya o no exito.
"""

from __future__ import annotations

import json
import os
import pathlib
import sys

DESTINO = pathlib.Path("/home/sergio/quantum-trader-worker/.env")
REGION_DEFAULT = "us-east-1"


def main() -> None:
    if len(sys.argv) < 2:
        raise SystemExit("Uso: actualizar-credenciales-aws.py <access-key.json>")

    origen = pathlib.Path(sys.argv[1])
    try:
        datos = json.loads(origen.read_text(encoding="utf-8"))
    finally:
        origen.unlink(missing_ok=True)

    clave = datos["AccessKey"]
    nuevas = {
        "AWS_ACCESS_KEY_ID": clave["AccessKeyId"],
        "AWS_SECRET_ACCESS_KEY": clave["SecretAccessKey"],
        "AWS_DEFAULT_REGION": os.environ.get("AWS_DEFAULT_REGION", REGION_DEFAULT),
    }

    lineas = DESTINO.read_text(encoding="utf-8").splitlines() if DESTINO.is_file() else []
    resultado = [
        linea
        for linea in lineas
        if not any(linea.strip().startswith(f"{nombre}=") for nombre in nuevas)
    ]
    resultado.extend(f"{nombre}={valor}" for nombre, valor in nuevas.items())

    DESTINO.write_text("\n".join(resultado) + "\n", encoding="utf-8")
    os.chmod(DESTINO, 0o600)
    print(json.dumps({"estado": "ok", "variables_actualizadas": sorted(nuevas)}))


if __name__ == "__main__":
    main()
