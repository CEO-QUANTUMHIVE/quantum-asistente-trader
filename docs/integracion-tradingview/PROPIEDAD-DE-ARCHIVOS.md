# Propiedad de Archivos y Responsabilidades (ARCH-0)

Este documento define la propiedad estricta de archivos y módulos para evitar conflictos durante el desarrollo en paralelo (OLA 2). **Ningún agente debe modificar los archivos asignados a otro.**

## 1. Agente Infra CDP (`ARCH-1`)
Responsable de extraer y estabilizar el cliente CDP base, y proveer la interfaz de conexión en Windows.
- `apps/desktop/electron/main/trader/cdp/cliente.ts`
- `apps/desktop/electron/main/trader/cdp/evaluacion.ts`
- `apps/desktop/electron/main/trader/cdp/espera.ts`
- `apps/desktop/electron/main/trader/cdp/tipos.ts`
- `apps/desktop/electron/main/trader/tradingview-desktop.ts` *(Únicamente para convertirlo en fachada)*

## 2. Agente de Registro y Router (`ARCH-2`, `REGISTRY-2`)
Responsable de centralizar el manifiesto de herramientas y enrutar las peticiones.
- `apps/desktop/electron/main/trader/registro/manifiesto.ts`
- `apps/desktop/electron/main/trader/registro/dispatcher.ts`
- `apps/desktop/electron/main/trader/registro/grupos.ts`
- `apps/desktop/electron/main/trader/servicio.ts` *(Solo integración de dispatcher)*
- `apps/desktop/electron/main/herramientas-definicion.ts` *(Sincronización)*

## 3. Agente Chart/Datos (`CHART-1`)
Navegación base y lectura cruda.
- `apps/desktop/electron/main/trader/capacidades/chart.ts`
- `apps/desktop/electron/main/trader/capacidades/datos.ts`
- Archivos de test relacionados.

## 4. Agente Indicadores (`IND-1`)
Lectura, escritura y verificación de existencia de indicadores.
- `apps/desktop/electron/main/trader/capacidades/indicadores.ts`
- `apps/desktop/electron/main/trader/capacidades/pine-graficos.ts`

## 5. Agente Dibujos (`DRAW-1`)
Manipulación del DOM/Canvas para elementos gráficos (líneas, rectángulos).
- `apps/desktop/electron/main/trader/capacidades/dibujos.ts`

## 6. Agente Workspace (`WORKSPACE-1`)
Manipulación a nivel aplicación de TV.
- `apps/desktop/electron/main/trader/capacidades/workspace.ts`
- `apps/desktop/electron/main/trader/capacidades/ui.ts`

## 7. Agente Alertas (`ALERT-1`)
- `apps/desktop/electron/main/trader/capacidades/alertas.ts`

## 8. Agente Pine (`PINE-1`)
Interacción con el Pine Editor.
- `apps/desktop/electron/main/trader/capacidades/pine.ts`

## 9. Agente Replay (`REPLAY-1`)
- `apps/desktop/electron/main/trader/capacidades/replay.ts`
- `apps/desktop/electron/main/trader/capacidades/strategy-tester.ts`

## 10. Agente de Veracidad (`TRUTH-1`)
- `apps/motor-voz/quantum-trader-prompt.md` *(Modificación de prompts de veracidad)*
- Añadir tests E2E en `apps/desktop/test/` para comportamiento falso.

## 11. Agente Analista Técnico (Python, `ANALISIS-1`, `ANALISIS-2`)
Motor de cálculo (sin dependencias).
- `apps/motor-voz/src/motor_de_voz/analisis_tecnico/*` (Nuevo directorio, pure python).

## 12. Agente Workflow (Python, `WORKFLOW-1`, `WORKFLOW-2`)
Lógica de macro (Morning brief, reglas de sesión).
- `apps/motor-voz/src/motor_de_voz/skills/morning_brief.py`
- Modificaciones al router en Python para utilizar `MemoriaTrader`.
