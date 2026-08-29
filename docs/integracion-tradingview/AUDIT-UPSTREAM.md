# Auditoría de tradingview-mcp

**Commit SHA:** `c05b8f5755ed8e64ea242de88ddbf46aa24d56a4`

## 1. Arquitectura del Repositorio

El código está limpiamente dividido:
- **`src/core/` (Lógica Core):** Manejo de Chrome DevTools Protocol (CDP), parseo de DOM, automatización de UI y hacks del sistema operativo.
- **`src/tools/` (Wrappers MCP):** Declaraciones de esquemas JSON y conexión de las herramientas MCP a la lógica de `core`.
- **CLI & Servidor (`src/cli/`, `src/server.js`):** Puntos de entrada para levantar el servicio.
- **Dependencias (`package.json`):** Solo `@modelcontextprotocol/sdk` y `chrome-remote-interface`.
- **Tests (`tests/`):** Tests E2E y unitarios usando el test runner nativo de node (`--test`).

## 2. Herramientas por Módulo

- **alerts:** `alert_create`, `alert_list`, `alert_delete`
- **batch:** `batch_run`
- **capture:** `capture_screenshot`
- **chart:** `chart_get_state`, `chart_set_symbol`, `chart_set_timeframe`, `chart_set_type`, `chart_manage_indicator`, `chart_get_visible_range`, `chart_set_visible_range`, `chart_scroll_to_date`, `symbol_info`, `symbol_search`
- **data:** `data_get_ohlcv`, `data_get_indicator`, `data_get_strategy_results`, `data_get_trades`, `data_get_equity`, `quote_get`, `depth_get`, `data_get_pine_lines`, `data_get_pine_labels`, `data_get_pine_tables`, `data_get_pine_boxes`, `data_get_study_values`
- **drawing:** `draw_shape`, `draw_list`, `draw_clear`, `draw_remove_one`, `draw_get_properties`
- **health:** `tv_health_check`, `tv_discover`, `tv_ui_state`, `tv_launch`, `tv_update`
- **indicators:** `indicator_set_inputs`, `indicator_toggle_visibility`, `indicator_search`, `indicator_add`
- **pane:** `pane_list`, `pane_set_layout`, `pane_focus`, `pane_set_symbol`
- **pine:** `pine_get_source`, `pine_set_source`, `pine_compile`, `pine_get_errors`, `pine_save`, `pine_get_console`, `pine_smart_compile`, `pine_new`, `pine_open`, `pine_list_scripts`, `pine_analyze`, `pine_check`
- **replay:** `replay_start`, `replay_step`, `replay_autoplay`, `replay_stop`, `replay_trade`, `replay_status`
- **tab:** `tab_list`, `tab_new`, `layout_new`, `tab_close`, `tab_switch`
- **ui:** `ui_click`, `ui_open_panel`, `ui_fullscreen`, `layout_list`, `layout_switch`, `ui_keyboard`, `ui_type_text`, `ui_hover`, `ui_scroll`, `ui_mouse_click`, `ui_find_element`, `ui_evaluate`
- **watchlist:** `watchlist_get`, `watchlist_add`, `watchlist_add_bulk`, `watchlist_remove`

## 3. Lógica portable a CDP (Quantum Trader)

Gran parte del código dentro de `src/core/` es inmediatamente reciclable en nuestro cliente CDP existente. 
Especialmente útil resulta el manejo asíncrono para interactuar con Pine Script (`pine.js`) y recuperar datos estructurados del Canvas/DOM (`data.js` como lectura de `table.new`, `box.new` y `line.new`), dado que operan vía inyección directa por CDP (`Runtime.evaluate`, `Input.dispatchKeyEvent`).

## 4. Problemática Windows/MSIX

**Problema Detectado:** TradingView Desktop en Windows ahora se distribuye *únicamente* como paquete MSIX (instalado bajo `C:\Program Files\WindowsApps\`). Ejecutar o intentar inyectar CDP directamente en esta carpeta frecuentemente resulta en `EACCES` (Acceso Denegado) o el puerto de debug es bloqueado por Windows debido a las ACL estrictas y aislamiento del contenedor de la App. Nunca se debe pedir al usuario modificar los ACLs con `icacls`.

**Solución Implementada (Hack):** El módulo `src/core/health.js` implementa un *fallback automático*. Si detecta un fallo de inicio o CDP bloqueado, hace una copia temporal silenciosa del binario MSIX completo (~330MB) hacia `%LOCALAPPDATA%\tradingview-mcp\` y lo ejecuta desde allí. Sorprendentemente, esto mantiene los datos de sesión/layout y libera las trabas de CDP.

## 5. Matriz de Integración (Estado en Quantum Trader)

| Funcionalidad / Módulo | Estado en QT | Acción Recomendada |
|-----------------------|--------------|-------------------|
| **Lanzador / Auto-detect** | Incompleto | **Crítico:** Migrar urgente el *hack* de copia MSIX de `health.js` para asegurar que QT conecte en Windows 11 sin que el usuario configure nada manualmente. |
| **Cambio de Símbolo/TF** | Ya Existe | Revisar si el upstream maneja mejor el foco de panes/pestañas (`tab.js`). |
| **Lectura de OHLCV/Quotes** | Ya Existe | Mantener la versión nativa de QT, pero usar `data_get_study_values` del upstream si necesitamos datos dinámicos. |
| **Pine Script (Smart Compile)**| Falta | Incorporar a QT para habilitar inyección dinámica de estrategias al vuelo y lectura de `pine_get_console`. |
| **Pine Analyze (Análisis estático)**| Falta | Gran valor añadido, incorporar para prevenir crashes en arrays de Pine antes de inyectar. |
| **Watchlist / Drawing** | Falta | No es de altísima prioridad, pero `draw_shape` podría ser útil para que el agente marque puntos de entrada visuales. |
| **UI Automation Avanzada**| Falta | Incorporar `ui_click` y `ui_evaluate` para interacciones que fallen mediante la API oficial. |
| **Batch / Replay** | Falta | Evaluar incorporación futura si QT va a especializarse en backtesting. |
