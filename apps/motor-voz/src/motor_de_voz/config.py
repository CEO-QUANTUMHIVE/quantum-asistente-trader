"""Unico punto del motor que lee variables de entorno.

Ningun otro modulo debe llamar a os.environ. Todo recibe un Config.
"""

from __future__ import annotations

import json
import os
import pathlib
from dataclasses import dataclass

from dotenv import load_dotenv

load_dotenv()

OBLIGATORIAS = (
    "LIVEKIT_URL",
    "LIVEKIT_API_KEY",
    "LIVEKIT_API_SECRET",
)


VOCABULARIO_DE_MARCA = (
    "Conversacion en espanol rioplatense sobre QuantumHive: paginas web "
    "inteligentes, empleado virtual, catalogo vivo, avatar y clonacion de voz."
)
"""Pista de vocabulario para Whisper.

Sin esto, Groq transcribe la marca como "quantum high". Verificado el
2026-08-08 con una grabacion real de 60 segundos. Whisper usa este texto
como contexto previo y corrige los nombres propios.

CAMBIALO POR EL DE TU PRODUCTO. Poner aca los nombres propios que tu agente
va a escuchar seguido —tu marca, tus productos, los terminos del rubro— es la
diferencia entre que los transcriba bien o los invente.
"""

PROMPT_POR_DEFECTO = (
    "Sos un asistente que atiende por voz. Hablás español rioplatense, de vos, "
    "con acento argentino natural: entonación del Río de la Plata. "
    "Contestás corto, con iniciativa, y preguntás cuando algo no está claro."
)

# Voz de Fish por defecto: "Argentino" de la biblioteca de Fish (español,
# masculino, joven; la pagina publica la describe como "Adolecente argentino").
# Revisada el 20/12/2026 en fish.audio/m/86c0c042702843dbad916e916caac9ad. Sin
# voz, Fish usa la suya por defecto, que no es rioplatense: por eso sonaba
# "a ingles traducido". FISH_VOICE_ID=default vuelve a la de Fish.
VOZ_FISH_ARGENTINO = "86c0c042702843dbad916e916caac9ad"


def voz_fish(valor: str) -> str:
    """La voz que va a Fish: la del .env, la argentina si no hay, o ninguna con 'default'."""
    v = (valor or "").strip()
    if not v:
        return VOZ_FISH_ARGENTINO
    return "" if v.lower() == "default" else v
"""Quien es el agente, si nadie lo define.

Es a proposito lo mas generico posible: cada producto pone el suyo en
`AGENTE_PROMPT`. Ver docs/recetas/.
"""

SALUDO_POR_DEFECTO = "Saluda en una sola oracion corta y ofrece ayuda."
"""Instruccion para el primer turno, no un texto literal.

Un texto fijo suena a contestador automatico. Una instruccion la interpreta
el modelo y sale distinta cada vez, como una persona.
"""


class ConfigInvalida(RuntimeError):
    """El entorno no tiene lo minimo para arrancar el motor."""


@dataclass(frozen=True)
class Config:
    groq_api_key: str
    fish_api_key: str
    livekit_url: str
    livekit_api_key: str
    livekit_api_secret: str
    stt_model: str
    llm_model: str
    fish_model: str
    fish_latency_mode: str
    fish_voice_id: str
    fish_speed: float
    fish_temperature: float
    idioma: str
    stt_prompt: str
    max_session_seconds: int
    max_sesiones_por_ip_hora: int
    max_sesiones_por_dia: int
    api_puerto: int
    # Vacio = todas las interfaces (servidor). La app de escritorio que trae
    # el motor adentro pone 127.0.0.1: la API emite tokens y no tiene por que
    # quedar a la vista del resto de la red de la casa.
    api_host: str
    # A que agente despacha la API cada sala. Vacio = el nombre del producto.
    # Cuando cada PC corre su propio agente, cada uno se anota con un nombre
    # propio: si no, LiveKit le pasa la sala de uno al agente de otra PC.
    agente_dispatch: str
    # Cuando el agente decide que el visitante empezo y termino de hablar.
    # Se ajustan a oido, no por calculo, y valen para los tres motores.
    vad_silencio_ms: int
    vad_relleno_ms: int
    vad_umbral: float
    # Cual de los tres motores corre. Es la unica decision que cambia todo
    # lo demas: pipeline usa STT + LLM + TTS por separado; gemini y openai
    # son voz a voz y no pasan por texto.
    motor: str
    # Que LLM usa el motor "pipeline". groq es el default (Groq LLM, gratis
    # arriba); bedrock cambia solo esta pieza por Claude via AWS Bedrock, sin
    # tocar el STT (sigue siendo Groq) ni el TTS (sigue siendo Fish).
    llm_proveedor: str
    bedrock_model: str
    # LLM_PROVEEDOR=openai: el modelo de OpenAI que conversa (OPENAI_LLM_MODEL).
    openai_llm_model: str
    aws_access_key_id: str
    aws_secret_access_key: str
    aws_region: str
    # Quien es el agente y como abre la conversacion.
    prompt: str
    saludo: str
    herramientas_escritorio: bool
    herramientas_trader: bool
    # Que productos pueden pedir un token, y con que clave. La clave ES la
    # identidad: quien la tiene, es ese producto y solo ese. Mapea
    # clave -> nombre del agente, que es al reves de como se declara.
    productos: dict[str, str]
    # Plan medio - Gemini Live. Con gcp_project va por Vertex AI y consume
    # creditos de Google Cloud; con google_api_key es pago por uso.
    gemini_model: str
    gemini_voice: str
    gemini_temperature: float
    google_api_key: str
    gcp_project: str
    gcp_location: str
    # Plan premium - OpenAI Realtime. Con azure_endpoint consume creditos de
    # Azure; con openai_api_key es pago por uso.
    openai_model: str
    openai_voice: str
    openai_api_key: str
    azure_endpoint: str
    azure_deployment: str
    azure_api_key: str
    # Modo sin voz: el agente oye (STT) y piensa (LLM) pero no habla (TTS). Util
    # mientras no hay creditos del TTS o para conversaciones solo por chat.
    sin_voz: bool
    # Memoria persistente en Postgres (Neon). Vacio = el agente arranca sin
    # memoria (cada sesion empieza limpia, como antes de este cambio).
    database_url: str
    # Modelo del modo ensenanza (boton Aprender), el unico que ve la pantalla.
    # Proveedor y modelo intercambiables: hoy Groq, despues Anthropic (bedrock)
    # u otro con vision. Vacios = el mismo LLM de texto.
    vision_proveedor: str = ""
    vision_modelo: str = ""


def cargar(entorno: dict[str, str] | None = None) -> Config:
    e = dict(os.environ) if entorno is None else entorno
    motor = e.get("MOTOR", "pipeline").strip().lower()
    solo_api = (e.get("SOLO_API") or "").strip().lower() in {"1", "true", "si", "sí"}
    sin_voz = (e.get("SIN_VOZ") or "").strip().lower() in {"1", "true", "si", "sí"}

    faltantes = [n for n in OBLIGATORIAS if not (e.get(n) or "").strip()]
    if solo_api:
        pass
    elif motor == "pipeline":
        # Con SIN_VOZ=1 el TTS no se usa, asi que FISH_API_KEY deja de hacer
        # falta: el agente responde solo por chat de texto.
        pipeline_obligatorias = ("GROQ_API_KEY",) if sin_voz else ("GROQ_API_KEY", "FISH_API_KEY")
        faltantes.extend(
            n for n in pipeline_obligatorias if not (e.get(n) or "").strip()
        )
        if "openai" in {
            (e.get("LLM_PROVEEDOR", "groq").strip().lower()),
            (e.get("VISION_LLM_PROVEEDOR") or "").strip().lower(),
        }:
            faltantes.extend(
                n for n in ("OPENAI_API_KEY", "OPENAI_LLM_MODEL") if not (e.get(n) or "").strip()
            )
        if "bedrock" in {
            (e.get("LLM_PROVEEDOR", "groq").strip().lower()),
            (e.get("VISION_LLM_PROVEEDOR") or "").strip().lower(),
        }:
            faltantes.extend(
                n
                for n in ("AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY")
                if not (e.get(n) or "").strip()
            )
    elif motor == "gemini" and not (
        (e.get("GCP_PROJECT") or "").strip() or (e.get("GOOGLE_API_KEY") or "").strip()
    ):
        faltantes.append("GCP_PROJECT o GOOGLE_API_KEY")
    elif motor == "openai":
        usa_azure = bool((e.get("AZURE_OPENAI_ENDPOINT") or "").strip())
        if usa_azure:
            faltantes.extend(
                n
                for n in ("AZURE_OPENAI_DEPLOYMENT", "AZURE_OPENAI_API_KEY")
                if not (e.get(n) or "").strip()
            )
        elif not (e.get("OPENAI_API_KEY") or "").strip():
            faltantes.append("AZURE_OPENAI_ENDPOINT o OPENAI_API_KEY")
    if faltantes:
        raise ConfigInvalida(
            "Faltan variables de entorno obligatorias: "
            + ", ".join(faltantes)
            + ". Copiar .env.example a .env y completarlas."
        )

    return Config(
        groq_api_key=(e.get("GROQ_API_KEY") or "").strip(),
        fish_api_key=(e.get("FISH_API_KEY") or "").strip(),
        livekit_url=e["LIVEKIT_URL"].strip(),
        livekit_api_key=e["LIVEKIT_API_KEY"].strip(),
        livekit_api_secret=e["LIVEKIT_API_SECRET"].strip(),
        stt_model=e.get("GROQ_STT_MODEL", "whisper-large-v3-turbo"),
        llm_model=e.get("GROQ_LLM_MODEL", "openai/gpt-oss-20b"),
        stt_prompt=e.get("STT_PROMPT", VOCABULARIO_DE_MARCA),
        fish_model=e.get("FISH_MODEL", "s2.1-pro"),
        fish_latency_mode=e.get("FISH_LATENCY_MODE", "low"),
        fish_speed=float(e.get("FISH_SPEED", "1.25")),
        fish_temperature=float(e.get("FISH_TEMPERATURE", "1.0")),
        fish_voice_id=voz_fish(e.get("FISH_VOICE_ID", "")),
        idioma=e.get("IDIOMA", "es"),
        max_session_seconds=int(e.get("MAX_SESSION_SECONDS", "240")),
        max_sesiones_por_ip_hora=int(e.get("MAX_SESSIONS_PER_IP_HOUR", "20")),
        max_sesiones_por_dia=int(e.get("MAX_SESSIONS_PER_DAY", "300")),
        api_puerto=int(e.get("PORT") or e.get("API_PUERTO") or "8080"),
        api_host=(e.get("API_HOST") or "").strip(),
        agente_dispatch=(e.get("LIVEKIT_AGENT_NAME") or "").strip(),
        # Los defaults de los tres motores cortan demasiado rapido: con un
        # ruido de fondo el agente se callaba creyendo que le hablaban.
        # 900 ms de silencio antes de dar el turno por terminado y un
        # umbral mas alto que el default (0.5) son los valores que ya venia
        # usando QUANTUM-ASISTENTE- con Gemini Live.
        vad_silencio_ms=int(e.get("VAD_SILENCIO_MS", "900")),
        vad_relleno_ms=int(e.get("VAD_RELLENO_MS", "300")),
        vad_umbral=float(e.get("VAD_UMBRAL", "0.6")),
        motor=motor,
        llm_proveedor=e.get("LLM_PROVEEDOR", "groq").strip().lower(),
        bedrock_model=e.get("BEDROCK_MODEL_ID", "us.anthropic.claude-opus-4-5-20251101-v1:0"),
        openai_llm_model=(e.get("OPENAI_LLM_MODEL") or "").strip(),
        aws_access_key_id=e.get("AWS_ACCESS_KEY_ID", ""),
        aws_secret_access_key=e.get("AWS_SECRET_ACCESS_KEY", ""),
        aws_region=e.get("AWS_DEFAULT_REGION", "us-east-1"),
        # El prompt puede venir en la variable o en un archivo. Lo segundo es
        # lo comodo cuando es largo: un .env con un prompt de treinta lineas
        # adentro es imposible de leer y de versionar.
        prompt=_leer_prompt(e),
        saludo=e.get("AGENTE_SALUDO", SALUDO_POR_DEFECTO),
        herramientas_escritorio=e.get("HERRAMIENTAS_ESCRITORIO", "").strip().lower()
        in {"1", "true", "si", "sí"},
        herramientas_trader=e.get("HERRAMIENTAS_TRADER", "").strip().lower()
        in {"1", "true", "si", "sí"},
        productos=_leer_productos(e),
        gemini_model=e.get("GEMINI_MODEL", "gemini-live-2.5-flash-native-audio"),
        gemini_voice=e.get("GEMINI_VOICE", "Puck"),
        gemini_temperature=float(e.get("GEMINI_TEMPERATURE", "0.8")),
        google_api_key=e.get("GOOGLE_API_KEY", ""),
        gcp_project=e.get("GCP_PROJECT", ""),
        gcp_location=e.get("GCP_LOCATION", "us-east4"),
        openai_model=e.get("OPENAI_REALTIME_MODEL", "gpt-realtime-2.1"),
        openai_voice=e.get("OPENAI_VOICE", "alloy"),
        openai_api_key=e.get("OPENAI_API_KEY", ""),
        azure_endpoint=e.get("AZURE_OPENAI_ENDPOINT", ""),
        azure_deployment=e.get("AZURE_OPENAI_DEPLOYMENT", ""),
        azure_api_key=e.get("AZURE_OPENAI_API_KEY", ""),
        sin_voz=sin_voz,
        database_url=(e.get("DATABASE_URL") or "").strip(),
        vision_proveedor=(e.get("VISION_LLM_PROVEEDOR") or "").strip().lower(),
        vision_modelo=(e.get("VISION_LLM_MODEL") or "").strip(),
    )


def _leer_productos(e: dict[str, str]) -> dict[str, str]:
    """Los productos habilitados, en un mapa clave -> agente.

    Se declara al reves de como se usa, porque asi se lee mejor:

        PRODUCTOS={"quantum-asistente": "clave-larga", "receptor": "otra"}

    Y se da vuelta acá, porque al pedir un token lo que llega es la clave y
    hay que averiguar de quien es.

    Vacio es valido: un worker que solo corre el agente no necesita emitir
    tokens. Recien la API se queja si no hay ninguno.
    """
    crudo = (e.get("PRODUCTOS") or "").strip()
    archivo = (e.get("PRODUCTOS_ARCHIVO") or "").strip()
    if archivo:
        ruta = pathlib.Path(archivo)
        if not ruta.is_file():
            raise ConfigInvalida(f"PRODUCTOS_ARCHIVO apunta a '{archivo}' y ahi no hay nada.")
        crudo = ruta.read_text(encoding="utf-8")
    if not crudo:
        return {}

    try:
        declarados = json.loads(crudo)
    except json.JSONDecodeError as exc:
        raise ConfigInvalida(f"PRODUCTOS no es JSON valido: {exc}") from None
    if not isinstance(declarados, dict):
        raise ConfigInvalida('PRODUCTOS tiene que ser un objeto: {"agente": "clave"}.')

    por_clave: dict[str, str] = {}
    for agente, clave in declarados.items():
        clave = str(clave).strip()
        if not clave:
            raise ConfigInvalida(f"El producto '{agente}' no tiene clave.")
        if clave in por_clave:
            # Dos productos con la misma clave es un agujero silencioso: el
            # segundo se lleva el agente del primero sin que nada avise.
            raise ConfigInvalida(
                f"'{agente}' y '{por_clave[clave]}' comparten la misma clave. "
                "Cada producto necesita la suya."
            )
        por_clave[clave] = str(agente).strip()
    return por_clave


def _leer_prompt(e: dict[str, str]) -> str:
    """El prompt, de la variable o del archivo que ella apunte."""
    archivo = (e.get("AGENTE_PROMPT_ARCHIVO") or "").strip()
    if archivo:
        ruta = pathlib.Path(archivo)
        if not ruta.is_file():
            raise ConfigInvalida(
                f"AGENTE_PROMPT_ARCHIVO apunta a '{archivo}' y ese archivo no existe. "
                "Un agente sin prompt contesta cualquier cosa, asi que se falla aca "
                "y no en la primera conversacion."
            )
        return ruta.read_text(encoding="utf-8").strip()
    return (e.get("AGENTE_PROMPT") or "").strip() or PROMPT_POR_DEFECTO
