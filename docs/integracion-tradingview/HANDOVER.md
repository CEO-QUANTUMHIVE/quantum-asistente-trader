# Handover: Integración TradingView

Este documento sirve como punto de reanudación para agentes asistentes. El proyecto se basa en la integración progresiva de 3 MCPs de TradingView dentro de la arquitectura de "Quantum Trader" de manera nativa (vía CDP y LiveKit), sin usar servidores MCP externos ni forzar al usuario a configurar dependencias (Node/Python).

## 1. Estado Actual (Finalizada OLA 1, OLA 2 en curso)
- **Repositorio Base Protegido:** El commit original de inicio está asegurado. La rama principal de trabajo es `codex/tradingview-capability-port`.
- **Auditorías Completadas:** Ubicadas en `docs/integracion-tradingview/`. (Upstream, Jackson, Análisis Técnico, Riesgos Legales).
- **Arquitectura (ARCH-0, ARCH-1, ARCH-2):** El cliente CDP fue desacoplado en `cdp/`. El monolito se transformó en una fachada. Se implementó un registro canónico (`manifiesto.ts`) que agrupa herramientas y las carga dinámicamente para ahorrar contexto del LLM.

## 2. Estado de la OLA 2 (Capacidades Paralelas)
Tres agentes iniciaron la portabilidad de código (JavaScript -> TypeScript CDP). Su estado es:
1. **IND-1 (Indicadores y Pine Graphics):** Finalizado en rama `codex/ind-1` (SHA `729689f`). Tests pasan. Listo para merge.
2. **DRAW-1 (Dibujos):** Finalizado en rama `codex/draw-1` (SHA `b509f22`). Tests pasan. Listo para merge.
3. **CHART-1 (Chart y Datos OHLCV):** Interrumpido por límite de cuota (Resource Exhausted). La rama `codex/chart-1` tiene un error de sintaxis en `tradingview-desktop.ts` y en las importaciones ESM (`capacidades/chart.ts`). **Esta rama requiere reparación manual.**

## 3. Instrucciones para el Próximo Agente
Cuando asumas el control, debes ejecutar las tareas en este orden estricto:

**Paso A: Reparar y Consolidar (Integración Parcial)**
1. Haz un checkout de `codex/chart-1`, arregla los errores de sintaxis TypeScript/ESM, asegúrate de que `npm run typecheck` y `npm run test` pasen limpios.
2. Fusiona (Merge) `codex/ind-1`, `codex/draw-1` y `codex/chart-1` hacia la rama principal de integración `codex/tradingview-capability-port`.

**Paso B: Continuar OLA 2 (Despliegue Paralelo)**
Crea subagentes con la herramienta de Workspaces Aislados (`share`) para implementar:
- **WORKSPACE-1:** (`capacidades/workspace.ts`, `capacidades/ui.ts`). Tabs, paneles, watchlist.
- **ALERT-1:** (`capacidades/alertas.ts`). Manejo de alertas en TradingView.
- **PINE-1:** (`capacidades/pine.ts`). Editor de PineScript y logs de errores.
- **REPLAY-1:** (`capacidades/replay.ts`, `strategy-tester.ts`). Avanzar velas y leer reportes.
- **ANALISIS-1:** Módulo Python ligero sin Pandas (indicadores matemáticos) en `apps/motor-voz/`.
- **WORKFLOW-1:** Adaptar *Morning Brief* de Jackson para conectarlo a `MemoriaTrader` de Quantum.
- **TRUTH-1:** Ajustar el system prompt (`quantum-trader-prompt.md`) para forzar que el LLM jamás narre acciones ("Hice clic...") sin haber obtenido un resultado `verified` desde CDP.

**Reglas Críticas de Integración:**
- **No inventes funciones:** Adapta la lógica estrictamente de los repositorios de auditoría clonados (usa los reportes en `docs/`).
- **Verificación Atómica:** Herramientas mutativas (ej. borrar indicador) siempre deben hacer una lectura inmediata de CDP para validar el efecto real.
- **Tests requeridos:** Toda rama paralela debe incluir tests E2E y no romper `typecheck`.
