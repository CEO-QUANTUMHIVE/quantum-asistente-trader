"""Superherramientas: orquestan varias primitivas en una sola llamada.

El modelo llama una cosa, el orquestador hace el trabajo pesado.
"""

from __future__ import annotations

import json
import logging
from typing import Literal

from livekit import rtc
from livekit.agents import llm

from motor_de_voz.conocimiento import gestor as gestor_conocimiento

logger = logging.getLogger("motor-de-voz.superherramientas")


async def _rpc(
    participante: rtc.LocalParticipant,
    destino: str,
    nombre: str,
    args: dict | None = None,
) -> dict:
    """Ejecuta una herramienta RPC y devuelve el resultado parseado."""
    from motor_de_voz.herramientas_escritorio import _ejecutar

    respuesta = await _ejecutar(participante, destino, nombre, args or {})
    try:
        return json.loads(respuesta)
    except (json.JSONDecodeError, TypeError):
        return {"raw": respuesta}


def registrar(
    participante: rtc.LocalParticipant,
    destino: str,
) -> list[llm.Tool]:
    """Registra las superherramientas del Bloque 4."""

    @llm.function_tool(
        description="Superherramienta: analisis completo del grafico actual. Combina estado del grafico, conocimiento de trading y el procedimiento de analisis en una sola llamada. Devuelve tendencia, niveles clave, setups potenciales, indicadores y recomendacion. Usar cuando el usuario pide 'analiza el grafico' o 'que ves en el grafico'."
    )
    async def trader_analizar_grafico() -> str:
        # 1. Obtener estado real del gráfico
        estado = await _rpc(participante, destino, "trader_estado_grafico")

        # 2. Cargar conocimiento relevante
        conocimiento_estructura = gestor_conocimiento.cargar_tema("estructura_mercado")
        conocimiento_accion = gestor_conocimiento.cargar_tema("accion_precio")
        conocimiento_patrones = gestor_conocimiento.cargar_tema("patrones_grafico")
        conocimiento_indicadores = gestor_conocimiento.cargar_tema("indicadores")

        # 3. Cargar la habilidad de análisis
        habilidad = gestor_conocimiento.cargar_habilidad("analizar_grafico")

        # 4. Armar el resultado estructurado
        resultado = {
            "tipo": "analisis_grafico",
            "estado": estado,
            "procedimiento": habilidad,
            "conocimiento_relevante": {
                "estructura_mercado": conocimiento_estructura[:1500],
                "accion_precio": conocimiento_accion[:1500],
                "patrones_grafico": conocimiento_patrones[:1500],
                "indicadores": conocimiento_indicadores[:1000],
            },
            "instrucciones": (
                "Seguí el procedimiento de analizar_grafico. Usá el estado real del gráfico "
                "y el conocimiento para fundamentar tu análisis. Nunca inventes datos."
            ),
        }
        return json.dumps(resultado, ensure_ascii=False)

    @llm.function_tool(
        description="Superherramienta: escanea los simbolos de la watchlist y evalua cuales tienen setups segun la estrategia activa. Primero lee los simbolos, luego consulta la estrategia, y devuelve un ranking de los mejores setups. Requiere que el panel de watchlist este abierto."
    )
    async def trader_escanear_watchlist() -> str:
        # 1. Leer símbolos de la watchlist
        watchlist = await _rpc(participante, destino, "trader_leer_watchlist")

        # 2. Cargar la estrategia
        estrategias = gestor_conocimiento.listar_estrategias()
        estrategia_nombre = estrategias[0] if estrategias else "ejemplo"
        estrategia = gestor_conocimiento.cargar_estrategia(estrategia_nombre)

        # 3. Cargar conocimiento de setups
        conocimiento_setup = gestor_conocimiento.cargar_tema("accion_precio")

        resultado = {
            "tipo": "escaneo_watchlist",
            "simbolos": watchlist,
            "estrategia": estrategia,
            "conocimiento_setup": conocimiento_setup[:1500],
            "instrucciones": (
                "Para cada símbolo en la watchlist: cambiá al símbolo con "
                "trader_cambiar_simbolo, obtené el estado con trader_estado_grafico, "
                "y evaluá si cumple los criterios de la estrategia activa. "
                "Al final, volvé al símbolo original. "
                "Devolvé un ranking con los mejores setups y por qué."
            ),
        }
        return json.dumps(resultado, ensure_ascii=False)

    @llm.function_tool(
        description="Superherramienta: prepara un workspace completo para operar. Cambia el layout, configura temporalidades, agrega indicadores de la estrategia, y marca niveles clave. Ejemplo: 'preparame Nasdaq para operar'."
    )
    async def trader_preparar_workspace(
        simbolo: str,
        layout: str = "4",
    ) -> str:
        # 1. Cargar la estrategia para saber qué indicadores y temporalidades usar
        estrategias = gestor_conocimiento.listar_estrategias()
        estrategia_nombre = estrategias[0] if estrategias else "ejemplo"
        estrategia = gestor_conocimiento.cargar_estrategia(estrategia_nombre)

        # 2. Cambiar al símbolo
        await _rpc(participante, destino, "trader_cambiar_simbolo", {"simbolo": simbolo})

        # 3. Cambiar el layout
        await _rpc(participante, destino, "trader_cambiar_layout", {"layout": layout})

        # 4. Obtener estado actual (para el verificador después)
        estado = await _rpc(participante, destino, "trader_estado_grafico")

        resultado = {
            "tipo": "workspace_preparado",
            "simbolo": simbolo,
            "layout": layout,
            "estado_actual": estado,
            "estrategia": estrategia,
            "instrucciones": (
                "El workspace está configurado. Según la estrategia activa: "
                "1. Agregá los indicadores definidos con trader_agregar_indicador. "
                "2. Marcá los niveles clave (soportes/resistencias) con trader_dibujar_nivel. "
                "3. Si hay líneas de tendencia, dibujalas con trader_dibujar_tendencia. "
                "4. Verificá cada cambio con trader_verificar_cambio."
            ),
        }
        return json.dumps(resultado, ensure_ascii=False)

    @llm.function_tool(
        description="Superherramienta: prepara una operacion completa con verificacion. Carga la estrategia, analiza el grafico, calcula el riesgo, y prepara la orden. Combina analisis + gestion de riesgo + preparacion en una sola llamada."
    )
    async def trader_preparar_operacion_completa(
        simbolo: str,
        lado: Literal["compra", "venta"] = "compra",
    ) -> str:
        # 1. Estado del gráfico
        estado = await _rpc(participante, destino, "trader_estado_grafico")

        # 2. Cargar estrategia
        estrategias = gestor_conocimiento.listar_estrategias()
        estrategia_nombre = estrategias[0] if estrategias else "ejemplo"
        estrategia = gestor_conocimiento.cargar_estrategia(estrategia_nombre)

        # 3. Cargar conocimiento de gestión de riesgo
        riesgo = gestor_conocimiento.cargar_tema("gestion_riesgo")

        # 4. Cargar la habilidad de preparar operación
        habilidad = gestor_conocimiento.cargar_habilidad("preparar_operacion")

        # 5. Consultar reglas del usuario
        reglas = await _rpc(participante, destino, "trader_consultar_memoria", {"consulta": "reglas", "limite": 10})

        resultado = {
            "tipo": "operacion_completa",
            "simbolo": simbolo,
            "lado": lado,
            "estado_grafico": estado,
            "estrategia": estrategia,
            "conocimiento_riesgo": riesgo[:1500],
            "procedimiento": habilidad,
            "reglas_usuario": reglas,
            "instrucciones": (
                "Seguí el procedimiento de preparar_operacion paso a paso. "
                "1. Verificá que haya un setup válido según la estrategia. "
                "2. Consultá las reglas del usuario para verificar que no haya violaciones. "
                "3. Calculá el lote y el R:R según gestión de riesgo (si el usuario dio una "
                "relación como '1 a 2' en vez de un precio de take profit, mandá ratio/"
                "ratioRiesgoBeneficio y dejá que se calcule solo). "
                "4. Calculá el puntaje de confluencias (Alta/Media/Baja) -- nunca un "
                "porcentaje inventado, no hay backtest real detrás. "
                "5. Prepará la orden con trader_preparar_orden. "
                "6. Mostrá la vista previa, el puntaje de confluencias y esperá confirmación "
                "explícita."
            ),
        }
        return json.dumps(resultado, ensure_ascii=False)

    return [
        trader_analizar_grafico,
        trader_escanear_watchlist,
        trader_preparar_workspace,
        trader_preparar_operacion_completa,
    ]
