# Graph Report - quantum-asistente-trader  (2026-08-23)

## Corpus Check
- 81 files · ~289,130 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 902 nodes · 1584 edges · 58 communities (46 shown, 12 thin omitted)
- Extraction: 86% EXTRACTED · 14% INFERRED · 0% AMBIGUOUS · INFERRED: 220 edges (avg confidence: 0.8)
- Token cost: 285,001 input · 0 output

## Community Hubs (Navigation)
- Canales IPC y estado del Orbe
- Errores RPC tipados
- Respuesta modal (texto vs voz)
- Gestor de conocimiento y habilidades
- Cliente CDP TradingView Desktop
- UI del Orbe (React)
- Foto de un solo turno (visión)
- Bridge ServicioTrader
- Config de empaquetado (electron-builder)
- Errores comunes y glosario de trading
- Gestión de riesgo y reglas de disciplina
- Instalador y distribución
- Detección de TradingView y MT5 locales
- Despliegue del motor de voz
- Configuración del motor (env vars)
- Políticas del prompt vs promesas de negocio
- Categorías de memoria del trader
- Acción del precio y estructura de mercado
- Indicadores y patrones de reversión
- API HTTP del motor (emisión de token)
- Registro de eventos del trader
- Estructura de mercado y liquidez
- Script de build custom (build.mjs)
- Selección de motor (pipeline/gemini/openai)
- Clase Agente del motor de voz
- Dependencias de desarrollo (Electron/React)
- Centro de Control (React)
- Disciplina y plan de trading
- Clase MemoriaTrader
- Prompt del trader (INSTRUCCIONES_TRADER)
- Sesiones de mercado y horarios
- Normalización de texto a voz
- Capacidades prometidas (documento comercial)
- Metadatos de paquete y lanzador
- Trampas documentadas (CLAUDE.md)
- Multi-temporalidad y barrido de liquidez
- Scripts npm del paquete desktop
- Entrypoint del worker de voz
- Provider LLM (Groq)
- Provider STT (Groq Whisper)
- Provider TTS (Fish Audio)
- Provider LLM (Bedrock/Claude)
- Dependencias LiveKit/WS
- Script de configuración del servidor
- Catálogo de voces del motor
- Rotación de credenciales AWS
- Tipo SímboloTradingView
- Dependencia electron-builder
- Dependencia react-dom
- Dependencia tsx
- Dependencia @types/react-dom
- Dependencia @types/ws
- Dependencia typescript
- Dependencia vitest
- Metadatos del paquete Python motor-de-voz

## God Nodes (most connected - your core abstractions)
1. `TradingViewDesktop` - 47 edges
2. `ServicioTrader` - 38 edges
3. `como()` - 31 edges
4. `Config` - 25 edges
5. `Dossier institucional para inversores` - 18 edges
6. `Habilidad: Analizar Gráfico` - 18 edges
7. `registrarIpc()` - 16 edges
8. `MemoriaTrader` - 16 edges
9. `RespuestaModal` - 16 edges
10. `Documento comercial (producto, landing, publicidad)` - 16 edges

## Surprising Connections (you probably didn't know these)
- `Asset con nombre fijo para la landing` --semantically_similar_to--> `El usuario final no configura nada`  [INFERRED] [semantically similar]
  deploy/publicar-version.ps1 → CLAUDE.md
- `package.json de la app de escritorio` --implements--> `Arquitectura de producto`  [INFERRED]
  apps/desktop/package.json → docs/negocio/dossier-inversores.md
- `La foto del gráfico dura un turno` --semantically_similar_to--> `Riesgos y mitigaciones`  [INFERRED] [semantically similar]
  CLAUDE.md → docs/negocio/dossier-inversores.md
- `Modo PAPER durante la beta` --semantically_similar_to--> `Paper trading`  [INFERRED] [semantically similar]
  apps/motor-voz/quantum-trader-prompt.md → docs/negocio/dossier-inversores.md
- `Política de confirmación de acciones` --semantically_similar_to--> `Gestor de riesgo determinista`  [INFERRED] [semantically similar]
  apps/motor-voz/quantum-trader-prompt.md → docs/negocio/dossier-inversores.md

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **Capacidades prometidas sin una línea de código** — docs_negocio_readme_brecha_producto, docs_negocio_documento_comercial_modo_profesor, docs_negocio_documento_comercial_bitacora_automatica, docs_negocio_documento_comercial_calendario_trading, docs_negocio_documento_comercial_bots_supervisados, docs_negocio_dossier_inversores_backtest, docs_negocio_dossier_inversores_replay, docs_negocio_dossier_inversores_modelos_onnx, docs_negocio_dossier_inversores_gestor_riesgo_determinista [EXTRACTED 1.00]
- **Workaround completo del MSIX de TradingView** — claude_msix_tradingview_desktop, claude_tradingview_copia_local, claude_no_sandbox, claude_filtro_target_cdp, claude_navegacion_pestana_chart, claude_barra_tabs_mouseover, claude_diagnostico_tradingview [EXTRACTED 1.00]
- **Despliegue del motor de voz a la VM** — apps_motor_voz_desplegar_motor_voz, apps_motor_voz_pyproject, apps_motor_voz_readme_quantum_trader_worker, apps_motor_voz_readme_quantum_trader_api, apps_motor_voz_desplegar_motor_voz_healthcheck, apps_motor_voz_readme_env_solo_servidor [EXTRACTED 1.00]
- **Flujo de decisión multi-temporalidad D-4H-1H-15m** — apps_motor_voz_src_motor_de_voz_conocimiento_multi_temporalidad_flujo_de_analisis, apps_motor_voz_src_motor_de_voz_conocimiento_estructura_mercado_temporalidades_multiples, apps_motor_voz_src_motor_de_voz_conocimiento_multi_temporalidad_confluencia, apps_motor_voz_src_motor_de_voz_habilidades_analizar_grafico, apps_motor_voz_src_motor_de_voz_estrategias_ejemplo_temporalidades [INFERRED 0.85]
- **Checklist previo a operar (contexto, riesgo, reglas, confirmación)** — apps_motor_voz_src_motor_de_voz_conocimiento_accion_precio_contexto, apps_motor_voz_src_motor_de_voz_conocimiento_estructura_mercado_no_operar_contra_tendencia, apps_motor_voz_src_motor_de_voz_conocimiento_gestion_riesgo_relacion_riesgo_beneficio, apps_motor_voz_src_motor_de_voz_conocimiento_gestion_riesgo_calculo_del_lote, apps_motor_voz_src_motor_de_voz_habilidades_preparar_operacion_procedimiento, apps_motor_voz_src_motor_de_voz_habilidades_preparar_operacion_confirmacion_explicita [INFERRED 0.85]
- **Ciclo emocional destructivo y su supervisión** — apps_motor_voz_src_motor_de_voz_conocimiento_psicologia_ciclo_emocional, apps_motor_voz_src_motor_de_voz_conocimiento_psicologia_venganza, apps_motor_voz_src_motor_de_voz_conocimiento_psicologia_euforia, apps_motor_voz_src_motor_de_voz_conocimiento_psicologia_frustracion, apps_motor_voz_src_motor_de_voz_conocimiento_errores_comunes_romper_ciclo_de_errores, apps_motor_voz_src_motor_de_voz_habilidades_supervisar_disciplina_procedimiento [INFERRED 0.85]

## Communities (58 total, 12 thin omitted)

### Community 0 - "Canales IPC y estado del Orbe"
Cohesion: 0.06
Nodes (52): AUDIO, Canal, CANALES, ConexionTrader, EstadoConexionTrader, EstadoOrbe, NOMBRE_VOZ, VOCES_DISPONIBLES (+44 more)

### Community 1 - "Errores RPC tipados"
Cohesion: 0.08
Nodes (44): ErrorHerramientaJson, ErrorMt5, ErrorTradingView, ErrorValidacion, mensajeDeError(), tipoDeError(), TipoErrorHerramienta, abrirAplicacion() (+36 more)

### Community 2 - "Respuesta modal (texto vs voz)"
Cohesion: 0.08
Nodes (31): AgentSession, _audio(), Any, Por donde sale la respuesta: lo escrito se contesta escribiendo. Sin esto el…, Enciende o apaga la salida de audio sin repetir el estado que ya tiene.…, El mismo candado que usa el callback por defecto de livekit-agents.…, Apaga el audio mientras se contesta un mensaje escrito. Lleva un contador y no…, Cuantas respuestas escritas quedan sin terminar. (+23 more)

### Community 3 - "Gestor de conocimiento y habilidades"
Cohesion: 0.07
Nodes (37): cargar_estrategia(), cargar_habilidad(), cargar_por_situacion(), cargar_tema(), listar_estrategias(), listar_habilidades(), listar_temas(), Gestor de conocimiento de trading: carga bajo demanda, nunca todo en el prompt. (+29 more)

### Community 5 - "UI del Orbe (React)"
Cohesion: 0.09
Nodes (17): ConexionTrader, ESTADO_INICIAL, EstadoConexion, EstadoConexionesTrader, EstadoOrbe, estadoVisual(), FuenteInfo, Orbe() (+9 more)

### Community 6 - "Foto de un solo turno (visión)"
Cohesion: 0.11
Nodes (22): FotoDelTurno, pide_ver_grafico(), Any, La foto del grafico vale para el turno que la pidio y nada mas.…, Detecta un pedido explicito de vision sin dejarla encendida siempre., Se acuerda a que mensaje se le pego una foto, para poder sacarla., Anota el mensaje que acaba de recibir la foto. Antes borra la anterior: nunca…, Saca la foto del historial. Se puede llamar de mas sin problema. (+14 more)

### Community 7 - "Bridge ServicioTrader"
Cohesion: 0.14
Nodes (3): como(), numeroPositivo(), ServicioTrader

### Community 8 - "Config de empaquetado (electron-builder)"
Cohesion: 0.08
Nodes (25): build, appId, asar, directories, extraResources, files, nsis, productName (+17 more)

### Community 9 - "Errores comunes y glosario de trading"
Cohesion: 0.11
Nodes (26): Diario de trading, Error: aumentar lote después de perder, Error: mirar el P&L en vez del setup, Cómo romper el ciclo de errores, FOMO (Fear Of Missing Out), Revenge Trading, Términos de psicología (FOMO, revenge trading, overtrading, tilt, paper/diamond hands), Tilt (+18 more)

### Community 10 - "Gestión de riesgo y reglas de disciplina"
Cohesion: 0.13
Nodes (26): Las 10 reglas del trader rentable, Los 10 errores que destruyen cuentas, Gestión de Riesgo, Cálculo del lote (position sizing), Efecto compuesto y asimetría del drawdown, Errores comunes de gestión de riesgo, Máximo de pérdida diaria (3%), Regla de oro: 1-2% por trade (+18 more)

### Community 11 - "Instalador y distribución"
Cohesion: 0.13
Nodes (23): AGENTS.md — Instrucciones para agentes, Script dist:win, extraResources del puente MT5, Instalador NSIS Quantum-Asistente-Trader-Setup, Versión del producto (0.4.6), centro.html del Centro de Control, CSP del Centro de Control, CLAUDE.md — Reglas del repo (+15 more)

### Community 12 - "Detección de TradingView y MT5 locales"
Cohesion: 0.16
Nodes (13): EstadoConexionesTrader, buscarCandidatosMicrosoftStore(), buscarTerminalesMt5Instalados(), candidatosPorDefecto(), ConexionesTrader, Dependencias, detectarTerminalMt5Corriendo(), ejecutarArchivo (+5 more)

### Community 13 - "Despliegue del motor de voz"
Cohesion: 0.12
Nodes (22): Healthcheck /api/salud, El deploy no toca el .env del servidor, El deploy reinicia servicios en producción, pyproject.toml de motor_de_voz, Dependencia livekit-agents[aws,fishaudio,google,groq,openai,silero], Estilo de respuesta corto y directo, README del motor de voz, Arquitectura en la VM: dos servicios systemd (+14 more)

### Community 14 - "Configuración del motor (env vars)"
Cohesion: 0.14
Nodes (17): cargar(), ConfigInvalida, _leer_productos(), _leer_prompt(), RuntimeError, Unico punto del motor que lee variables de entorno. Ningun otro modulo debe…, Los productos habilitados, en un mapa clave -> agente. Se declara al reves de…, El prompt, de la variable o del archivo que ella apunte. (+9 more)

### Community 15 - "Políticas del prompt vs promesas de negocio"
Cohesion: 0.17
Nodes (20): Memoria local del estilo del usuario, Política de confirmación de acciones, Ejecución supervisada con MetaTrader, Modo Profesor, Dossier institucional para inversores, Arquitectura de producto, Backtest, Datos y ventaja acumulativa (+12 more)

### Community 16 - "Categorías de memoria del trader"
Cohesion: 0.12
Nodes (9): CategoriaMemoria, CATEGORIAS_MEMORIA, EntradaMemoriaTrader, OperacionMemoria, validarContenido(), LADOS_ORDEN, ModoTrading, OrdenPreparada (+1 more)

### Community 17 - "Acción del precio y estructura de mercado"
Cohesion: 0.14
Nodes (18): Acción del Precio (Price Action), El precio descuenta todo, Falso quiebre (Fakeout), Quiebre y retest, Rechazo de nivel, Señales de cambio de tendencia, Regla de la polarización, Términos de análisis (breakout, pullback, retest, fakeout, gap, whipsaw) (+10 more)

### Community 18 - "Indicadores y patrones de reversión"
Cohesion: 0.18
Nodes (18): Divergencia precio-indicador, El error del principiante vs el del avanzado, Patrones de continuación (tres soldados, tres cuervos, inside bar), Patrones de vela de reversión (pin bar, engulfing, doji), Términos de indicadores (RSI, MACD, EMA, SMA, Bollinger, ATR, VWAP), Indicadores Técnicos, Bandas de Bollinger, MACD (+10 more)

### Community 19 - "API HTTP del motor (emisión de token)"
Cohesion: 0.22
Nodes (14): Application, _cors(), crear_app(), emitir_token(), _ip_cliente(), Limitador, main(), preflight() (+6 more)

### Community 20 - "Registro de eventos del trader"
Cohesion: 0.14
Nodes (6): EventosTrader, EventoTrader, TipoEventoTrader, TIPOS_EVENTO_TRADER, nombreSeguro(), temporales

### Community 21 - "Estructura de mercado y liquidez"
Cohesion: 0.18
Nodes (17): El contexto lo es todo (5 preguntas pre-trade), Zonas de valor, Estructura de Mercado, HH/HL y LH/LL, Liquidez (órdenes pendientes), Nunca operar contra la tendencia del diario, Soportes y resistencias, Tendencia (alcista, bajista, rango) (+9 more)

### Community 22 - "Script de build custom (build.mjs)"
Cohesion: 0.15
Nodes (13): configuracionRemota, env, herramientas, puente, raiz, salida, herramientasDeclaradasEnPython(), herramientasImplementadasEnTs() (+5 more)

### Community 23 - "Selección de motor (pipeline/gemini/openai)"
Cohesion: 0.27
Nodes (15): Config, componentes(), _gemini(), MotorNoDisponible, opciones_gemini(), opciones_openai(), _openai(), _pipeline() (+7 more)

### Community 24 - "Clase Agente del motor de voz"
Cohesion: 0.17
Nodes (10): Agent, Agente, Arma el mensaje del camino escrito, con foto si la piden. Devuelve un…, El agente que atiende la sala. Recibe el prompt ya armado. No lo construye:…, Lo primero que dice al entrar alguien. Es una instruccion, no un texto literal:…, El camino hablado. Solo corre cuando el turno vino del STT., Le adjunta al mensaje el cuadro actual de la ventana compartida. **Mientras…, ChatContext (+2 more)

### Community 25 - "Dependencias de desarrollo (Electron/React)"
Cohesion: 0.13
Nodes (15): devDependencies, electron, electron-vite, react, @types/node, @types/react, vite, @vitejs/plugin-react (+7 more)

### Community 26 - "Centro de Control (React)"
Cohesion: 0.14
Nodes (6): CentroControl(), EntradaMemoria, EstadoConexiones, EventoTrader, Pestana, TEMAS_CONOCIMIENTO

### Community 27 - "Disciplina y plan de trading"
Cohesion: 0.16
Nodes (15): Disciplina y Plan de Trading, La trampa del "esta vez es diferente", Plan de trading escrito, El stop se pone antes de entrar, Validación del plan a 30 trades, Errores Comunes del Trader, Error: cambiar de sistema constantemente, Error: mover el stop (+7 more)

### Community 29 - "Prompt del trader (INSTRUCCIONES_TRADER)"
Cohesion: 0.18
Nodes (14): Prompt del sistema Quantum Asistente Trader, Escenarios condicionales, nunca certeza, Herramientas trader_*, nunca el navegador, Ids de parámetros de indicadores (in_0, in_1, in_2), Modo PAPER durante la beta, Nunca inventar una vela, un precio ni un indicador, Procedimiento de análisis técnico, Nunca pedir URLs ni variables técnicas al usuario (+6 more)

### Community 30 - "Sesiones de mercado y horarios"
Cohesion: 0.22
Nodes (13): Error: operar fuera de horario, Riesgo por sesión, Sesiones de Trading, Cuándo NO operar (domingo, viernes tarde, noticias de alto impacto), El horario como regla, Sesión Nueva York (12:00-21:00 GMT), Overlap Londres-Nueva York (12:00-16:00 GMT), Sesión Sídney (22:00-07:00 GMT) (+5 more)

### Community 31 - "Normalización de texto a voz"
Cohesion: 0.23
Nodes (11): _hora(), normalizar(), numero_en_palabras(), Convierte el texto del LLM en texto que se puede pronunciar. El TTS lee…, Deletrea un entero en español. Cubre de 0 a 999.999., Deja el texto listo para que el TTS lo lea sin equivocarse., normalizar_para_voz(), _primer_limite() (+3 more)

### Community 32 - "Capacidades prometidas (documento comercial)"
Cohesion: 0.36
Nodes (11): Documento comercial (producto, landing, publicidad), Asistente flotante (orbe sobre TradingView), Bitácora automática, Bots supervisados, Calendario de trading, Centro de Control, Disciplina y autosabotaje, Estrategias personales (+3 more)

### Community 33 - "Metadatos de paquete y lanzador"
Cohesion: 0.20
Nodes (10): launch.json del entorno de desarrollo, Configuración dev (corepack pnpm, puerto 5173), package.json de la app de escritorio, author, name, copyright, description, main (+2 more)

### Community 34 - "Trampas documentadas (CLAUDE.md)"
Cohesion: 0.20
Nodes (10): Marcador de tests smoke (no corren por defecto), Errores de herramientas tipados con trace_id TRADER-XXXX, Errores RPC tipados con trace_id, Errores tragados = horas perdidas, El JS de tradingview-desktop.ts viaja como string, Herramientas declaradas en dos lados que se desincronizan, tradingview-dibujos.test.ts, Ningún test dispara procesos reales (+2 more)

### Community 35 - "Multi-temporalidad y barrido de liquidez"
Cohesion: 0.24
Nodes (10): Error: no usar stop loss, Barrido de liquidez, Regla de las temporalidades múltiples (D/4H/1H/15m), Overtrading, Multi-Temporalidad, Flujo de análisis multi-temporalidad (D → 4H → 1H → 15m), Regla de las 3 temporalidades, Temporalidades por estilo (swing, day trading, scalping) (+2 more)

### Community 36 - "Scripts npm del paquete desktop"
Cohesion: 0.25
Nodes (8): scripts, build, dev, dist:win, packager:setup, preview, test, typecheck

### Community 37 - "Entrypoint del worker de voz"
Cohesion: 0.29
Nodes (5): entrypoint(), El worker de LiveKit: cablea el motor con una sala y arranca la conversacion.…, El motor de voz de QuantumHive. Tres motores intercambiables detras de una sola…, JobContext, rtc_session

### Community 38 - "Provider LLM (Groq)"
Cohesion: 0.33
Nodes (6): crear(), opciones(), Any, LLM, Generacion de respuestas con Groq. El plugin aplica reasoning_effort='low'…, El default del plugin es llama-3.3: hay que pedir gpt-oss explicito.

### Community 39 - "Provider STT (Groq Whisper)"
Cohesion: 0.33
Nodes (6): crear(), opciones(), Any, Transcripcion con Groq Whisper., El plugin trae language='en' por defecto: hay que forzar el idioma. `prompt` es…, STT

### Community 40 - "Provider TTS (Fish Audio)"
Cohesion: 0.33
Nodes (6): crear(), opciones(), Any, Sintesis de voz con Fish Audio. Este modulo es el unico punto que conoce a…, El default de latency_mode es 'balanced'; para Live queremos 'low'. `speed` y…, TTS

### Community 41 - "Provider LLM (Bedrock/Claude)"
Cohesion: 0.40
Nodes (5): crear(), opciones(), Any, LLM, Generacion de respuestas con Claude via AWS Bedrock. Alternativa a Groq dentro…

### Community 42 - "Dependencias LiveKit/WS"
Cohesion: 0.40
Nodes (5): dependencies, livekit-client, ws, livekit-client, ws

### Community 43 - "Script de configuración del servidor"
Cohesion: 0.50
Nodes (4): leer_env(), main(), Configura secretos del Trader sin imprimirlos ni copiarlos al repositorio., Path

### Community 44 - "Catálogo de voces del motor"
Cohesion: 0.40
Nodes (5): catalogo_de_voces(), Catalogo de voces y voz por defecto del motor pedido. El pipeline no entra aca:…, Una voz del catalogo, como la ve el visitante. El genero no es un adorno: el…, Voz, NamedTuple

## Ambiguous Edges - Review These
- `package.json de la app de escritorio` → `Configuración dev (corepack pnpm, puerto 5173)`  [AMBIGUOUS]
  .claude/launch.json · relation: references
- `README del motor de voz` → `Healthcheck /api/salud`  [AMBIGUOUS]
  apps/motor-voz/DESPLEGAR-MOTOR-VOZ.ps1 · relation: references
- `Señales de cambio de tendencia` → `Volumen en clímax`  [AMBIGUOUS]
  apps/motor-voz/src/motor_de_voz/conocimiento/volumen.md · relation: conceptually_related_to

## Knowledge Gaps
- **134 isolated node(s):** `Canal`, `EstadoConexionTrader`, `TipoErrorHerramienta`, `APLICACIONES_PERMITIDAS`, `CARPETAS_PERMITIDAS` (+129 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **12 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **What is the exact relationship between `package.json de la app de escritorio` and `Configuración dev (corepack pnpm, puerto 5173)`?**
  _Edge tagged AMBIGUOUS (relation: references) - confidence is low._
- **What is the exact relationship between `README del motor de voz` and `Healthcheck /api/salud`?**
  _Edge tagged AMBIGUOUS (relation: references) - confidence is low._
- **What is the exact relationship between `Señales de cambio de tendencia` and `Volumen en clímax`?**
  _Edge tagged AMBIGUOUS (relation: conceptually_related_to) - confidence is low._
- **Why does `package.json de la app de escritorio` connect `Metadatos de paquete y lanzador` to `Scripts npm del paquete desktop`, `Config de empaquetado (electron-builder)`, `Dependencias LiveKit/WS`, `Instalador y distribución`, `Políticas del prompt vs promesas de negocio`, `Dependencias de desarrollo (Electron/React)`?**
  _High betweenness centrality (0.025) - this node is a cross-community bridge._
- **Why does `TradingViewDesktop` connect `Cliente CDP TradingView Desktop` to `Canales IPC y estado del Orbe`, `Categorías de memoria del trader`, `Registro de eventos del trader`, `Errores RPC tipados`?**
  _High betweenness centrality (0.025) - this node is a cross-community bridge._
- **Why does `Arquitectura de producto` connect `Políticas del prompt vs promesas de negocio` to `Metadatos de paquete y lanzador`, `Instalador y distribución`?**
  _High betweenness centrality (0.019) - this node is a cross-community bridge._
- **Are the 17 inferred relationships involving `Config` (e.g. with `crear_app()` and `emitir_token()`) actually correct?**
  _`Config` has 17 INFERRED edges - model-reasoned connections that need verification._