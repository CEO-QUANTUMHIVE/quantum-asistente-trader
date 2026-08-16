# Graph Report - quantum-asistente-trader  (2026-08-16)

## Corpus Check
- 79 files · ~247,181 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 605 nodes · 973 edges · 38 communities (28 shown, 10 thin omitted)
- Extraction: 95% EXTRACTED · 5% INFERRED · 0% AMBIGUOUS · INFERRED: 46 edges (avg confidence: 0.77)
- Token cost: 40,783 input · 1,802 output

## Community Hubs (Navigation)
- Servicio Trader y MT5
- Herramientas del asistente
- Canales IPC y conexiones
- Proceso principal Electron
- Motor de voz LiveKit
- UI Orbe React
- Dependencias de desarrollo
- Puente MT5 Python
- Captura de pantalla
- Empaquetado del instalador
- Navegador Quantum
- Metadatos app escritorio
- TSConfig web
- Metadatos del monorepo
- TSConfig base
- Cliente CDP TradingView
- TSConfig node
- Control de inactividad
- Scripts de build
- Audio del microfono
- Automatizacion Windows UIA
- Configuracion del servidor
- Instalador del packager
- Referencias TSConfig
- Copia local de TradingView
- Captura UI error
- Captura UI conexiones
- Prompt del sistema
- Diseno motor de voz
- Plan motor de voz
- Logo Quantum Hive
- Plan implementacion voz

## God Nodes (most connected - your core abstractions)
1. `NavegadorQuantum` - 33 edges
2. `ejecutarUna()` - 17 edges
3. `registrarIpc()` - 17 edges
4. `TradingViewDesktop` - 17 edges
5. `Mt5Local` - 16 edges
6. `ServicioTrader` - 16 edges
7. `compilerOptions` - 16 edges
8. `Mt5Falso` - 15 edges
9. `SesionLive` - 14 edges
10. `AdaptadorMt5` - 13 edges

## Surprising Connections (you probably didn't know these)
- `ServiciosHerramientas` --references--> `ServicioTrader`  [EXTRACTED]
  apps/desktop/electron/main/herramientas.ts → apps/desktop/electron/main/trader/servicio.ts
- `conectar()` --calls--> `ejecutarHerramientas()`  [EXTRACTED]
  apps/desktop/electron/main/index.ts → apps/desktop/electron/main/herramientas.ts
- `registrarIpc()` --calls--> `ejecutarHerramientas()`  [EXTRACTED]
  apps/desktop/electron/main/index.ts → apps/desktop/electron/main/herramientas.ts
- `configuracion()` --calls--> `cargarConfiguracion()`  [EXTRACTED]
  apps/desktop/electron/main/index.ts → apps/desktop/electron/main/live/configuracion.ts
- `validarConfiguracion()` --calls--> `cargarConfiguracion()`  [EXTRACTED]
  apps/desktop/electron/main/index.ts → apps/desktop/electron/main/live/configuracion.ts

## Import Cycles
- None detected.

## Communities (38 total, 10 thin omitted)

### Community 0 - "Servicio Trader y MT5"
Cohesion: 0.06
Nodes (21): ClienteMcpTrader, ConfiguracionMcpTrader, leerRespuesta(), RespuestaRpc, CategoriaMemoria, CATEGORIAS_MEMORIA, EntradaMemoriaTrader, MemoriaTrader (+13 more)

### Community 1 - "Herramientas del asistente"
Cohesion: 0.06
Nodes (47): abrirAplicacion(), abrirCarpeta(), ACCIONES_NAVEGACION, AccionNavegacion, APLICACIONES_PERMITIDAS, AplicacionPermitida, CarpetaPermitida, CARPETAS_PERMITIDAS (+39 more)

### Community 2 - "Canales IPC y conexiones"
Cohesion: 0.08
Nodes (31): AUDIO, Canal, CANALES, ConexionTrader, EstadoConexionesTrader, EstadoConexionTrader, EstadoOrbe, NOMBRE_VOZ (+23 more)

### Community 3 - "Proceso principal Electron"
Cohesion: 0.10
Nodes (32): listSources(), arrancarVision(), avisar(), capturador, conectar(), configuracion(), controlInactividad, crearBandeja() (+24 more)

### Community 4 - "Motor de voz LiveKit"
Cohesion: 0.09
Nodes (14): cargarConfiguracion(), ConfiguracionMotor, FaltaClaveProductoError, FaltaMotorUrlError, EstadoSesionMotor, MensajeElectron, MensajeWorker, OpcionesSesionMotor (+6 more)

### Community 5 - "UI Orbe React"
Cohesion: 0.08
Nodes (21): cantidadConectadas(), ConexionCard(), ConexionTrader, ESTADO_INICIAL, EstadoConexion, EstadoConexionesTrader, EstadoOrbe, estadoVisual() (+13 more)

### Community 6 - "Dependencias de desarrollo"
Cohesion: 0.07
Nodes (29): devDependencies, electron, electron-builder, electron-vite, react, react-dom, tsx, @types/node (+21 more)

### Community 7 - "Puente MT5 Python"
Cohesion: 0.14
Nodes (11): Any, AdaptadorMt5, crear_manejador(), main(), Puente local y privado entre Quantum Trader y el terminal MetaTrader 5 activo., serializar(), Mt5Falso, test_bloquea_dinero_real_aunque_haya_confirmacion() (+3 more)

### Community 8 - "Captura de pantalla"
Cohesion: 0.10
Nodes (10): CapturePurpose, CaptureResult, CHANGE_THRESHOLD, ScreenCapturer, SourceInfo, TARGET_WIDTH, hammingDistance(), HashImage (+2 more)

### Community 9 - "Empaquetado del instalador"
Cohesion: 0.08
Nodes (25): build, appId, asar, directories, extraResources, files, nsis, productName (+17 more)

### Community 11 - "Metadatos app escritorio"
Cohesion: 0.09
Nodes (21): author, name, copyright, dependencies, livekit-client, ws, description, main (+13 more)

### Community 12 - "TSConfig web"
Cohesion: 0.10
Nodes (19): compilerOptions, composite, lib, noEmit, types, exclude, extends, include (+11 more)

### Community 13 - "Metadatos del monorepo"
Cohesion: 0.10
Nodes (19): author, name, description, devDependencies, typescript, engines, node, typescript (+11 more)

### Community 14 - "TSConfig base"
Cohesion: 0.10
Nodes (19): compilerOptions, esModuleInterop, exactOptionalPropertyTypes, forceConsistentCasingInFileNames, isolatedModules, jsx, lib, module (+11 more)

### Community 15 - "Cliente CDP TradingView"
Cohesion: 0.19
Nodes (3): ObjetivoCdp, RespuestaCdp, TradingViewDesktop

### Community 16 - "TSConfig node"
Cohesion: 0.12
Nodes (15): compilerOptions, composite, lib, noEmit, types, exclude, extends, include (+7 more)

### Community 17 - "Control de inactividad"
Cohesion: 0.23
Nodes (4): AccionesInactividad, ControlInactividad, ESPERA_INACTIVIDAD_MS, Temporizador

### Community 18 - "Scripts de build"
Cohesion: 0.18
Nodes (9): configuracionRemota, env, puente, raiz, salida, binario, fuente, raiz (+1 more)

### Community 19 - "Audio del microfono"
Cohesion: 0.23
Nodes (4): floatAPcm16(), Microfono, pcm16AFloat(), Reproductor

### Community 20 - "Automatizacion Windows UIA"
Cohesion: 0.29
Nodes (6): ServiciosHerramientas, ControlWindows, ejecutarArchivo, InspeccionWindows, InspectorWindows, SCRIPT_INSPECCION

### Community 21 - "Configuracion del servidor"
Cohesion: 0.50
Nodes (4): leer_env(), main(), Configura secretos del Trader sin imprimirlos ni copiarlos al repositorio., Path

### Community 22 - "Instalador del packager"
Cohesion: 0.50
Nodes (3): instalado, raiz, resultado

## Knowledge Gaps
- **201 isolated node(s):** `Canal`, `EstadoConexionTrader`, `CapturePurpose`, `SourceInfo`, `CaptureResult` (+196 more)
  These have ≤1 connection - possible missing edges or undocumented components.
- **10 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `NavegadorQuantum` connect `Navegador Quantum` to `Servicio Trader y MT5`, `Herramientas del asistente`, `Canales IPC y conexiones`, `Proceso principal Electron`?**
  _High betweenness centrality (0.052) - this node is a cross-community bridge._
- **Why does `SesionLive` connect `Motor de voz LiveKit` to `Proceso principal Electron`?**
  _High betweenness centrality (0.026) - this node is a cross-community bridge._
- **Why does `TradingViewDesktop` connect `Cliente CDP TradingView` to `Servicio Trader y MT5`, `Proceso principal Electron`?**
  _High betweenness centrality (0.024) - this node is a cross-community bridge._
- **Are the 6 inferred relationships involving `ejecutarUna()` (e.g. with `.abrir()` and `.desplazar()`) actually correct?**
  _`ejecutarUna()` has 6 INFERRED edges - model-reasoned connections that need verification._
- **What connects `Canal`, `EstadoConexionTrader`, `CapturePurpose` to the rest of the system?**
  _201 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Servicio Trader y MT5` be split into smaller, more focused modules?**
  _Cohesion score 0.059907834101382486 - nodes in this community are weakly interconnected._
- **Should `Herramientas del asistente` be split into smaller, more focused modules?**
  _Cohesion score 0.06345848757271286 - nodes in this community are weakly interconnected._