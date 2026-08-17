"""Configura secretos del Trader sin imprimirlos ni copiarlos al repositorio."""

from __future__ import annotations

import json
import os
import pathlib
import sys


DESTINO = pathlib.Path("/home/sergio/quantum-trader-worker/.env")
ORIGEN_LIVEKIT = pathlib.Path("/home/sergio/motor-voz/.env")


def leer_env(ruta: pathlib.Path) -> dict[str, str]:
    valores: dict[str, str] = {}
    for linea in ruta.read_text(encoding="utf-8").splitlines():
        limpia = linea.strip()
        if not limpia or limpia.startswith("#") or "=" not in limpia:
            continue
        nombre, valor = limpia.split("=", 1)
        valor = valor.strip()
        if len(valor) >= 2 and valor[0] == valor[-1] and valor[0] in "\"'":
            valor = valor[1:-1]
        valores[nombre.strip()] = valor
    return valores


def main() -> None:
    archivo_secreto = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else None
    if archivo_secreto is None:
        secretos = json.load(sys.stdin)
    else:
        try:
            secretos = json.loads(archivo_secreto.read_text(encoding="utf-8"))
        finally:
            archivo_secreto.unlink(missing_ok=True)
    anteriores = leer_env(ORIGEN_LIVEKIT)
    requeridos = ("LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET")
    faltantes = [nombre for nombre in requeridos if not anteriores.get(nombre)]
    if faltantes:
        raise SystemExit("Faltan credenciales LiveKit en el servidor.")

    producto = str(secretos["product_key"]).strip()
    azure = str(secretos["azure_key"]).strip()
    if len(producto) < 32 or len(azure) < 32:
        raise SystemExit("Las claves recibidas no tienen una longitud valida.")

    valores = {
        "LIVEKIT_URL": anteriores["LIVEKIT_URL"],
        "LIVEKIT_API_KEY": anteriores["LIVEKIT_API_KEY"],
        "LIVEKIT_API_SECRET": anteriores["LIVEKIT_API_SECRET"],
        "LIVEKIT_AGENT_NAME": "quantum-trader",
        "MOTOR": "openai",
        "PRODUCTOS": json.dumps({"quantum-trader": producto}, separators=(",", ":")),
        "API_PUERTO": "8082",
        "AGENTE_HTTP_PORT": "8083",
        "AGENTE_PROMPT_ARCHIVO": "/home/sergio/quantum-trader-worker/quantum-trader-prompt.md",
        "AGENTE_SALUDO": "Saluda brevemente como Quantum Asistente Trader y pregunta que mercado quiere analizar.",
        "HERRAMIENTAS_ESCRITORIO": "1",
        "HERRAMIENTAS_TRADER": "1",
        "AZURE_OPENAI_ENDPOINT": "https://quantumhive-trader-voice-20260813.openai.azure.com/",
        "AZURE_OPENAI_DEPLOYMENT": "gpt-realtime-trader-temporal",
        "AZURE_OPENAI_API_KEY": azure,
        "OPENAI_REALTIME_MODEL": "gpt-realtime-2.1",
        "OPENAI_VOICE": "marin",
        "AGENTE_PROCESOS_OCIOSOS": "0",
        "AGENTE_AVISO_MEMORIA_MB": "600",
        "AGENTE_PALABRAS_INTERRUPCION": "2",
        "AGENTE_DURACION_INTERRUPCION": "0.6",
        "VAD_SILENCIO_MS": "900",
        "VAD_RELLENO_MS": "300",
        "VAD_UMBRAL": "0.6",
    }

    contenido = "\n".join(f"{nombre}={valor}" for nombre, valor in valores.items()) + "\n"
    DESTINO.write_text(contenido, encoding="utf-8")
    os.chmod(DESTINO, 0o600)
    print(json.dumps({"estado": "ok", "agente": "quantum-trader", "api_puerto": 8082}))


if __name__ == "__main__":
    main()
