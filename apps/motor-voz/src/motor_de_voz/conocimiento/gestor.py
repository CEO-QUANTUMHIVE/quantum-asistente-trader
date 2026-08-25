"""Gestor de conocimiento de trading: carga bajo demanda, nunca todo en el prompt."""

from __future__ import annotations

import logging
from pathlib import Path

logger = logging.getLogger("motor-de-voz.conocimiento")

_DIR = Path(__file__).parent
_DIR_HABILIDADES = Path(__file__).parent.parent / "habilidades"
_DIR_ESTRATEGIAS = Path(__file__).parent.parent / "estrategias"

# Índice de temas disponibles: nombre_corto -> archivo
TEMAS: dict[str, str] = {
    "psicologia": "psicologia.md",
    "disciplina": "disciplina.md",
    "gestion_riesgo": "gestion_riesgo.md",
    "estructura_mercado": "estructura_mercado.md",
    "accion_precio": "accion_precio.md",
    "patrones_grafico": "patrones_grafico.md",
    "indicadores": "indicadores.md",
    "sesiones": "sesiones.md",
    "errores_comunes": "errores_comunes.md",
    "multi_temporalidad": "multi_temporalidad.md",
    "volumen": "volumen.md",
    "glosario": "glosario.md",
}

# Temas que el modelo puede necesitar según la situación
TEMAS_POR_SITUACION: dict[str, list[str]] = {
    "analizar": ["estructura_mercado", "accion_precio", "patrones_grafico", "multi_temporalidad"],
    "indicadores": ["indicadores", "accion_precio"],
    "entrada": ["accion_precio", "patrones_grafico", "gestion_riesgo", "estructura_mercado"],
    "riesgo": ["gestion_riesgo", "disciplina"],
    "emociones": ["psicologia", "disciplina", "errores_comunes"],
    "perdida": ["psicologia", "errores_comunes", "gestion_riesgo"],
    "venganza": ["psicologia", "disciplina"],
    "horario": ["sesiones", "disciplina"],
    "volumen": ["volumen", "accion_precio"],
    "temporalidad": ["multi_temporalidad", "estructura_mercado"],
    "setup": ["accion_precio", "patrones_grafico", "estructura_mercado", "indicadores"],
    "definicion": ["glosario"],
}


def listar_temas() -> list[str]:
    """Devuelve la lista de temas disponibles."""
    return list(TEMAS.keys())


def cargar_tema(tema: str) -> str:
    """Carga un tema específico. Devuelve el contenido o un error."""
    archivo = TEMAS.get(tema)
    if not archivo:
        disponibles = ", ".join(sorted(TEMAS.keys()))
        return f"Tema '{tema}' no encontrado. Disponibles: {disponibles}"

    ruta = _DIR / archivo
    if not ruta.exists():
        return f"Archivo '{archivo}' no encontrado en {ruta}"

    contenido = ruta.read_text(encoding="utf-8").strip()
    logger.info("conocimiento cargado | tema=%s chars=%d", tema, len(contenido))
    return contenido


def cargar_por_situacion(situacion: str) -> str:
    """Carga los temas relevantes para una situación específica."""
    temas = TEMAS_POR_SITUACION.get(situacion.lower())
    if not temas:
        return (
            f"Situación '{situacion}' no reconocida. "
            f"Disponibles: {', '.join(sorted(TEMAS_POR_SITUACION.keys()))}"
        )

    bloques: list[str] = []
    for tema in temas:
        contenido = cargar_tema(tema)
        if contenido and not contenido.startswith("Tema "):
            bloques.append(f"## {tema.replace('_', ' ').title()}\n\n{contenido}")

    if not bloques:
        return f"No pude cargar el conocimiento para '{situacion}'."

    return "\n\n---\n\n".join(bloques)


def listar_habilidades() -> list[str]:
    """Devuelve la lista de habilidades disponibles."""
    if not _DIR_HABILIDADES.exists():
        return []
    return [f.stem for f in _DIR_HABILIDADES.glob("*.md")]


def cargar_habilidad(nombre: str) -> str:
    """Carga una habilidad específica."""
    ruta = _DIR_HABILIDADES / f"{nombre}.md"
    if not ruta.exists():
        disponibles = ", ".join(listar_habilidades())
        return f"Habilidad '{nombre}' no encontrada. Disponibles: {disponibles}"
    contenido = ruta.read_text(encoding="utf-8").strip()
    logger.info("habilidad cargada | nombre=%s chars=%d", nombre, len(contenido))
    return contenido


def listar_estrategias() -> list[str]:
    """Devuelve la lista de estrategias disponibles."""
    if not _DIR_ESTRATEGIAS.exists():
        return []
    return [f.stem for f in _DIR_ESTRATEGIAS.glob("*.json")]


def cargar_estrategia(nombre: str) -> str:
    """Carga una estrategia específica."""
    ruta = _DIR_ESTRATEGIAS / f"{nombre}.json"
    if not ruta.exists():
        disponibles = ", ".join(listar_estrategias())
        return f"Estrategia '{nombre}' no encontrada. Disponibles: {disponibles}"
    contenido = ruta.read_text(encoding="utf-8").strip()
    logger.info("estrategia cargada | nombre=%s chars=%d", nombre, len(contenido))
    return contenido
