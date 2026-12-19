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

---

## Hecho en la nube después de la revisión (18/12/2026)

Todo con tests en Linux. **Nada probado en la PC ni por voz.** Commits en
`quantumcore/revision-nube`, mergeada con `quantumcore/ajustes-mt5-orbe-voz`
hasta `908309e`.

| Pieza | Commit | Tests |
| --- | --- | --- |
| Botón Aprender: memoria **sólo** con el botón prendido; la charla se registra siempre en Neon | `f224530` y el commit siguiente | 3 Python + 5 desktop |
| EAs y backtesting: lógica | `02582cf` | 33 (`test_bots.py`) |
| EAs y backtesting: herramientas del modelo | `2a9baf9` | 9 (`test_bots_herramientas.py`) |
| Psicotrading | `f2ca713` | 23 (`psicotrading.test.ts`) |

Estado de las suites tras el último merge (`59d146d`):

| Suite | Resultado |
| --- | --- |
| desktop | 301 pasan, 12 omitidos, 2 fallan por el entorno |
| motor-voz | 163 pasan |
| typecheck | limpio |
| chequeo de sincronía de herramientas | limpio |

Las 2 fallas del desktop son del entorno, no del código:

- `analisis-previo` necesita el binario de Electron, que acá no se instala.
- `buscar-terminales-mt5` (commit de la PC): la regex busca `\liveupdate\` con
  barra invertida y en Linux la ruta va con `/`. En Windows pasa.

### EAs y backtesting (`apps/motor-voz/src/motor_de_voz/bots/`)

- **Qué es:** tres estrategias simples (cruce de medias, RSI, ruptura de rango)
  descritas por una especificación validada. La misma regla de señal la usan el
  backtest y el EA generado.
- **`trader_generar_ea`** escribe el `.mq5` en `EAS_DIR` (vacío =
  `~/QuantumTrader/EAs`). **No usa el MCP de MT5**, así que la traba de archivos de
  `mt5-mcp.ts` sigue cerrada. Lo escribe el motor de voz, que en esta rama corre
  en la PC. Si el motor corriera en el servidor, el archivo quedaría allá.
- **Qué falta para usarlo** (lo hace la persona): copiar el `.mq5` a
  `MQL5/Experts`, compilar en MetaEditor y probarlo en el probador de MT5.
- **Seguro del EA:** sólo arranca en cuentas demo (`InpSoloDemo`), salvo dentro
  del probador.
- **`trader_backtest`** corre sobre las velas del gráfico **activo** de
  TradingView (`trader_obtener_ohlcv`, máximo 500):
  - Avisa si el símbolo o la temporalidad del gráfico no coinciden con la
    estrategia.
  - Es una aproximación: sin ticks, sin comisiones, entra en la apertura de la
    vela siguiente. Si una vela toca el SL y el TP, cuenta el SL.
  - Lo que manda es el probador de MT5.
- **Para la PC:**
  1. Compilar en MetaEditor un `.mq5` generado: **nunca se compiló**, acá no hay
     MetaEditor.
  2. Correrlo en el probador de estrategias.
  3. Comparar contra `trader_backtest` sobre el mismo símbolo y la misma
     temporalidad.

### Psicotrading (`apps/desktop/electron/main/trader/psicotrading.ts`)

- **Emociones con forma:**
  - Lista cerrada: calma, confianza, euforia, miedo, ansiedad, frustracion,
    impaciencia, venganza, aburrimiento, duda.
  - Intensidad de 1 a 5 y momento (antes, durante, después).
  - Entra por `trader_bitacora_anotar` (parámetros nuevos `intensidad` y
    `momento`). El texto libre de `emocion` se sigue guardando, y si coincide
    con un sinónimo conocido cuenta igual.
- **Check-in de sesión:** `trader_checkin_emocional`, con momento inicio o
  cierre, emoción, intensidad, energía y nota. Se guarda con el día y no lo
  borra una anotación posterior del día.
- **`trader_psicotrading`** devuelve:
  - Los patrones del historial de MT5: lote mayor tras una pérdida, revancha
    (entrar dentro de 15 minutos de una pérdida), cambio de símbolo dentro de la
    hora de una pérdida, rachas de 3 o más pérdidas, ganadoras cerradas antes de
    su TP y, si se pasa el horario del plan, operar fuera de horario.
  - Los resultados por emoción y los check-ins.
  - Advertencias, por ejemplo con menos de 20 operaciones.
  - Límites.
- **Lo que no detecta:** mover el stop. El historial de MT5 sólo trae el stop
  final, y la respuesta lo dice. Para detectarlo hay que registrar el stop al
  abrir: es la bitácora automática al abrir, que es de la PC.
- **Fuera de alcance acá:** el panel no muestra nada de esto todavía. Sólo lo ve
  el asistente.
- **Para la PC:**
  1. Correr `trader_psicotrading` contra la cuenta real.
  2. Mirar si los patrones marcados son ciertos, mirando las operaciones que
     lista.

### Pendiente que vi y dejé para la PC

- **Bitácora bruta** (lo marcó el inventario de `TRASPASO.md`). Para descontar
  comisiones y swap hace falta saber qué campos manda
  `get_trading_history_positions`, y el MCP es el de MetaTrader. No hay ninguna
  fila real en el repo.
  - Antes de tocar `normalizarHistorial`, volcar una fila real (por ejemplo,
    con `bitacora-en-vivo.test.ts`).
  - Si no los manda, decirlo en el panel en vez de mostrar el bruto como neto.
- **"Ya estaba abierto sin el canal local"** cuando TradingView no conecta: el
  inventario dice que el mensaje es falso. Es la regla 4 de `CLAUDE.md`: hay que
  propagar el motivo real. Es código de conexión, por eso no lo toqué.

---

## Memoria de charlas: temas en vez de charla cruda (19/12/2026)

**Resultado:** el asistente ya no guarda la charla cruda. Arma temas cortos de lo
que se habló y en cada pedido trae solo los que tienen que ver con el mensaje,
más los dos últimos de charlas anteriores.

- **Probado:** tests en Linux, y el SQL contra un Postgres local con pgvector
  (no Neon).
- **Sin probar:** en Windows, con Groq real y por voz.

### Cómo funcionaba hasta ahora (código de `59d146d`)

- **Por mensaje:** cada mensaje del usuario y del asistente se insertaba
  entero en la tabla `mensajes` de Neon (`guardar_mensaje`). Eso no se volvía
  a leer nunca: `cargar_contexto` se llama con `limite_mensajes=0` desde que el
  agente inventó una cuenta de MT5 y esa respuesta volvía en cada sesión.
  Era charla acumulada sin uso.
- **Recuerdos** (`recuerdos.py`): hechos sobre la persona (perfil, preferencia,
  hábito, error reconocido), sacados por un modelo de lo que dice el usuario,
  sólo con Aprender prendido.
  - Al abrir la sesión se cargan hasta 500.
  - Los 40 más confirmados van fijos en el prompt.
  - En cada turno se suman los parecidos al mensaje, por vector y palabras.
- **Lo que faltaba:** nada recordaba *de qué se habló*. El filtro de recuerdos
  descarta a propósito todo lo que no es un hecho sobre la persona.

### Cómo funciona ahora

| Memoria | Qué guarda | ¿Depende de Aprender? |
| --- | --- | --- |
| Recuerdos (`recuerdos.py`) | Hechos sobre la persona | Sí, como antes |
| Estrategias (`trader_guardar_estrategia`) | Lo que enseña en Modo Aprendizaje | Sí, como antes |
| Temas (`episodios.py`, nuevo) | De qué se habló: qué se analizó, qué se decidió, qué quedó pendiente | No: van siempre |
| Charla cruda | Nada en Neon; vive en memoria del proceso mientras dura la sesión | — |

1. **Guardado.** La charla se va anotando en una transcripción que vive sólo
   en el proceso.
2. **Resumen.** Cada 8 mensajes del usuario, y al cerrar la sesión, un modelo
   (el mismo del filtro de recuerdos, `MEMORIA_LLM_MODEL`) lee el tramo nuevo y
   saca de 0 a 4 temas de una frase.
   - Un tramo hecho de "hola" y "¿me escuchás?" no gasta pedido.
   - Si el modelo falla, el tramo queda para el próximo resumen.
3. **Filtro.** El código descarta cualquier tema con un número del momento
   (precio, saldo, ticket). Lo que dijo el asistente es contexto, no fuente.
4. **Sin duplicados.** Un tema casi igual a uno guardado (similitud de 0,88 o
   más) actualiza el viejo y suma una vez más: hablar tres veces del mismo
   setup es un tema.
5. **Por turno** van, pegados a la nota del turno:
   - hasta 3 temas parecidos al mensaje (similitud de 0,50 o más);
   - los 2 últimos de charlas anteriores, porque "lo de la otra vez" no se
     parece a nada por vector.

   Cada uno va con cuándo fue ("ayer", "hace 2 semanas"). Nunca el historial
   entero.
6. **Carga.** Los temas se leen de Neon en segundo plano al arrancar, en una
   tabla nueva `temas`. El saludo no espera nada nuevo y `cargar_contexto` no
   se tocó.

### Elecciones mías, para que Sergio las confirme

- **La charla cruda no se guarda en ningún lado,** ni por poco tiempo.
  - La contra: si el proceso se cae, se pierde lo que no llegó a resumirse,
    que son como mucho 7 mensajes del usuario.
  - Guardarla "un rato" en Neon reabre la puerta al problema del 14/12.
- **Los mensajes viejos de la tabla `mensajes` quedan como están.** No se borra
  nada sin orden de Sergio. Ya no entra nada nuevo.
- **Los temas no dependen de Aprender.** Sergio dijo que sin el botón no se
  aprende, pero que el asistente tiene que saber de qué le habla. El prompt se
  lo dice así al modelo, para que no le diga "sin Aprender no me acuerdo de
  nada".
- `memoria.py` y la precarga no se tocaron (regla del primer pedido). Los temas
  van en `episodios_neon.py`.

### Archivos

- `src/motor_de_voz/episodios.py`: lógica pura, sin red.
- `src/motor_de_voz/episodios_neon.py`: SQL de la tabla `temas`.
- `src/motor_de_voz/agente.py`: transcripción, resumen periódico y al cierre,
  búsqueda por turno.
- `src/motor_de_voz/notas_del_turno.py`: los temas en la nota del turno.
- `migraciones/retrocesos/2026-12-18-temas.sql`: borra la tabla `temas`.
  Probado en local.
- Tests:
  - `tests/test_episodios.py`: 14 tests.
  - `tests/test_episodios_postgres.py`: 3 tests, sólo con `PRUEBA_POSTGRES_URL`
    y nunca contra Neon. Pasaron contra PostgreSQL 16 con pgvector en local.

Las suites: motor-voz 177 pasan. El chequeo de sincronía de herramientas está
limpio.

### Para la sesión de la PC (Windows)

1. Desplegar el motor con esta rama y abrir una sesión con `prueba-claude`.
2. Charlar más de 8 mensajes de un tema, por ejemplo armar un EA. En el log
   debe aparecer `tema nuevo: ...`.
3. Cerrar la sesión. En el log debe aparecer el resumen del último tramo, y la
   tabla `temas` de Neon debe tener la fila.
4. Abrir otra sesión y decir "¿cómo íbamos con lo del EA?". Tiene que saber de
   qué se habla sin repetírselo.
5. Confirmar que la tabla `mensajes` ya no crece.
6. Medir la latencia del saludo contra la de antes: no debería cambiar, porque
   los temas cargan en segundo plano.

## Temas con cita de origen (19/12/2026)

- **Cita de origen.** Cada tema guarda una `cita`: un fragmento textual de lo
  que dijo el **usuario** y que respalda el tema. Se muestra en el turno como
  `[el usuario dijo: "…"]`, recortada a 80 caracteres.
- **Validación antes de guardar.** `interpretar()` descarta un tema sin cita, o
  con una cita que no aparece en lo que dijo el usuario en ese tramo. Tolera
  que la transcripción cambie alguna palabra: alcanza con que esté el 80% de
  las palabras de la cita. Así no se guarda algo que solo dijo el asistente,
  o que el modelo inventó.
- **Neon.** La tabla `temas` suma la columna `cita TEXT NOT NULL DEFAULT ''`.
  Si la tabla ya existe, el esquema la agrega solo al arrancar
  (`ALTER TABLE … ADD COLUMN IF NOT EXISTS`). Retroceso:
  `migraciones/retrocesos/2026-12-19-temas-cita.sql`.
- **Probado en la nube:**
  - 17 tests de episodios;
  - 3 contra Postgres 16 + pgvector local, incluido el `ALTER` sobre una tabla
    vieja y el retroceso;
  - prueba negativa: sacando la validación, falla el test de la cita;
  - suite completa: 180 pasan, 3 saltados (los de Postgres, sin
    `PRUEBA_POSTGRES_URL`).
- **Sin probar:** que el modelo de Groq (`MEMORIA_LLM_MODEL`) devuelva citas
  textuales de verdad. Para la PC: revisar en el log cuántos `descarto un tema
  sin cita del usuario` aparecen en una charla real. Si son casi todos, hay
  que ajustar el prompt, no bajar la validación.

## Visión unida al botón Aprender (19/12/2026)

Diseño de Sergio: el botón Aprender prendido es el **modo enseñanza**, con un
modelo que tiene visión y una captura de pantalla en cada turno, para leer lo
que se dibuja. Apagado, se usa el modelo común sin capturas, y todo sale de los
datos de MT5 y TradingView.

| | Aprender apagado | Aprender prendido |
| --- | --- | --- |
| Captura de pantalla | no se manda | en cada turno, si se comparte |
| Modelo | el LLM de texto (`GROQ_LLM_MODEL` / `LLM_PROVEEDOR`) | `VISION_LLM_PROVEEDOR` + `VISION_LLM_MODEL` |
| Precios y niveles | de las herramientas | de las herramientas, nunca de la imagen |
| Nota del turno | `SIN_VISION`: no ves, usá las herramientas; para mostrar algo, prendé Aprender | si no se comparte, pide compartir |

- El cambio de modelo vale desde el turno siguiente, sin cortar la sesión
  (`Agente.llm_node` → `_llm_node_con`).
- **El modelo de visión es configurable:** proveedor y modelo, hoy `groq` o
  `bedrock`. Si se dejan vacíos, el mismo LLM de texto recibe la captura en
  modo enseñanza. No puse ningún modelo de visión por defecto porque no
  verifiqué desde acá cuál de Groq acepta imágenes: lo elige la PC en el
  `.env`.
- **Con los motores voz a voz (gemini, openai)** no hay un LLM aparte que
  cambiar. Ahí solo cambia la captura, que va únicamente con Aprender.
- **Tests:**
  - `tests/test_modo_vision.py`: 13 tests, que cubren la resolución del modelo,
    la nota del turno, la captura según el botón y el LLM elegido en
    `llm_node`;
  - 2 tests más en `test_aprendizaje.py`;
  - prueba negativa: con `usa_vision` siempre verdadero, fallan 3;
  - suite completa: 195 pasan.
- **Sin probar (PC):** una sesión real con el botón prendido y apagado, y un
  modelo de visión real en `VISION_LLM_MODEL`.

## Evaluar backtests del Strategy Tester (19/12/2026)

`apps/motor-voz/src/motor_de_voz/evaluar_backtest.py`, expuesto como la
herramienta **`trader_evaluar_backtest(ruta, spread_por_operacion=0)`**. Es
Python puro y no pasa por la app, así que el chequeo de sincronización con
`herramientas.ts` no la ve ni hace falta.

- **Entrada:** el informe que exporta el probador, en `.html` o `.xml`. Si se
  le pasa una carpeta, toma el informe más nuevo.
- **Cómo lee:** solo la tabla de transacciones (Deals), no el resumen, porque
  el resumen cambia con el idioma del terminal. Acepta las cabeceras en inglés
  y en castellano, y archivos en UTF-8 o UTF-16.
- **Qué calcula:**
  - operaciones cerradas;
  - ganancia neta, con beneficio + swap + comisión de entrada y de salida (el
    spread ya está adentro del precio en el probador);
  - factor de beneficio, peor caída en dinero y en %, ganancia media y
    porcentaje de acierto;
  - si se le pasa el spread por operación, cuántos spreads gana cada
    operación (menos de 2: frágil).
- **Prueba de suerte:** bootstrap de la media bajo "no hay ventaja": 2000
  remuestreos de las operaciones centradas en cero. Devuelve la probabilidad de
  que el azar solo dé una media igual o mejor.
- **Veredicto:**
  - "perdió";
  - "no alcanza para concluir" (menos de 100 operaciones);
  - "poco probable que sea suerte" (menos de 5%);
  - "podría ser suerte" (menos de 20%);
  - "se explica por azar".
- **Salida:** un `resumen` corto, pensado para escucharse.
- **Probado en la nube:** 11 tests con informes armados a mano (HTML, XML, en
  inglés, en castellano y en UTF-16). Si se rompe la prueba de suerte, falla
  uno. Suite completa: 206 pasan.
- **Falta validar con un informe real de la PC.** Los nombres de las columnas
  en castellano son una suposición. Si no lee, el error dice qué columnas
  encontró: con eso se corrige `_COLUMNAS`.
