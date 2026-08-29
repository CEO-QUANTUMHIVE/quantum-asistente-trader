# AUDIT-2: Análisis de tradingview-mcp-jackson

## 1. SHA Auditado
Commit actual en el repositorio (`tmp-repos/tradingview-mcp-jackson`):
**SHA:** `5d6d7bcbd6a75539fa3697465c56944f544b001b`

## 2. Diferencias Reales frente a Upstream
En comparación con el repositorio upstream (`tradesdontlie/tradingview-mcp`), el fork de Jackson presenta las siguientes adiciones:
- **`src/tools/morning.js` y `src/core/morning.js`:** Implementación de las herramientas `morning_brief`, `session_save`, y `session_get`.
- **`rules.json` (y `rules.example.json`):** Archivos estáticos de configuración en la raíz del proyecto para definir la watchlist, marcos temporales, y criterios de sesgo (bias) para las estrategias.
- **`scalper-run.js`:** Un script independiente diseñado para ejecutar operaciones tipo "scalping" en el mercado spot de BitGet basándose en EMA, RSI y VWAP.
- **`src/server.js`:** Modificado para registrar `registerMorningTools(server)`.

*(Nota: El repositorio de Jackson parece basarse en un commit ligeramente anterior de upstream, dado que no incluye ciertos archivos recientes como `src/core/update.js` o configuraciones de eslint que sí están en el repositorio principal).*

## 3. Revisión Específica

### `morning_brief`
Función que lee `rules.json` para obtener la watchlist y el marco de tiempo. Utiliza las funciones del chart de TradingView (`chart.setSymbol`, `chart.setTimeframe`, `data.getStudyValues`) iterando sobre la watchlist, pausando 900ms entre cambios. Devuelve datos estructurados e instrucciones para que el modelo aplique los criterios del `rules.json` (bias).

### `session_save` / `session_get`
Guardan y recuperan el reporte generado por el `morning_brief` en el disco local dentro del directorio `~/.tradingview-mcp/sessions/YYYY-MM-DD.json`. Permiten recuperar la sesión del día actual o, como fallback, la del día anterior.

### `rules.json`
Un archivo de configuración JSON plano que encapsula las definiciones de estrategia ("10-Second Momentum Scalper"), watchlist, marcos temporales por defecto, indicadores usados, criterios para sesgo (bullish/bearish/neutral), reglas de entrada/salida y manejo de riesgo.

### Correcciones de lanzamiento (`scalper-run.js`)
Un bot demostrativo implementado en JavaScript puro que hace llamadas REST a BitGet. Incluye lógica dura para VWAP, RSI y EMA, y un bucle de reintento para las ventas (anti-wash-trading). No utiliza la API de MCP ni se integra directamente con el servidor principal, actuando más como un script de prueba de concepto o lanzamiento adjunto.

## 4. Funciones que Duplican Características Existentes
Las implementaciones en este fork duplican la arquitectura ya existente en **Quantum Trader**:
- **Gestión de Memoria y Sesiones (`session_save`, `session_get`):** Duplican la funcionalidad de la **MemoriaTrader** y la base de datos de usuarios de Quantum. Guardar archivos localmente en `~/.tradingview-mcp/sessions/` es redundante y rompe la arquitectura multi-tenant.
- **Definición de Estrategias y Conocimiento (`rules.json`, `rules.example.json`):** Duplican el sistema de **estrategias guardadas** y **conocimiento y habilidades**. Las reglas de riesgo, sesgo y watchlist no deberían estar hardcodeadas en un JSON de un servidor MCP, sino residir en el perfil del usuario.
- **Orquestación Cognitiva (`morning_brief`):** La lógica de decidir aplicar criterios de sesgo es una tarea que el Agente en Quantum realiza basándose en sus herramientas (tools) estándar (ej: `chart_get_state`, `data_get_study_values`), no necesita una herramienta MCP altamente acoplada que lea un JSON local.

## 5. Diseño de Integración en Quantum Trader

Para aprovechar el valor del fork de Jackson dentro del ecosistema de Quantum Trader, se propone la siguiente refactorización:

1. **Reemplazo de `rules.json` por Entidades del Tenant:**
   - Eliminar `rules.json`.
   - Inyectar la "watchlist", "estrategias", y "criterios de sesgo" de forma dinámica a través del **contexto del tenant/usuario** existente en Quantum Trader (obtenido de las bases de datos de conocimiento y habilidades).

2. **Integración con MemoriaTrader (Reemplazo de `session_*`):**
   - Eliminar las herramientas `session_save` y `session_get`.
   - En su lugar, el Agente debe usar los endpoints nativos de la **MemoriaTrader** para guardar las reflexiones matutinas, análisis de mercado y la retrospectiva diaria como "Entradas de Diario" vinculadas de forma segura al ID del Tenant.

3. **Refactorización de `morning_brief` como una Skill del Agente:**
   - Extraer la lógica de iteración de `morning.js` y convertirla en una habilidad (Skill) o macro interna del **Agente de Quantum Trader**, no del servidor MCP de TradingView. 
   - El Agente solicitará la watchlist desde su base de conocimiento, orquestará iterativamente el cambio de símbolo y lectura de indicadores usando las herramientas MCP crudas (`chart_set_symbol`, `data_get_study_values`), evaluará el sesgo usando sus *instrucciones del sistema* y guardará el resultado final en la MemoriaTrader.

4. **Desacople de Ejecución Comercial (`scalper-run.js`):**
   - El código en `scalper-run.js` debe tratarse como un caso de estudio. La ejecución de órdenes en Quantum Trader ya debe pasar por los integradores de exchanges existentes. Las fórmulas matemáticas (EMA, RSI, VWAP) se pueden absorber en la capa analítica si fuese necesario, pero no correr como un proceso script desconectado.
