"""Qué herramientas van en cada pedido al LLM.

Medido en la PC (0.7.1): cada pedido a Groq llevaba unos 28.000 tokens, de los
que 19.500 eran las 95 herramientas enteras (trader_guardar_estrategia sola,
6.775 caracteres). Ahora va un núcleo fijo chico y, por turno, las que la
memoria vectorial encuentra para el mensaje (`memoria_herramientas`), más las
del turno anterior y las que se usaron hace poco. Si el modelo necesita otra,
llama `trader_buscar_herramientas` y queda disponible en la sesión. Mientras
el índice de vectores no está listo, se eligen por grupos de palabras.

QH_HERRAMIENTAS_TODAS=1 manda todas, como antes. QH_HERRAMIENTAS_POR_TURNO
cambia cuántas trae la búsqueda (10 por defecto).

Este módulo no importa livekit para poder probarlo solo.
"""

from __future__ import annotations

import os
import re
import unicodedata
from collections.abc import Iterable
from typing import Any

# El núcleo que va siempre: estado de MT5 y precios, estrategia activa (los
# límites de riesgo), memoria, cerrar una posición y buscar más herramientas.
# Las órdenes, vayan o no en el pedido, pasan siempre por los límites en la app.
BASE = frozenset({
    "trader_estado_mt5", "trader_mt5", "trader_perfil", "trader_consultar_memoria", "trader_activar_estrategia",
    "trader_obtener_quote", "trader_cerrar_posicion", "trader_buscar_herramientas",
})

GRUPOS: dict[str, frozenset[str]] = {
    "pc": frozenset({
        "abrir_url", "buscar_web", "abrir_aplicacion", "abrir_carpeta", "inspeccionar_pagina", "hacer_click",
        "escribir_en_pagina", "desplazar_pagina", "navegar_pagina", "inspeccionar_windows",
        "trader_buscar_en_pantalla", "trader_clickear_en_pantalla",
    }),
    "grafico": frozenset({
        "trader_capturar_estado", "trader_verificar_cambio", "trader_cambiar_simbolo", "trader_cambiar_temporalidad",
        "trader_multi_temporalidad", "trader_agregar_indicador", "trader_configurar_indicador",
        "trader_eliminar_indicador", "trader_mostrar_indicador", "trader_ocultar_indicador", "trader_dibujar_nivel",
        "trader_dibujar_linea_vertical", "trader_dibujar_tendencia", "trader_dibujar_fibonacci",
        "trader_dibujar_rectangulo", "trader_listar_pestanas", "trader_cambiar_pestana", "trader_nueva_pestana",
        "trader_cerrar_pestana", "trader_cambiar_layout", "trader_leer_watchlist", "trader_obtener_ohlcv",
        "trader_valores_indicadores", "trader_listar_alertas", "trader_eliminar_alertas", "trader_crear_alerta",
        "trader_listar_paneles", "trader_enfocar_panel", "trader_simbolo_panel", "trader_watchlist_agregar",
        "trader_watchlist_quitar", "trader_eliminar_dibujo", "trader_eliminar_todos_dibujos",
        "trader_dibujar_long_position", "trader_dibujar_short_position", "trader_analizar_grafico",
        "trader_analizar_tecnico", "trader_morning_brief", "trader_escanear_watchlist", "trader_preparar_workspace",
        "trader_preparar_operacion_completa", "trader_estructura_precio", "trader_leer_dibujos", "trader_fibonacci",
    }),
    "pine": frozenset({"trader_pine_leer", "trader_pine_establecer", "trader_pine_errores", "trader_pine_compilar"}),
    "replay": frozenset({
        "trader_replay_estado", "trader_replay_iniciar", "trader_replay_avanzar", "trader_replay_autoplay",
        "trader_replay_detener", "trader_strategy_resultados", "trader_strategy_operaciones",
    }),
    "bots": frozenset({
        "trader_generar_ea", "trader_cargar_ea", "trader_probar_ea", "trader_operar_ea", "trader_detener_ea",
        "trader_estado_ea", "trader_backtest", "trader_evaluar_backtest", "trader_noticias",
    }),
    "fabrica": frozenset({"trader_fabrica", "trader_fabrica_aprobar_real"}),
    "estrategias": frozenset({"trader_guardar_estrategia"}),
    "diario": frozenset({
        "trader_bitacora", "trader_bitacora_anotar", "trader_psicotrading", "trader_checkin_emocional",
        "trader_modo_sombra",
    }),
}

# Raíces sin acentos; se buscan como principio de palabra.
_PALABRAS: dict[str, tuple[str, ...]] = {
    "pc": ("web", "pagina", "internet", "google", "naveg", "carpeta", "aplicacion", "programa", "ventana",
           "click", "clic", "pantalla", "abri", "busca en"),
    "grafico": ("grafic", "tradingview", "indicador", "dibuj", "nivel", "linea", "fibo", "rectangul",
                "temporalidad", "pestan", "layout", "watchlist", "lista de seguimiento", "alerta", "panel",
                "soporte", "resistencia", "tendencia", "analiz", "analisis", "long", "short", "brief",
                "escane", "media movil", "rsi", "macd", "bollinger", "estocastico", "vela", "cambia a",
                "pone el", "mostra", "oculta", "fractal", "swing", "estructura", "maximo", "minimo",
                "retroceso", "50", "ves", "vez", "mira", "fijate"),
    "pine": ("pine", "script"),
    "replay": ("replay", "repeticion", "rebobin", "strategy tester"),
    "bots": ("bot", "ea", "eas", "expert", "robot", "backtest", "probador", "tester", "compil", "mql",
             "algoritm", "automatic", "noticia", "calendario", "nfp", "fomc", "cpi", "pausa"),
    "fabrica": ("fabrica", "propon", "resumen", "youtube", "notebook", "sombra", "demo", "sintetic", "deriv",
                "volatility", "boom", "crash", "propia", "registr", "filtro", "circuito", "real"),
    "estrategias": ("estrategia", "guarda", "regla", "limite", "riesgo", "ensen"),
    "diario": ("bitacora", "diario", "como me fue", "ganad", "perdi", "emocion", "psico", "ansi", "frustr",
               "nervio", "anota", "semana", "hoy opere", "racha", "sombra"),
}

POR_GRUPO = 4
"""Con índice, cuántas herramientas suma cada grupo nombrado por palabras."""

TURNOS_PRENDIDO = 6
"""Turnos que un grupo sigue prendido después de nombrarlo o usarlo."""


def _plano(texto: str) -> str:
    return unicodedata.normalize("NFKD", (texto or "").lower()).encode("ascii", "ignore").decode("ascii")


def grupos_del_texto(texto: str) -> set[str]:
    plano = " " + re.sub(r"[^a-z0-9 ]+", " ", _plano(texto)) + " "
    salida = set()
    for grupo, raices in _PALABRAS.items():
        if any(f" {r}" in plano for r in raices):
            salida.add(grupo)
    if "fabrica" in salida:
        salida.add("bots")
    return salida


def grupo_de(nombre: str) -> str | None:
    for grupo, nombres in GRUPOS.items():
        if nombre in nombres:
            return grupo
    return None


def nombre_de(tool: Any) -> str:
    return str(getattr(tool, "id", None) or getattr(getattr(tool, "info", None), "name", "") or "")


class Seleccion:
    """El estado de una sesión: qué herramientas y grupos están disponibles."""

    def __init__(self, todas: bool | None = None, por_turno: int | None = None) -> None:
        self.todas = os.environ.get("QH_HERRAMIENTAS_TODAS") == "1" if todas is None else todas
        self.por_turno = por_turno or int(os.environ.get("QH_HERRAMIENTAS_POR_TURNO") or 10)
        self.turno = 0
        self.indice: Any = None
        self._hasta: dict[str, int] = {}
        self._fijos: set[str] = set()
        self._sueltas: set[str] = set()
        self._anteriores: set[str] = set()
        self._este_turno: set[str] = set()
        self._ultimo_texto: str | None = None

    def prender(self, grupo: str, para_siempre: bool = False) -> bool:
        if grupo not in GRUPOS:
            return False
        if para_siempre:
            self._fijos.add(grupo)
        self._hasta[grupo] = max(self._hasta.get(grupo, 0), self.turno + TURNOS_PRENDIDO)
        return True

    def sumar(self, nombres: Iterable[str]) -> None:
        """Herramientas sueltas que pidió el modelo: quedan toda la sesión."""
        self._sueltas.update(nombres)

    def activos(self) -> set[str]:
        return self._fijos | {g for g, hasta in self._hasta.items() if hasta >= self.turno}

    def buscar(self, texto: str, vector: list[float] | None = None, k: int | None = None) -> list[str]:
        if self.indice is None or not len(self.indice):
            return []
        return [n for n, _ in self.indice.buscar(texto, vector, k=k or self.por_turno)]

    def elegir(self, tools: Iterable[Any], texto: str, usadas: Iterable[str] = (),
               vector: list[float] | None = None) -> list[Any]:
        """Las herramientas de este pedido. Cada mensaje nuevo cuenta un turno."""
        tools = list(tools)
        if self.todas:
            return tools
        usadas = set(usadas)
        con_indice = self.indice is not None and len(self.indice) > 0
        if texto != self._ultimo_texto:
            self.turno += 1
            self._ultimo_texto = texto
            self._anteriores = self._este_turno
            self._este_turno = set(self.buscar(texto, vector)) if con_indice else set()
            if con_indice:
                # Las palabras del mensaje suman, además del vector: de cada
                # grupo nombrado, sus mejores herramientas según el índice.
                ranking = [n for n, _ in self.indice.buscar(texto, vector, k=len(self.indice), minimo=-1.0)]
                for g in grupos_del_texto(texto):
                    mejores = [n for n in ranking if n in GRUPOS[g]][:POR_GRUPO]
                    self._este_turno.update(mejores or sorted(GRUPOS[g])[:POR_GRUPO])
            if not con_indice:
                for g in grupos_del_texto(texto):
                    self.prender(g)
        for nombre in usadas:
            g = grupo_de(nombre)
            if g and not con_indice:
                self.prender(g)
        permitidas = set(BASE) | self._este_turno | self._anteriores | usadas | self._sueltas
        for g in self.activos():
            permitidas |= GRUPOS[g]
        # Lo que no está en ningún grupo ni en el índice (herramientas nuevas) va siempre.
        return [t for t in tools if nombre_de(t) in permitidas
                or (grupo_de(nombre_de(t)) is None and not (con_indice and nombre_de(t) in self.indice.vectores))]


DESCRIPCION_MAS = (
    "Busca en la memoria de herramientas las que sirven para algo que necesitas y no tenes en este momento; "
    "quedan disponibles para el resto de la charla. que_necesito: en palabras (ej. 'dibujar un nivel en el "
    "grafico', 'probar un bot en el probador') o un grupo: pc, grafico, pine, replay, bots, fabrica, "
    "estrategias, diario. Usala antes de decir que no podes hacer algo."
)


def herramienta(seleccion: Seleccion) -> Any:
    from livekit.agents import llm

    @llm.function_tool(description=DESCRIPCION_MAS)
    async def trader_buscar_herramientas(que_necesito: str) -> str:
        pedido = que_necesito.strip().lower()
        if seleccion.prender(pedido, para_siempre=True):
            return f"Listo: ya tenes {', '.join(sorted(GRUPOS[pedido]))}."
        nombres = seleccion.buscar(pedido, k=6)
        if not nombres:
            # Sin índice de vectores: por palabras.
            grupos = grupos_del_texto(pedido)
            for g in grupos:
                seleccion.prender(g, para_siempre=True)
            nombres = sorted(set().union(*(GRUPOS[g] for g in grupos))) if grupos else []
        else:
            seleccion.sumar(nombres)
        if not nombres:
            return "No encontre herramientas para eso. Grupos: " + ", ".join(GRUPOS) + "."
        return f"Listo: ya tenes {', '.join(nombres)}."

    return trader_buscar_herramientas
