# Motor de voz

Código fuente del motor de voz de Quantum Asistente Trader: el paquete Python
`motor_de_voz` que corre en la VM `motor-voz-agente` (GCP, zona `us-east1-b`)
como dos servicios systemd — antes vivía solo ahí, editado por SSH; ahora está
versionado acá.

`motor_de_voz` es genérico ("tres motores intercambiables detrás de una sola
interfaz": `pipeline` = Groq STT + LLM + Fish Audio TTS, `gemini` = Gemini
Live, `openai` = Azure OpenAI Realtime / OpenAI directo). Este directorio es
el despliegue específico de Quantum Asistente Trader, con sus propias
herramientas (`herramientas_escritorio.py`) y su propio prompt
(`quantum-trader-prompt.md`).

## Qué NO está acá

- **`.env` real** — vive únicamente en `/home/sergio/quantum-trader-worker/.env`
  del servidor. No se commitea, no se genera al compilar ni empaquetar nada de
  este repo. Ver `.env.example` para las variables que hacen falta.
- **Credenciales de ningún tipo.**

## Arquitectura en la VM

| Servicio systemd | Comando | Puerto |
| --- | --- | --- |
| `quantum-trader-worker.service` | `python -m motor_de_voz.agente start` | agente LiveKit (se une a la sala) |
| `quantum-trader-api.service` | `python -m motor_de_voz.api` | emite el JWT de LiveKit (`/api/token`) |

Ambos comparten el mismo `.env` y el mismo entorno virtual
(`/home/sergio/quantum-trader-worker/.venv`).

La señalización real de LiveKit (`wss://voz.quantumhive.com.ar`) corre en una
VM **distinta** (`livekit-quantumhive`, servicio `livekit.service`) — ese
componente no vive en este repo.

## AWS Bedrock

`LLM_PROVEEDOR=bedrock` en el `.env` (default `groq`) hace que el motor
`pipeline` use Claude vía Bedrock (`providers/llm_bedrock.py`) en vez de Groq
para el LLM — el STT sigue siendo Groq y el TTS sigue siendo Fish, no
cambian. `BEDROCK_MODEL_ID` elige el modelo (default el inference profile de
Opus 4.5; cambiar a `us.anthropic.claude-sonnet-4-5-20250929-v1:0` si Opus
resulta pesado en la práctica).

Las credenciales de Bedrock en el `.env` del servidor son de un usuario IAM
dedicado, `quantum-trader-bedrock`, con una única policy inline
(`BedrockInvokeClaudeVerificados`) acotada a `bedrock:InvokeModel` /
`InvokeModelWithResponseStream` sobre los dos modelos ya verificados con
invocación real (Opus 4.5, Sonnet 4.5) — nunca "todo Anthropic", y nunca las
credenciales root de la cuenta. Para rotar o volver a generar la access key:

```bash
aws iam create-access-key --user-name quantum-trader-bedrock --output json > key.json
gcloud compute scp key.json motor-voz-agente:/home/sergio/access-key-temp.json --zone=us-east1-b --tunnel-through-iap
gcloud compute ssh motor-voz-agente --zone=us-east1-b --tunnel-through-iap \
  --command="cd /home/sergio/quantum-trader-worker && .venv/bin/python actualizar-credenciales-aws.py /home/sergio/access-key-temp.json"
rm key.json   # nunca queda en el repo ni en el historial de shell
sudo systemctl restart quantum-trader-worker.service quantum-trader-api.service
```

`actualizar-credenciales-aws.py` solo reemplaza `AWS_ACCESS_KEY_ID`,
`AWS_SECRET_ACCESS_KEY` y `AWS_DEFAULT_REGION` en el `.env` — no toca el resto
de las variables ni las imprime.

## Errores de herramientas

`_ejecutar()` en `herramientas_escritorio.py` genera un `trace_id`
(`TRADER-XXXX`) por llamada y lo manda en el payload del RPC. Si
`perform_rpc` falla por transporte (timeout o desconexión), devuelve un JSON
tipado (`RPC_TIMEOUT` / `RPC_ERROR`) en vez de dejar que la excepción se
propague. Si el RPC llega pero Electron falla al ejecutar la herramienta,
`ejecutarUna()` del lado desktop devuelve el mismo tipo de JSON
(`ELECTRON_ERROR` / `TRADINGVIEW_ERROR` / `MT5_ERROR` / `VALIDATION_ERROR`)
con el mismo `trace_id` — ver `apps/desktop/electron/main/errores-rpc.ts`.

## Desplegar un cambio

```powershell
powershell -ExecutionPolicy Bypass -File apps\motor-voz\DESPLEGAR-MOTOR-VOZ.ps1
```

Sube `src/` y `pyproject.toml` a la VM, reinstala dependencias en el venv
existente, reinicia los dos servicios systemd y corre un healthcheck contra
`/api/token`. No toca el `.env` del servidor.

## Desarrollo local

```bash
cd apps/motor-voz
pip install -e .
cp .env.example .env   # completar con credenciales de desarrollo, nunca reales de prod
python -m motor_de_voz.agente start
```

## Ver logs en producción

```bash
gcloud compute ssh motor-voz-agente --zone=us-east1-b --tunnel-through-iap \
  --command="journalctl -u quantum-trader-worker.service --since '5 minutes ago'"
```

`journalctl -f` corta el túnel IAP en unos segundos — sondear con `--since`
en vez de seguir el stream (ver `CLAUDE.md` en la raíz del repo).
