# Diseño — Conexión con el MCP de MetaTrader 5 en un clic

Fecha: 2026-10-08 · Módulo: `quantum-asistente-trader` · Rama: `quantumcore/ajustes-mt5-orbe-voz`

## 1. Problema

El usuario nuevo instala, aprieta **Conectar MT5** y hoy se conecta por el puente
Python local, pero el asistente no puede leer precios, posiciones ni calendario:
la app no habla con el servidor MCP que MetaTrader 5 levanta en
`127.0.0.1:22346`, y ese servidor pide una Clave API que hay que copiar desde
MT5 → Opciones → MCP.

No existe ninguna vía programática para aprovisionar esa clave: está
verificado que escribirla a mano en `assistant.ini` **apaga** el gate de
autenticación en vez de aprovisionarla, y se restauró el backup. La única vía
oficial es el botón `Generar`/`Copiar` de la GUI de MT5.

MetaTrader 5 **no arranca el terminal por nosotros**: si `terminal64` está
cerrado, no hay 22346. El arranque del terminal es exclusivo del puente
(`Mt5Local`), que llama a `mt5.initialize()`.

## 2. Objetivo

Un usuario nuevo aprieta **Conectar MT5**, recibe el paso a paso para copiar la
clave del MCP y pegarla **una sola vez**, y a partir de ahí conecta con un clic.
El flujo sin clave nunca muestra un estado rojo: el puente ya quedó conectado y
la app anda; el pareo es un paso adicional, no un requisito.

Regla de producto que gobierna todas las decisiones de abajo: *instala, aprieta
Conectar y funciona* — ningún cambio puede agregarle un paso manual que después
haya que mantener.

## 3. Decisiones

### 3.1 MCP para todo, puente de respaldo — con dos excepciones deliberadas

El MCP es la vía preferida para **lecturas**. El puente se queda con lo que el
MCP no puede hacer:

| Qué | Vía | Por qué |
|---|---|---|
| Arrancar MT5 si está cerrado | **puente** | El MCP no levanta el terminal: sin 22346 no hay servidor al que hablar. |
| Preparar orden (`order_check`) | **puente** | El MCP no expone `order_check`. Es la única validación contra el bróker antes de mandar, y no se puede sustituir. |
| Enviar orden | **puente** | Ver 3.3. |
| Cuenta, equity, posiciones | **MCP** | El puente no lo expone. |
| Precios, velas, ticks, watchlist | **MCP** | El puente no lo expone; es la cura para que el asistente deje de inventar cotizaciones. |
| Gráfico, indicadores, calendario | **MCP** | El puente no lo expone. |

`servicio.ts` enruta: MCP si responde, puente si no.

### 3.2 Whitelist en código, no en el prompt

La lista de herramientas permitidas vive en `HERRAMIENTAS_MT5_PERMITIDAS`
(`mt5-mcp.ts`), y `Mt5Mcp.llamar()` la chequea antes de salir del proceso.

Quedan **fuera**: `send_web_request`, `write_file`, `read_file`,
`replace_text_in_file`, `delete_folder`, `search_regex`, `tester_*`. `shell` no
existe porque el terminal corre con `PermissionsShell=0`.

Nunca depende de que el modelo "no se le ocurra": el texto del prompt no es una
traba.

### 3.3 Las órdenes se quedan en el puente hasta verificar el gate de demo

El puente tiene dos trabas que el MCP **no trae**:

1. **Gate de cuenta demo** — el puente aborta con `PermissionError` si la cuenta
   no es demo.
2. **Confirmación nativa de Windows** — `dialog.showMessageBox` antes de enviar.

La confirmación nativa vive *antes* del transporte en `confirmarOrden()`, así
que se mantiene intacta en cualquier camino. El gate de demo, en cambio, hay
que reponerlo del lado nuestro *antes* de llamar `trade_send_*`, y eso exige
conocer la forma exacta del payload de `get_trading_account_info` (dónde está
el flag de demo).

**Decisión: en esta iteración las órdenes siguen yendo por el puente.** No se
escribe un gate de seguridad adivinando la forma de un JSON que todavía no se
observó en vivo. Se habilita el envío por MCP sólo después de ver el payload
real y cubrirlo con test. Esto es una excepción explícita y temporal a
"MCP para todo", y queda anotada para no perderla de vista.

### 3.4 Versión de protocolo negociada, no hardcodeada

`ClienteMcpTrader` mandaba `2025-11-25` a mano tanto en el body de
`initialize` como en la cabecera `MCP-Protocol-Version`. El servidor de MT5
devuelve `2025-06-18`.

Cambio: `protocolVersion` es opcional en la config (default `2025-11-25`, o
sea cero cambio para TradingView); después de `initialize` se pasa a usar la
versión que devolvió el servidor; y la cabecera **omite** en `initialize`, que
es el único pedido donde la versión todavía no está negociada.

Verificado en vivo contra el terminal: el cliente ofrece `2025-11-25`, MT5
devuelve `2025-06-18` y el cliente pasa a esa. Por eso `Mt5Mcp` no hardcodea
ninguna — la que hace es negociar.

### 3.5 La clave se guarda cifrada o no se guarda

`ClaveMt5` envuelve `safeStorage` de Electron (DPAPI en Windows): la clave queda
ligada al usuario de Windows de esta máquina, en
`userData/clave-mcp-mt5.bin`.

Si `isEncryptionAvailable()` da `false`, **no se guarda nada** y el pareo se
repite cada arranque. Preferimos eso antes que una clave de operaciones en
texto plano sobre el disco. Un archivo que no se puede descifrar se ignora en
silencio y se vuelve a parear — no puede quedarse tirando en cada inicio.

`Mt5Mcp` construye un cliente nuevo cada vez que cambia la clave leída, así que
pegar una reemplazante funciona sin reiniciar.

### 3.6 Nombres en español, decisiones sobre la marcha

Los tools que ve el modelo se llaman en español como todo el resto del repo.
La traducción al nombre del servidor MCP (`get_trading_account_info`, …) es
interna a `Mt5Mcp`.

## 4. Arquitectura

### Componentes nuevos

**`apps/desktop/electron/main/trader/clave-mt5.ts` — `ClaveMt5`**
- `leer()`, `guardar(clave)`, `borrar()`, `estaGuardada()`.
- Recibe `AlmacenCifrado` por inyección (interfaz mínima de `safeStorage`) para
  poder testearse sin Electron.

**`apps/desktop/electron/main/trader/mt5-mcp.ts` — `Mt5Mcp`**
- Envuelve el `ClienteMcpTrader` existente con URL fija `127.0.0.1:22346/mcp`
  y el token desde `ClaveMt5`.
- `hayClave()` (sin red), `disponible()` (handshake real, **nunca lanza**),
  `reintentar()`, `llamar(herramienta, argumentos)`.
- `llamar()` filtra por la whitelist y **desenvuelve** `content[0].text`: el
  modelo recibe el dato, no el cascarón MCP. Si `isError` está en `true`, se
  convierte en excepción.
- Si `disponible()` falla, se marca caído y la próxima llamada reintenta: un
  MT5 que se abrió tarde se corte solo, sin quedar pegado en false.

**`electron/canales.ts` — `PareoMcp`** y dos canales:
`trader:guardar-clave-mt5`, `trader:estado-clave-mt5`.

### Componentes modificados

**`trader/mcp.ts`** — `protocolVersion` y `timeoutMs` opcionales; adopta la
versión del servidor; timeout con `AbortController`; mensaje propio para `401`
(«rechazó la clave…») en vez de `MCP respondio 401`.

**`trader/servicio.ts`**
- Recibe `Mt5Mcp` como octavo parámetro del constructor.
- `estadoMt5()`: si hay clave, suma `{ mcp: { activo, cuenta, posiciones } }`
  con `Promise.allSettled` — un fallo de posiciones no puede tirar abajo el
  estado de la cuenta entera.
- Nuevo `traderMt5({ herramienta, argumentos })`: valida que venga el nombre y
  que la conexión exista, y delega el chequeo de whitelist a `Mt5Mcp.llamar()`.

**`trader/conexiones.ts`**
- `pareoMt5()` devuelve el estado del pareo y se suma a `estado.mt5` en los dos
  caminos de éxito de `conectarMt5()`.
- Sin clave → `pareo.estado = 'pendiente'`, **`estado` sigue siendo
  `conectado`** (el puente anda, no hay nada rojo).
- Clave y el terminal la acepta → `'lista'`.
- Clave y el terminal la rechaza → `'rechazada'`.

**`main/index.ts`** — instancia `ClaveMt5` + `Mt5Mcp`, los pasa a
`ServicioTrader` y `ConexionesTrader`, y registra los dos IPC.

**`preload/index.ts`** — `guardarClaveMt5(clave)`, `estadoClaveMt5()`. Los
tipos salen solos de `ApiOrbe = typeof api`.

### Flujo de arranque

```
click «Conectar MT5»
  └─ Mt5Local.iniciar(ruta)      ← es quien arranca el terminal si hace falta
        ├─ responde
        │    ├─ hay clave y el handshake da OK  → pareo 'lista'
        │    ├─ hay clave y el handshake falla  → pareo 'rechazada'
        │    └─ no hay clave                    → pareo 'pendiente' (estado 'conectado')
        └─ no responde → mensaje de error, como hoy
```

### Flujo del pareo (una sola vez)

```
«Conectar MT5»  →  conectado + tarjeta con el paso a paso
  MT5 → Opciones → MCP → Copiar
  pegar en el campo  →  «Guardar clave»
  → IPC guardar-clave-mt5 → ClaveMt5.guardar() (DPAPI) → Mt5Mcp.reintentar()
  → conectarMt5() otra vez → si el handshake da OK, la tarjeta desaparece
```

## 5. Texto que ve el usuario (pendiente de aprobación)

Tarjeta, título:

> **Conectá la clave del MCP (una sola vez)**

Tarjeta, cuerpo:

> MetaTrader 5 ya está conectado. Para que el asistente además lea precios,
> posiciones y calendario en vivo, necesita la Clave API del MCP:
>
> 1. Abrí MetaTrader 5.
> 2. Andá a **Herramientas → Opciones → pestaña MCP**.
> 3. Tocá **Generar** si todavía no hay clave, y después **Copiar**.
> 4. Pegala acá abajo.
>
> Se guarda cifrada para tu usuario de Windows. No hace falta volver a
> pegarla.

Campo: placeholder `Pegá la clave del MCP…`
Botón: **Guardar clave**

Estados del botón: `Guardando…` → `Clave guardada y verificada` / `La clave no
fue aceptada. Revisá que la hayas copiado de Opciones → MCP.` / `No se pudo
guardar: Windows no permite cifrarla en este equipo.`

Si `pareo.estado === 'rechazada'`, el mismo bloque con el título
**La clave dejó de servir** y el cuerpo: *En MetaTrader 5, Opciones → MCP, tocá
Generar y Copiar, y pegala de nuevo acá abajo.*

Ningún caso deja un estado rojo en el botón principal de conexión: el puente
ya quedó conectado.

## 6. Degradación y errores

| Situación | Comportamiento |
|---|---|
| MT5 cerrado | El puente lo abre. Si no se pudo, el error de hoy, sin cambios. |
| Sin clave | Lecturas por puente donde el puente llega; `trader_mt5()` responde con el mensaje del paso a paso. Nunca rojo. |
| Clave vencida o de otra terminal (`401`) | `Mt5Mcp` dice «rechazó la clave» y `conectarMt5()` marca `pareo: 'rechazada'`. El puente sigue andando. |
| Servidor que no contesta | `timeoutMs` corta; `disponible()` da `false`; se sigue el camino del puente. |
| Herramienta fuera de la whitelist | Error inmediato, listando las permitidas. La llamada no sale del proceso. |
| `content` con `isError: true` | Se convierte en excepción con el texto del servidor. |
| Una de las dos lecturas de `estadoMt5()` falla | `allSettled`: la otra igual llega, con la razón de la falla al lado. |

## 7. Seguridad

- Ningún tool de archivos, red ni tester cruza la whitelist; el chequeo es en
  código, antes de salir del proceso.
- `PermissionsShell=0` sigue vigente.
- La clave cifrada con DPAPI; sin cifrado no se guarda.
- La clave no se imprime en logs, no viaja al renderer salvo lo que el usuario
  teclea, y no se sube a ningún lado: viaja sólo en la cabecera `Authorization`
  hacia `127.0.0.1`.
- `dialog.showMessageBox` antes de enviar cualquier orden: sin cambios.
- Gate de cuenta demo: sin cambios (las órdenes no pasan al MCP en esta
  iteración; ver 3.3).

## 8. Pruebas

**`apps/desktop` (vitest)**
- `clave-mt5.test.ts` — guardar/leer/borrar; sin cifrado disponible no guarda;
  archivo corrupto se ignora.
- `mt5-mcp.test.ts` — la whitelist rechaza fuera de lista; desenvuelve
  `content[]`; `isError` explota; `disponible()` devuelve false sin clave y sin
  lanzar; mensaje de `401`.
- `mcp-trader.test.ts` — ampliado: adopta la versión del servidor; la cabecera
  se omite en `initialize`; timeout.
- `servicio-trader.test.ts` — `estadoMt5()` con y sin clave, y fallo parcial;
  `traderMt5()` rechaza argumentos malformados.

**`test/mt5-mcp-en-vivo.test.ts`** — contra el terminal real, se saltea si no
hay `MT5_MCP_TOKEN` (necesita MT5 abierto y una clave pareada, así que en CI no
corre). Cubre: la negociación de versión de protocolo, leer cuenta y posiciones
con `Mt5Mcp`, que ninguna herramienta de escritura ni de red cruza la whitelist
con la clave buena, y que una clave inventada da el `401` con el mensaje del
pareo.

**Paridad** — `npm run build` ya corre
`scripts/verificar-herramientas-motor-voz.mjs`; `trader_mt5` debe existir en
`.ts` y en `.py`.

**Recorrido real** — parear con clave válida, ver `pareo: 'lista'`; llamar
`trader_mt5` con `get_trading_account_info` contra el terminal de verdad;
pegar una clave inventada y ver `401` traducido al mensaje de la sección 5.

## 9. Fuera de alcance

- Habilitar `trade_send_*` por MCP (3.3) — requiere verificar el gate de demo
  contra el payload real.
- Tools de modelo nuevas para gráfico, indicadores y calendario: la whitelist
  los habilita por código, pero exponerlos al modelo es un paso aparte con su
  propio texto y sus propias pruebas.
- Rotación de las claves MCP: quedaron impresas en el chat y en una captura
  (la de `.mcp.json`, la de `.codex\config.toml` y la que se usó para esta
  investigación). Cerrar con **Generar** en MT5 → Opciones → MCP y volver a
  pegarlas en cada archivo que las tenga.
- Auto-aprovisionamiento de la clave: verificado que no existe vía oficial.
