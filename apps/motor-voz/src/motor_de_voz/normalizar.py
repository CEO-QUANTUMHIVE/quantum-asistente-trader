"""Convierte el texto del LLM en texto que se puede pronunciar.

El TTS lee literal: ante "24/7" pronuncia "veinticuatro septimo", y ante
"$1500" dice "dolar mil quinientos". Pedirle al LLM que escriba bien no
alcanza — falla una de cada varias veces, y en produccion eso son errores
delante de clientes. Se normaliza en codigo, que siempre acierta.

Este modulo es texto puro: no sabe que existe la voz ni LiveKit.
"""

from __future__ import annotations

import re

UNIDADES = (
    "cero", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho",
    "nueve", "diez", "once", "doce", "trece", "catorce", "quince", "dieciséis",
    "diecisiete", "dieciocho", "diecinueve", "veinte", "veintiuno", "veintidós",
    "veintitrés", "veinticuatro", "veinticinco", "veintiséis", "veintisiete",
    "veintiocho", "veintinueve",
)
DECENAS = ("", "", "", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta",
           "ochenta", "noventa")
CENTENAS = ("", "ciento", "doscientos", "trescientos", "cuatrocientos",
            "quinientos", "seiscientos", "setecientos", "ochocientos", "novecientos")

# Patrones que el TTS pronuncia mal si llegan tal cual.
ABREVIATURAS = (
    (r"\b24\s*/\s*7\b", "las veinticuatro horas"),
    (r"\b24\s*hs?\b", "veinticuatro horas"),
    (r"\bhs\b", "horas"),
    (r"\bhr?s?\.", "horas"),
    (r"\baprox\b\.?", "aproximadamente"),
    (r"\betc\b\.?", "etcétera"),
    (r"\bp/\b", "para"),
    (r"\bc/u\b", "cada uno"),
    (r"\bx\b", "por"),
    (r"\bN°|\bNro\b\.?|\bnº", "número"),
)

# Todo lo que no sea letra, numero, espacio o puntuacion hablable se borra.
# Se conservan los signos de entonacion porque son la partitura del TTS.
PERMITIDOS = re.compile(r"[^0-9A-Za-zÁÉÍÓÚÜÑáéíóúüñ\s\.,;:¿\?¡!'\-]")
ESPACIOS = re.compile(r"[ \t]+")


def numero_en_palabras(n: int) -> str:
    """Deletrea un entero en español, hasta los billones.

    Los millones hacen falta: un ticket de MT5 tiene nueve cifras, y antes
    salia tal cual, en cifras, para que el TTS lo leyera como pudiera.
    """
    if n < 0:
        return "menos " + numero_en_palabras(-n)
    if n < 30:
        return UNIDADES[n]
    if n < 100:
        d, u = divmod(n, 10)
        return DECENAS[d] + (f" y {UNIDADES[u]}" if u else "")
    if n == 100:
        return "cien"
    if n < 1000:
        c, r = divmod(n, 100)
        return CENTENAS[c] + (f" {numero_en_palabras(r)}" if r else "")
    if n < 1_000_000:
        miles, r = divmod(n, 1000)
        cabeza = "mil" if miles == 1 else f"{_apocope(numero_en_palabras(miles))} mil"
        return cabeza + (f" {numero_en_palabras(r)}" if r else "")
    if n < 1_000_000_000_000:
        millones, r = divmod(n, 1_000_000)
        if millones == 1:
            cabeza = "un millón"
        else:
            cabeza = f"{_apocope(numero_en_palabras(millones))} millones"
        return cabeza + (f" {numero_en_palabras(r)}" if r else "")
    return " ".join(UNIDADES[int(d)] for d in str(n))


def _apocope(palabras: str) -> str:
    """Delante de "mil" o "millones": veintiún mil, ciento un mil, no "uno mil"."""
    if palabras.endswith("veintiuno"):
        return palabras[: -len("veintiuno")] + "veintiún"
    if palabras.endswith("uno"):
        return palabras[:-1]
    return palabras


# Un numero con separadores. La primera forma son los miles separados con
# espacio, como los muestra MT5 ("101 461,80"); el (?!\d) evita pegar dos
# numeros distintos ("10 604420439" son el lote y el ticket).
NUMERO = re.compile(r"\d{1,3}(?:[   ]\d{3})+(?:[.,]\d+)?(?!\d)|\d+(?:[.,]\d+)*")


def _partes(crudo: str) -> tuple[str, str]:
    """Separa entero y decimales, sin importar si viene en formato ES o EN.

    Con punto y coma a la vez, el ultimo de los dos es el decimal. Con uno
    solo, grupos de tres cifras son miles (1.500, 1.234.567) y cualquier otra
    cosa es decimal (48348,01 o 1.0850). "1.085" queda como mil ochenta y
    cinco: es ambiguo, y era lo que ya hacia.
    """
    s = re.sub(r"[   ]", "", crudo)
    if "." in s and "," in s:
        decimal = "." if s.rfind(".") > s.rfind(",") else ","
        entero, _, fraccion = s.rpartition(decimal)
        return re.sub(r"[.,]", "", entero), fraccion
    separador = "." if "." in s else "," if "," in s else ""
    if not separador:
        return s, ""
    grupos = s.split(separador)
    if grupos[0] != "0" and len(grupos[0]) <= 3 and all(len(g) == 3 for g in grupos[1:]):
        return "".join(grupos), ""
    if len(grupos) == 2:
        return grupos[0], grupos[1]
    return s.replace(separador, ""), ""


def _decimales(fraccion: str) -> str:
    """Los ceros de adelante se dicen: ,01 es "cero uno", no "uno"."""
    ceros = len(fraccion) - len(fraccion.lstrip("0"))
    resto = fraccion.lstrip("0")
    palabras = ["cero"] * ceros
    if resto:
        palabras.append(numero_en_palabras(int(resto)))
    return " ".join(palabras) if palabras else "cero"


def _numero(m: re.Match[str]) -> str:
    entero, fraccion = _partes(m.group())
    texto = numero_en_palabras(int(entero))
    if fraccion:
        texto += " coma " + _decimales(fraccion)
    return f" {texto} "


def _hora(m: re.Match[str]) -> str:
    h, mi = int(m.group(1)), int(m.group(2))
    if mi == 0:
        return f"{numero_en_palabras(h)} en punto"
    if mi == 30:
        return f"{numero_en_palabras(h)} y media"
    if mi == 15:
        return f"{numero_en_palabras(h)} y cuarto"
    return f"{numero_en_palabras(h)} y {numero_en_palabras(mi)}"


def normalizar(texto: str) -> str:
    """Deja el texto listo para que el TTS lo lea sin equivocarse."""
    t = texto

    for patron, reemplazo in ABREVIATURAS:
        t = re.sub(patron, reemplazo, t, flags=re.IGNORECASE)

    t = re.sub(r"\b(\d{1,2}):(\d{2})\b", _hora, t)          # 14:30 -> catorce y media
    t = re.sub(r"(\d)\s*%", lambda m: m.group(1) + " por ciento", t)
    t = re.sub(r"[$]\s*(\d)", lambda m: m.group(1), t)      # el "pesos" lo agrega abajo
    t = re.sub(r"\bUSD\b|\bU\$S\b", "dólares", t)

    # Miles y decimales en cualquier formato: ver `_partes`.
    t = NUMERO.sub(_numero, t)

    t = PERMITIDOS.sub(" ", t)
    t = ESPACIOS.sub(" ", t)
    # `_numero` rodea el numero de espacios para que "us30" no quede
    # "ustreinta"; delante de un signo ese espacio sobra.
    t = re.sub(r" ([.,;:?!])", r"\1", t)
    return t.strip()
