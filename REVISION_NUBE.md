# Revisión de la sesión en la nube — 2026-12-18

Rama: `quantumcore/revision-nube`, creada desde `quantumcore/ajustes-mt5-orbe-voz` @ `d46f809`.
Revisión de código y tests, **sin Windows, sin MT5, sin TradingView, sin voz real**.
Nada de lo que sigue se probó en vivo. No se implementó nada nuevo.

Tests corridos en esta rama, en Linux:

| Suite | Resultado | Nota |
| --- | --- | --- |
| `apps/desktop` (vitest) | 266 pasan, 11 omitidos, 1 archivo falla | `analisis-previo.test.ts` falla por `Electron failed to install correctly`: el binario de Electron no se instala acá. Es del entorno, no del código. Los 11 omitidos son los `*-en-vivo`, que necesitan MT5. |
| `apps/motor-voz` (pytest) | 115 pasan, 3 omitidos | Los omitidos son smoke contra APIs reales. |
| `apps/mt5-bridge` (pytest) | 16 pasan | Sin terminal real: usa un MT5 de mentira. |

Los números de línea son de `d46f809`.

---

## Resumen

| Función pedida | ¿Existe? | ¿Tiene tests? | Estado |
| --- | --- | --- | --- |
| Memoria vectorial | Sí (Neon + pgvector, 384 dim) | Sí (`test_recuerdos.py`) | Funciona en el código, pero hay **dos memorias** separadas. |
| Botón Aprender: guarda **sólo** con el botón | **No: hace lo contrario** | Un test exige el comportamiento actual | ❌ Choca con la especificación. |
| Visión con Qwen | Sí (la foto se le pega al mensaje) | Sólo la vida de la foto (`test_imagen.py`) | ⚠️ Depende de un `.env` que no está en git. |
| Bitácora al abrir y cerrar | Cierre: sí. Apertura: sólo si la abre el asistente | Sí (`bitacora`, `vigia-cierres`) | ⚠️ Parcial. |
| TradingView: analizar | Sí | Sí | ✅ En el código. |
| TradingView: dibujar | Sí | Sí (29 tests) | ✅ En el código. |
| MT5: ejecutar (abrir) | Sí, con confirmación de Windows y bloqueo a cuentas demo | Sí | ✅ En el código. |
| MT5: cerrar o mover SL/TP desde el asistente | **No** (sólo lo usa el replicador) | — | ❌ Falta. |
| MT5: crear bots / EAs | **No existe** | — | ❌ Falta. |
| MT5: backtesting | **No existe; está bloqueado a propósito** | — | ❌ Falta. Hay backtesting de TradingView, sólo lectura. |
| Bitácora de psicotrading y emociones | Mínima: un campo `emocion` de texto libre | Indirectos | ❌ Casi todo falta. |

---

## 1. Memoria vectorial

**Existe.** Son dos almacenes que no se hablan entre sí:

1. **Recuerdos en Neon** (Python):
   - Esquema en `apps/motor-voz/src/motor_de_voz/memoria.py:99-105`: tabla `recuerdos` con `vector vector(384)`.
   - El modelo de vectores corre en la PC: `vectores.py`, MiniLM multilingüe ONNX, unos 220 MB, que se bajan la primera vez.
   - Al arrancar van 40 recuerdos fijos al prompt (`recuerdos.py`, `FIJOS_EN_PROMPT = 40`). En cada turno se buscan los relacionados, por vector más palabras en común.
   - Filtros ya cubiertos por tests: no guarda números del momento (saldo, precio, ticket); lo repetido se confirma y no se duplica; lo que contradice algo viejo lo reemplaza.
2. **Memoria del escritorio** (Electron), en un JSON local por usuario:
   - Archivo: `apps/desktop/electron/main/trader/memoria.ts:67`.
   - Categorías: `estrategia, preferencia, leccion, diario, perfil, operacion, regla, estadistica`.
   - **No es vectorial**: busca contando palabras con `includes()` (`memoria.ts:172`).
   - La usan `trader_recordar`, `trader_consultar_memoria` y `trader_guardar_estrategia`.

Además, **cada mensaje** de la charla, del usuario y del agente, se guarda en Neon, tabla `mensajes`: `agente.py:563-568` llama a `guardar_mensaje` siempre que haya memoria configurada.

**Riesgo:** con dos memorias, lo que se guarda por una (`trader_recordar` → JSON) no aparece al buscar por la otra (recuerdos de Neon), y al revés. El modelo no sabe en cuál mirar.

## 2. Botón Aprender — ❌ hace lo contrario de lo pedido

Lo que se pidió: **con el botón guarda en la memoria; sin el botón no guarda.**

Lo que hace hoy:

- **Botón apagado → aprende solo.** En cada mensaje del usuario, un filtro con LLM decide qué guardar como recuerdo. Condición: `agente.py:557`,
  `elif rol == "user" and aprendiz is not None and not modo_aprendizaje.activo:`.
  Está escrito así a propósito; lo explican `recuerdos.py:1-22` y el comentario de `agente.py:552-554`.
- **Botón prendido → no aprende de la charla.** Sólo le agrega al mensaje `INSTRUCCION_MODO_APRENDIZAJE` (`aprendizaje.py:13-16`), y el modelo guarda la estrategia si llama a `trader_guardar_estrategia`.
- **El modelo puede escribir memoria en cualquier momento**, con o sin botón:
  - `trader_recordar` (`herramientas_escritorio.py:1169` → `servicio.ts:1046`);
  - `trader_guardar_estrategia` (`herramientas_escritorio.py:1192` → `servicio.ts:1056`).

  Ninguna de las dos mira el estado del botón: `servicio.ts` ni siquiera lo conoce, porque sólo `index.ts:698` recibe el IPC.
- **Los mensajes se guardan siempre** en `mensajes` (`agente.py:568`).
- **Hay un test que fija el comportamiento actual:** `test_recuerdos.py:179`, `test_el_prompt_avisa_que_la_memoria_se_guarda_sola`.

**Lo que falta decidir** (es decisión de producto, no la tomé):

- ¿"No guarda" significa también no guardar la conversación en `mensajes`, o sólo no aprender recuerdos?
- ¿Se bloquean `trader_recordar` y `trader_guardar_estrategia` fuera del modo? Hay que bloquearlas en el código (`servicio.ts`), no en el prompt.
- Cambiarlo implica dar vuelta la condición de `agente.py:557`, reescribir el test de `test_recuerdos.py:179` y el aviso del prompt, y pasarle a `servicio.ts` el estado del botón.

## 3. Visión con Qwen

- **Cómo funciona:**
  - Mientras hay pantalla compartida, cada mensaje lleva adjunto el cuadro actual (`agente.py:162-212`, `llm.ImageContent` 1280x720).
  - La foto se borra al terminar el turno (`imagen.py`, cubierto por `test_imagen.py`).
  - `providers/llm.py:25` apaga el razonamiento de los `qwen/` (`reasoning_effort="none"`).
- **Riesgo 1, configuración fuera de git:**
  - El modelo por defecto en el código sigue siendo `openai/gpt-oss-20b` (`config.py:190`, `.env.example:20`), y gpt-oss-20b **no acepta imágenes**.
  - `qwen/qwen3.6-27b` sólo está en el `.env` local que se empaqueta con el instalador. Ese `.env` no está versionado (`motor-local.ts:36`).
  - Si el instalador sale de un `.env` viejo o de otra PC, la visión se rompe sin que nada avise.
- **Riesgo 2:** el modelo en la doc es `qwen3.6-27b`; en el pedido original decía `qwen3.8-27b`. Conviene confirmar cuál es el correcto.
- **Sin test:** ninguno verifica que Groq acepte imagen más herramientas en un mismo pedido con Qwen. Sólo se prueba en vivo.
- **Precios:** Qwen puede leer precios de la imagen. Ahora existe `trader_mt5` con `get_chart_history` y `get_chart_ticks_history`, así que la regla "manda MT5" ya se puede cumplir. Hay que verificar que el prompt lo pida.

## 4. Bitácora al abrir y cerrar

- **Cierre** — ✅ en el código:
  1. `VigiaCierres` revisa el historial de MT5 cada 60 s (`vigia-cierres.ts:31`).
  2. Al detectar una operación cerrada, el renderer se lo avisa al agente con el RPC `quantum.agente.cierre` (`sesion-remota.ts:182` → `agente.py:625`).
  3. `cierres.py` arma una pregunta corta sobre el setup y cómo se sintió.
  4. La respuesta se guarda con `trader_bitacora_anotar`.

  Tests: `bitacora.test.ts` (41), `vigia-cierres.test.ts` (4), `test_cierres.py`.
- **Apertura** — ⚠️ parcial:
  - Sólo se registra cuando la orden la manda el asistente: `servicio.ts:1034` `memoria.registrarOperacion` más el evento `OPERACION_ABIERTA`.
  - Una operación abierta a mano en MT5 **no se registra al abrir**: aparece recién cuando cierra.
  - La apertura va a la memoria JSON, no al calendario de la bitácora (`bitacora.ts` sólo guarda operaciones cerradas: `normalizarHistorial`, `bitacora.ts:268`).
- **Falta:** un vigía de aperturas (`get_trading_open_positions` ya está permitido en `mt5-mcp.ts`) que registre y pregunte por la apertura igual que con el cierre.

## 5. TradingView — analizar y dibujar ✅ (en el código)

- **Herramientas** (todas por CDP sobre TradingView Desktop):
  - Leer el gráfico: `trader_estado_grafico`, `trader_obtener_ohlcv`, `trader_obtener_quote`, `trader_valores_indicadores`, `trader_multi_temporalidad`.
  - Análisis compuestos: `trader_analizar_grafico`, `trader_analizar_tecnico`, `trader_escanear_watchlist`, `trader_morning_brief`.
  - Indicadores: agregar, configurar, eliminar, mostrar y ocultar.
  - Dibujos: nivel, línea vertical, tendencia, Fibonacci, rectángulo, posición long y short, borrar uno o todos.
  - Pestañas, paneles, layout, watchlist y alertas.
  - Pine: leer, establecer, compilar y ver errores.
  - Replay.
  - Resultados del probador de estrategias de TradingView, sólo lectura (`trader_strategy_resultados`, `herramientas_escritorio.py:1046`).
- **Tests:** dibujos 29, indicadores 8, pine 8, replay 6, alertas 8, datos del gráfico 8, workspace 6.
- **Sin probar en vivo desde acá.** Las trampas conocidas siguen valiendo: CDP fuera del MSIX, pestaña vacía en un arranque fresco, `mouseover` en lugar de `mouseenter` para cerrar tabs.

## 6. MetaTrader 5

- **Ejecutar (abrir)** — ✅:
  - Flujo: `trader_preparar_orden` → confirmación separada → `trader_confirmar_orden` (`herramientas_escritorio.py:1154`).
  - Envío por el MCP de MT5 (`trade_send_market_order`, `trade_send_pending_order`), sólo después de la confirmación de Windows y del chequeo de cuenta demo (`mt5-mcp.ts:38-43`).
- **Datos** — mejor de lo que reporté antes:
  - `trader_estado_mt5` (el puente, ruta `/health`) sigue trayendo sólo cuenta y conexión.
  - Pero existe `trader_mt5`, que pasa directo al MCP con una lista de herramientas permitidas (`mt5-mcp.ts:15-44`): cuenta, posiciones abiertas, historial de posiciones y órdenes, ticks, velas (`get_chart_history`), símbolos, gráficos, indicadores y calendario económico.
- **Cerrar posición o mover SL/TP desde el asistente** — ❌:
  - El puente tiene `/close` y `/modify`, pero sólo los usa el replicador de multi-cuentas (`replicador.ts:157-158`).
  - El modelo no tiene ninguna herramienta para cerrar o modificar.
- **Crear bots / EAs** — ❌ no existe:
  - No hay ningún `.mq5`, ni generación ni compilación de EAs.
  - El MCP de MT5 excluye a propósito `write_file`, `read_file` y el probador de estrategias (`mt5-mcp.ts:6-12`).
  - Crear EAs exige escribir archivos en `MQL5/Experts`, que es justo lo que está bloqueado.
- **Backtesting en MT5** — ❌:
  - Bloqueado a propósito, mismo comentario (`mt5-mcp.ts:11`).
  - Lo único que hay es leer resultados del probador de **TradingView**.
- **Tests:** `mt5-local` 6, `mt5-mcp` 9, `mt5-mcp-en-vivo` 7 (omitidos sin MT5), `servicio-trader` 21, puente 16.

## 7. Bitácora de psicotrading y emociones — ❌ casi todo falta

**Lo que hay:**
- Un campo `emocion` de texto libre por operación (`bitacora.ts:72`).
- La pregunta al cerrar (`cierres.py`).
- La etiqueta de la emoción en el Centro de Control (`CentroControl.tsx:1196-1199`).
- `erroresRecurrentes` y `diasMalos` (`bitacora.ts:352`, `:374`).

**Lo que dice el propio código que falta** (`eventos.ts:1-13`):
- Sólo `ACTIVO_CAMBIADO`, `TIMEFRAME_CAMBIADO` y `OPERACION_ABIERTA` se disparan de verdad.
- `EMOCION_REPORTADA`, `STOP_MOVIDO`, `REENTRADA`, `REGLA_VIOLADA`, `PERDIDA` y el resto están declarados pero nadie los emite.
- El "motor de autosabotaje" (Bloque 7) no existe.

**Lo previsto** (`docs/negocio/documento-comercial.md:95-110`) y todavía sin código:
- Emociones auto-reportadas como dato estructurado, no texto libre.
- Detectar: subir el lotaje después de perder, mover el stop varias veces, cambiar de activo tras una pérdida, operar fuera de horario, pérdidas seguidas, cerrar ganancias demasiado pronto.
- Intervenir: advertir, sugerir una pausa, mostrar el costo histórico.
- Una bitácora de psicotrading armada entre el humano y el asistente: estado antes y después de la sesión, plan del día, revisión.

---

## Para repartir

Ordenado por lo que más bloquea que Sergio pueda probar:

1. **Decidir y corregir el botón Aprender** (sección 2). Es chico en código, pero cambia comportamiento y tests.
2. **Versionar la elección de Qwen** (sección 3), o validarla al arrancar: avisar si el LLM configurado no acepta imágenes.
3. **Herramientas del asistente para cerrar y mover SL/TP**, reusando `/close` y `/modify` del puente, con la misma confirmación que abrir.
4. **Vigía de aperturas** y que la bitácora registre la apertura (sección 4).
5. **Psicotrading** (sección 7): diseño primero. Es el bloque más grande.
6. **EAs y backtesting en MT5** (sección 6): requiere abrir permisos de archivos que hoy están cerrados a propósito. Es una decisión de seguridad antes que de código.
