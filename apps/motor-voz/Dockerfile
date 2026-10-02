# Motor de voz del asistente trader (paquete motor_de_voz) en contenedor.
#
# Es el motor que corre en GCP como quantum-trader-api.service +
# quantum-trader-worker.service; en la VM de Oracle corre como dos containers
# con la misma imagen y distinto CMD:
#
#   docker run ... qh-trader-motor              # python -m motor_de_voz.api
#   docker run ... qh-trader-motor python -m motor_de_voz.agente start
#
# El codigo entra por PYTHONPATH y no por pip install: asi los .md de
# conocimiento/ y habilidades/ viajan tal cual estan en el repo, sin depender
# de lo que el empaquetado decida incluir.
FROM python:3.12-slim

ENV PIP_NO_CACHE_DIR=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/app/src

WORKDIR /app

# Mismas dependencias que pyproject.toml (grupo base). Los extras cubren los
# imports de motores.py (google, openai, silero) y de providers/llm_bedrock.py
# (aws) aunque el .env del servidor no los use todos.
RUN pip install --no-cache-dir \
    "livekit-agents[aws,fishaudio,google,groq,openai,silero]~=1.6" \
    "livekit-api>=1.0" \
    "python-dotenv>=1.0"

COPY src ./src
COPY quantum-trader-prompt.md /app/quantum-trader-prompt.md

EXPOSE 8082 8081

CMD ["python", "-m", "motor_de_voz.api"]
