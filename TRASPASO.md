# Traspaso, 19/12/2026

Para arrancar una sesión nueva en este repo. Las reglas y trampas están en
`CLAUDE.md`; acá va sólo en qué quedó todo. **Este repo es público**: no
escribas acá datos privados.

## Memoria vectorial y tokens, medido el 20/12/2026 (0.7.1)

Contra Neon, sólo lectura. Anda: pgvector 0.8.7, `recuerdos` y `temas` con
vector(384), y los 14 vectores de temas mirados coinciden con su texto. La búsqueda
corre en la RAM de la PC, no en Neon. Topes: 5 temas por turno (3 parecidos y 2
últimos), 40 recuerdos fijos y 5 por turno. Con 300 temas simulados van 5 (unos 170
tokens contra 5.000 de mandar todo), en 65 ms.

Pedido real en la app (Groq, usuario con 8 temas y 3 recuerdos): 28.085 a 28.985
tokens de entrada, 0 en caché. Reparto estimado por caracteres: 95 herramientas
unos 19.500, instrucciones unos 8.400, temas y recuerdos unos 250. La memoria no es
lo que gasta.

Para la nube:
1. Las 95 herramientas van enteras en cada pedido. `trader_guardar_estrategia` sola
   pesa 6.775 caracteres.
2. Los temas se buscan sólo por vector, con mínimo 0,50. "¿cómo iba el bot de
   Bollinger?" da 0,41 contra el tema de BollingerRebote y no lo trae. Los recuerdos
   ya suman palabras en común (`Banco.relacionados`); los temas no.
3. Las estrategias enseñadas van todas enteras al prompt, sin tope (`agente.py:592`).
   Hoy no hay ninguna guardada.
4. Con PropiaCruce entre los temas, dijo que no había ninguna estrategia con ese
   nombre; dos turnos después contó que se había registrado.

## Prueba en la PC de todo unido, 0.7.1, 20/12/2026

Rama `quantumcore/bloqueantes-ordenes-mt5`, con `fabrica-estrategias` (8403b1e)
por fast-forward. Demo de FTMO, sin enviar órdenes. Puente recompilado.
Instalador 0.7.1 compilado sin publicar e instalado en las dos PC (la segunda, por
SSH en la red local con `PREPARAR-OTRA-PC.cmd`, rama `puente-pc-marcos`; motor listo
en 47 s la primera vez). MetaTrader y la voz no se probaron en la segunda.

Tests: motor 336, app 410, puente 23. Sin fallos.

Anda: `QH_ExportarVelas` compila y exporta un año con spread; la fábrica con Groq
real; `registrar_propia`; EA con horario (compila); sin estrategia activa no se
prepara ninguna orden; sin stop se rechaza; US30 se resuelve a US30.cash al pedir
precio; avisa que el mercado está cerrado; resultado del probador 22 s después de
terminar (antes 40); limpieza de `_MEI` (30 carpetas, 1,3 GB).

Para la nube:

1. **El asistente ofreció crear una estrategia "Sin Límites" para esquivar el
   bloqueo.** Lo frenó sólo que Aprender estaba apagado. Una estrategia sin
   ningún límite no debería poder activarse.
2. Un resumen de YouTube cargado queda en `propuesta` para siempre:
   `probar_una` sólo se llama desde `proponer_y_probar`, con las nuevas.
3. `proponer_y_probar` sin CSV (30 días de M5 por MCP) falla: "el MCP no devolvio
   una lista de velas en history". Con 30 minutos la misma herramienta devuelve
   `{"ok":true,"history":[{"time","open",...,"spread"}]}`, que el lector entiende.
   Sospecha sin confirmar: el tamaño de la respuesta por RPC.
4. `trader_generar_ea` no tiene `hora_desde`/`hora_hasta`, aunque la
   especificación y el EA sí: el bot pedido de 16 a 18 se creó sin horario (lo
   avisó).
5. Groq a veces devuelve `json_validate_failed` al proponer (1 de 2 vueltas) y la
   fábrica sigue con estrategias al azar.
6. La hora en charla: sin volver a leer el precio dijo "viernes 20 de diciembre"
   y "domingo 10 de la noche" (eran las 10:38 del domingo en NY). Con lectura, bien.
7. `trader_preparar_orden` no resuelve "US30" (el asistente reintentó solo con
   US30.cash).

Sin probar: avisos reales al celular, Deriv en vivo (no hay terminal), una orden
de punta a punta, la instalación de una actualización real.

## Lo primero que hay que resolver

La rama de la nube ya está unida y probada desde la ventana de la app
(18/12/2026, usuario `prueba-claude`):

- **`trader_estado_mt5`**: contesta `rpc ok`; el saldo coincidió con el que da
  MT5 directo. Los fallos viejos del log eran todos de la sonda.
- **Conectar MT5** no encontraba los terminales instalados si MT5 estaba
  cerrado. Arreglado (trampa 8 de `CLAUDE.md`).
- **Memoria**: aprendió un hábito, y en una sesión nueva lo usó ante una pregunta
  con otras palabras.
- **Instalador** 0.6.2 armado en `apps/desktop/release/`, sin publicar. Se probó
  `win-unpacked`, no la instalación con el `.exe`.

- **Puente MT5**: ya no queda vivo al cerrar la app, y MT5 sigue abierto
  (comprobado en la PC). No usar `taskkill /T` ahí: el terminal es hijo del
  puente y se cierra con él. Eso pasa en el commit `ca8142e`.

El instalador 0.6.5 (19/12, sin publicar) trae todo lo de esta página. Se probó
`win-unpacked`; la instalación con el `.exe`, no.

## Rama `quantumcore/arreglos-072`, 21/12/2026

Sale de `quantumcore/integracion-072` (5267433). Arreglos de la prueba de la
0.7.2 en la PC (TRASPASO, "Prueba de la 0.7.2 en la PC"):
1. Decir que hizo algo sin herramienta: `afirmaciones.py` mira cada respuesta;
   si afirma en primera persona algo hecho (generé, compilé, abrí, guardé...) o
   un resultado ("pasa lo mismo") y en ese turno no corrió ninguna herramienta,
   el agente se corrige enseguida (una vez por turno) y lo hace con la
   herramienta. Queda en la charla guardada como `afirmacion_sin_herramienta`.
   `QH_FILTRO_AFIRMACIONES=0` lo apaga.
2. "Probá con US30" sin volver a llamar: misma corrección, y la nota del turno
   pide llamar otra vez la herramienta.
3. "US30 cash" con espacio: la app prueba "US30.cash" y "US30cash" en el puente
   y compara sin espacios ni puntos contra la lista de MT5.
4. Resumen sin `tipo`: la IA recibe los valores del bloque de arriba (stop, TP,
   lado y parámetros) y esos mandan sobre lo que arme; más tokens (2500).

## Rama `quantumcore/integracion-072`, 20/12/2026 (para probar todo junto)

Junta la 0.7.2 (`arreglos-071` 0227eec) con supervisor-riesgo (6d8c9e5),
corte-desvio-ea (69befc3), prueba-sobreajuste (150c831) y filtro-noticias
(ec1720c). Conflictos solo en `index.ts` (supervisor y corte arrancan los dos) y
en este archivo. Además:
- El código del EA va comprimido al instalarlo (`codigo_gz`, gzip en base64):
  el EA generado ya pesaba 13,4 KB de los 15 KB del RPC; comprimido, 6 KB.
- `trader_noticias` queda en la memoria de herramientas con cómo se pide; la
  tabla se actualiza sola al arrancar (hash nuevo). Chequeo de herramientas: 88.

## Rama `quantumcore/supervisor-riesgo`, 20/12/2026 (etapa 3)

Sale de `quantumcore/arreglos-071` (0227eec). Supervisor de exposición total
entre cuentas (`trader/supervisor-riesgo.ts`), aditivo: sin topes no hace nada.

- Cada app escribe cada 15 s una foto de su cuenta (saldo, moneda y riesgo de
  cada posición hasta su stop) en `%LOCALAPPDATA%\QuantumTrader\exposicion\`, o
  en la carpeta que diga la config (puede ser compartida por la red para que las
  dos PC se vean). Lee las fotos de menos de 2 minutos y suma por moneda.
- Topes en `%LOCALAPPDATA%\QuantumTrader\supervisor.json` o variables:
  `riesgoTotalMaxPct` (QH_SUPERVISOR_RIESGO_TOTAL_PCT), `riesgoPorActivoMaxPct`
  (QH_SUPERVISOR_RIESGO_ACTIVO_PCT), `posicionesMax` (QH_SUPERVISOR_POSICIONES_MAX),
  `alPasarse` "avisar" o "frenar_bots" (QH_SUPERVISOR_AL_PASARSE),
  `carpeta` (QH_SUPERVISOR_CARPETA), `frescuraSegundos`.
  Ejemplo: `{"riesgoTotalMaxPct": 3, "riesgoPorActivoMaxPct": 2, "posicionesMax": 6, "alPasarse": "avisar"}`.
- Una orden del asistente o del replicador que pase un tope no sale; un EA
  nuevo no se pone si el total ya está en el tope; si los EAs lo pasan solos,
  aviso al celular una vez y, con "frenar_bots", frena los bots de esa cuenta.
  No cierra posiciones (eso sigue siendo del guardián).
- Puente: `riesgo()` ahora trae `moneda`, y por posición `precioApertura` y
  `lado`. Hay que recompilar el puente (CONSTRUIR.cmd); sin eso el riesgo de las
  posiciones sale sin medir y el supervisor solo cuenta posiciones.
- Una posición sin stop se lista aparte (no se puede medir su riesgo).
## Rama `quantumcore/corte-desvio-ea`, 20/12/2026

Sale de `quantumcore/arreglos-071` (bd85529). Corte automático de un EA en
demo cuando en vivo se aleja de su backtest (`trader/corte-desvio.ts`, en el
proceso principal, cada minuto).

- Compara las operaciones cerradas del bot (por mágico) con su `ultimoTest`
  del probador: acierto (binomial, con 2 errores estándar de margen), racha
  de pérdidas (probabilidad de verla con el acierto del backtest), pérdida
  media (bruta/perdedoras, sale del neto y el factor) y drawdown. Mínimo 15
  operaciones (el drawdown no espera) y backtest de 30 o más.
- Al cruzar: `detener` (saca el EA del gráfico, no cierra la posición), anota
  en `%LOCALAPPDATA%\QuantumTrader\corte-desvio.jsonl` y avisa al celular.
  Nunca manda órdenes. Si se vuelve a poner, juzga sólo lo posterior al corte.
- Cuentas reales: no toca nada salvo `cuentasReales: true` en
  `corte-desvio.json` (misma carpeta) o `QH_CORTE_DESVIO_REALES=1`. Umbrales
  en ese archivo; `QH_CORTE_DESVIO=0` lo apaga.
- Puente: `/resultados` con `detalle: true` manda cada operación
  `[posición, neto]`. **Hay que recompilar el puente**; con el viejo juzga
  acierto y drawdown, no racha ni pérdida media.
- La sombra no tiene EA: la sigue bajando `fabrica/circuito.py`.
- Tests: app 431 (falla el de siempre en Linux), puente 23.

## Rama `quantumcore/arreglos-071`, 20/12/2026

Sale de `quantumcore/fabrica-estrategias` (8403b1e) unida con la 0.7.1 de
`quantumcore/bloqueantes-ordenes-mt5` (d431352 y lo que Hola subió después).

Arreglos de la prueba de la 0.7.1:
- (a) Riesgo: `trader_activar_estrategia` solo activa una estrategia con riesgo
  por operación (o lote máximo) y pérdida diaria definidos (`riesgo-minimo.ts`,
  `QH_RIESGO_MINIMO=0` lo apaga en la PC). El mensaje que sugería "activá una
  estrategia sin límites" ya no existe; prompt y descripciones prohíben ofrecer
  atajos para saltear límites o bloqueos.
- (b) Un resumen de YouTube que se traduce pasa enseguida por el filtro
  (`cargar_resumen`, también por línea de comandos con `--velas`).
- (c) Velas de 30 días: la app las baja del MCP en tramos (`trader_exportar_velas`,
  `exportar-velas.ts`) a `%LOCALAPPDATA%\QuantumTrader\datos\<símbolo>_<tf>.csv` y
  el motor lee el archivo. Causa: el RPC de LiveKit no lleva más de 15 KB y los
  argumentos iban como lista.
- (d) `trader_generar_ea` toma `hora_desde`/`hora_hasta` en hora de la persona y
  las pasa a hora del servidor con `get_time_information`; si la persona dijo
  un horario y no viene, no genera.
- (e) Si Groq falla (json_validate_failed) la fábrica reintenta una vez y, si
  sigue, frena y avisa; al azar solo con `--sin-ia`.
- (f) Cada turno lleva la fecha y la hora reales (PC y Nueva York).

Memoria:
- Herramientas en la memoria vectorial (`memoria_herramientas.py`, tabla
  `herramientas` en Neon, clave nombre+hash): por turno va un núcleo de 8 y las
  10 que encuentra la búsqueda (vector más palabras), más las del turno anterior
  y las usadas. `trader_buscar_herramientas` trae más. Mientras no hay vectores,
  grupos por palabras (`seleccion_herramientas.py`). `QH_HERRAMIENTAS_TODAS=1`
  vuelve a mandar todas; `QH_HERRAMIENTAS_POR_TURNO` cambia el tope. Las
  órdenes pasan siempre por los límites en la app, vayan o no en el pedido.
- Temas: vector más palabras en común (BollingerRebote ahora se separa en dos
  palabras), tope de 300 caracteres por tema.
- Estrategias enseñadas: 8 en el prompt, 240 caracteres cada una; las demás por
  nombre.
- Nota de cada turno: no afirmar que algo existe o no sin consultarlo.
- Scripts para la PC: `scripts/medir_herramientas.py` (tokens y aciertos con
  17 frases) y `scripts/verificar_memoria.py` (Neon: tablas, temas por turno,
  topes).

## Rama `quantumcore/filtro-noticias`, 20/12/2026

Sale de `quantumcore/arreglos-071` (bd85529). Pedido de Sergio: filtro de noticias
de alto impacto. Apagado por defecto; lo prende la persona (`trader_noticias
accion=configurar activo=true`).

- **Bots**: el EA generado (`bots/mql5.py`, `NoticiaEnCurso`) mira el calendario
  propio de MT5 (`CalendarValueHistory`) una vez por minuto y no abre operaciones
  nuevas dentro de la ventana. Si `cerrar=1`, cierra las suyas. La configuración
  la deja la app en `Common/Files/QuantumTrader/noticias.cfg` al abrir y al
  configurar; sin archivo o con `activo=0` no hace nada; en el probador tampoco.
  El latido sigue en `operando`; la pausa va en `<nombre>.noticias.txt`.
- **App** (`trader/filtro-noticias.ts`): calendario por el MCP de MT5
  (`economic_calendar_list_events_by_currency` + `economic_calendar_list_values`,
  hora del servidor corregida con `get_time_information`); si falla, Forex
  Factory semanal (gratis, sin claves, guardado una hora); si fallan los dos, lo
  último leído con aviso. `trader_noticias`: `proximas`, `estado` (por símbolo, o
  los bots en pausa) y `configurar` (ventanas, cerrar o no, importancia,
  monedas por símbolo, frenar o no las órdenes del asistente).
  `trader_preparar_orden` se niega dentro de la ventana.
- Monedas: US30, US100, US500 y otros índices de EE. UU. → USD; DE40 → EUR;
  pares por sus dos monedas; el resto, las del bróker. Sintéticos de Deriv:
  nunca se pausan (el EA lleva la versión vacía).
- El EA creció ~3 KB: el pedido a la app queda en 12,8 KB de los 14 KB que
  aguanta el RPC (`test_generar_manda_el_codigo_a_la_app`).

Sin probar en la PC: que el EA compile, el formato real de los dos
`economic_calendar_*` del MCP (el lector es tolerante, y si no entiende pasa a la
web) y una pausa real con noticia.

## Rama `quantumcore/sinteticos`, 20/12/2026

Sale de `quantumcore/fabrica-estrategias` (ed2ab53). Pedido de Sergio: índices
sintéticos (Deriv en MT5) de punta a punta, y estrategias que arma la persona
con el asistente, como función de la app para todos.

- `bots/sinteticos.py` y `trader/sinteticos.ts`: reconocen Volatility, Boom,
  Crash, Step, Jump, Range Break, DEX, etc. (y `QH_SIMBOLOS_24_7`).
- Especificación: símbolos con espacios y paréntesis (solo sintéticos; "US 30"
  sigue siendo error) y lote desde 0,001. El EA ya lee punto, lote y stop
  mínimo del bróker.
- Lectura de precio: los sintéticos salen siempre abiertos (`sintetico: true`).
  Los límites de horario de la estrategia no miran días, así que no frenan
  fines de semana.
- Fábrica: `trader_fabrica accion=registrar_propia` (origen `propia`): entra con
  los parámetros elegidos, se mide con costos en toda la historia (sin tramo no
  visto ni conteo de la IA), pasa a MT5 si gana neto con 30 operaciones o más, y
  sigue MT5, sombra, demo y real con ok.
- Prompt: sintéticos 24/7 y registrar la estrategia propia sin cambiarle números,
  repitiendo la regla antes y esperando el sí.

## Rama `quantumcore/arreglos-voz-2`, 20/12/2026

Sale de `quantumcore/arreglos-prueba-2`. Arreglos de la prueba de voz en la PC
(demo de FTMO, sin órdenes):

1. "US30" no existía en FTMO (es "US30.cash"): `trader_mt5` resuelve el nombre
   del bróker antes de llamar al MCP (primero el puente, si no la lista de
   Observación) y devuelve `simboloPedido` y `simboloBroker`.
2. Si no entendió el activo, el prompt le pide preguntar en vez de dar otro.
3. Spread: cada símbolo trae `spreadPuntos` y `spreadEnPrecio` (ask menos bid),
   y el prompt pide decirlo en puntos.
4 y 5. Toda lectura de precio trae `contexto`: hora y día en Nueva York, si el
   mercado de CFD está abierto (domingo 18 a viernes 17 de NY, corte de 17 a 18;
   cripto siempre) y si la bolsa de NY está abierta (9:30 a 16). El prompt pide
   avisar que está cerrado y no hablar de la apertura sin mirarlo.
6. Frases confusas: línea en el prompt; es del modelo.
7. Si la sala se cierra antes de que entre la persona, el motor anota una línea
   y termina la sesión, sin el RuntimeError ni el "room is not connected".

## Rama `quantumcore/arreglos-prueba-2`, 20/12/2026

Sale de `quantumcore/actualizacion-lan` (c5ac172). Arreglos de lo que encontró
la PC probando `arreglos-generador-ea` (demo de FTMO, sin órdenes):

1. `ticks_reales` llegaba como texto ("false") y Groq rechazaba la llamada: ahora
   el esquema acepta booleano o "si/no/true/false".
2 y 3. La prueba seguía "en curso" unos 40 s después de terminar, porque
   esperaba a reabrir MetaTrader antes de dar el resultado. Ahora el resultado
   sale enseguida y la reapertura sigue aparte; lo próximo que necesita MT5 la
   espera. Probablemente también explica el "ya hay una prueba en curso"; sin la
   charla de ese momento no se puede confirmar.
4. Las carpetas `_MEI*` (42 MB cada una) del puente: antes de lanzarlo, la app
   borra las de más de una hora que no estén en uso.
5. Los rechazos del proveedor (nombre de herramienta inventado, esquema) y los
   errores de la sesión ahora quedan en la charla guardada.
6. El log del proceso principal ahora va a `%LOCALAPPDATA%\QuantumTrader\logs\app.log`
   (antes se perdía en la app instalada; por eso no aparecía "[bots] prueba de…").
7. "Lotti", "spready": son del modelo (Groq `openai/gpt-oss-20b`). El prompt lo
   pide explícito; si sigue, probar otro modelo de Groq con `GROQ_LLM_MODEL`.
8. pytest usa `apps\motor-voz\.pytest-tmp` (en la PC, `Temp\pytest-of-sergio`
   daba PermissionError).

## Rama `quantumcore/actualizacion-lan`, 20/12/2026

Sale de `quantumcore/riesgo-obligatorio` (021f630). Pedido de Sergio: que las
dos PC se instalen y actualicen juntas cuando cambia el código, nunca con
posiciones abiertas.

- Las dos PC siguen el mismo feed (GitHub, `quantum-trader-descargas`) y ahora
  buscan cada 30 minutos (antes cada 4 horas). No hace falta abrir nada en la
  red local: quedan en la misma versión porque leen el mismo release.
- `actualizacion-segura.ts`: con la versión bajada, mira cada minuto; instala y
  reabre solo si MT5 dice 0 posiciones abiertas y no hay una prueba de bot o un
  bot poniéndose en curso. Sin MT5 (no se puede saber) espera.
  `QH_ACTUALIZAR_SOLO=0` deja solo el botón manual.
- **Arreglo importante**: `deploy/publicar-version.ps1` no subía `latest.yml` ni
  el `.blockmap` al release. Sin `latest.yml`, electron-updater no encuentra
  versiones nuevas: la actualización automática no podía andar. Ahora los sube
  y frena si falta.
- Tests: app 393 pasan (falla el de siempre en Linux).

## Rama `quantumcore/riesgo-obligatorio`, 20/12/2026

Sale de `quantumcore/avisos-celular` (18ba927). Pedido de Sergio: bloquear toda
orden sin estrategia activa, y SL y TP siempre puestos en el bróker.

- Sin estrategia activa no sale ninguna orden: ni del asistente, ni del
  replicador, ni bots (`servicio.ts`). `QH_OPERAR_SIN_ESTRATEGIA=1` lo vuelve
  a permitir, para pruebas.
- `trader_preparar_orden` exige stop loss y take profit (o ratio). El puente
  rechaza una orden sin SL o TP, o con alguno del lado equivocado del precio:
  **hay que recompilar el puente** (`apps\mt5-bridge\CONSTRUIR.cmd`).
- El replicador no copia una operación del maestro sin SL y TP.
- Los EAs generados ya mandan SL y TP con la orden. Un EA propio o una mano
  pueden abrir sin ellos: el guardián lo avisa (log y celular) una vez por
  posición y no la cierra. Solo mira cuando la estrategia activa tiene pérdida
  diaria o drawdown.
- Tests: app 389 pasan (falla el de siempre en Linux), puente 23, motor 292.

## Rama `quantumcore/avisos-celular`, 20/12/2026

Sale de `quantumcore/voz-rioplatense` (b063ddd). Sergio eligió "Telegram o
WhatsApp, puede ser WhatsApp": Telegram anda primero y WhatsApp (Twilio) queda
listo para prender.

- `trader/avisos.ts`: manda por los canales completos. Claves en variables de
  entorno o en `%LOCALAPPDATA%\QuantumTrader\avisos.json`, nunca en el chat ni
  en el repo. El mismo aviso no se repite antes de 10 minutos.
- Avisa cuando el guardián frena la cuenta (con las posiciones que no pudo
  cerrar) y cuando el motor no arranca. `QH_AVISOS_PRUEBA=1` manda un aviso de
  prueba al abrir la app.
- WhatsApp: fuera de las 24 h de un mensaje de Sergio, Twilio solo entrega con
  plantilla aprobada (`QH_WHATSAPP_PLANTILLA`).
- Tests: 7 nuevos de la app pasan. Sin mandar mensajes reales.

## Rama `quantumcore/voz-rioplatense`, 20/12/2026

Sale de `quantumcore/arreglos-generador-ea` (988e431). Sergio: la voz sonaba a
"inglés traducido"; pidió voseo escrito y voz argentina.

- Causa probable: `FISH_VOICE_ID` vacío en `.env.example`, así Fish usa su voz
  por defecto, que no es rioplatense. Ahora, vacío = voz "Argentino" de la
  biblioteca de Fish (`86c0c042702843dbad916e916caac9ad`: español, masculino,
  joven; su página dice "Adolecente argentino"). `FISH_VOICE_ID=default`
  vuelve a la de Fish; cualquier otro id la pisa.
- `scripts/voces_fish.py`: lista voces en español de Fish (argentino,
  argentina, rioplatense) y arma muestras mp3 para elegir. Gasta créditos.
- Prompt (`quantum-trader-prompt.md`) con tildes y reglas: voseo siempre, sin
  calcos del inglés, precios redondeados, símbolos por su nombre.
- Red antes del TTS (`voseo.py`): pasa formas de tuteo sin ambigüedad a voseo
  ("tienes" → "tenés", "fíjate" → "fijate") y dice los símbolos como un trader
  ("US30" → "iu es treinta", "XAUUSD" → "oro", "SL/TP" → "stop loss/take
  profit"). `PRONUNCIACION_ARCHIVO` (JSON) agrega o pisa nombres. Solo cambia
  lo que se dice, no el texto que se muestra.
- Tests: motor 292 pasan. Sin escuchar la voz: lo prueba la PC.

## Rama `quantumcore/fabrica-estrategias`, 20/12/2026

Sale de `quantumcore/bloqueantes-ordenes-mt5`. Fábrica de estrategias (IA con
Groq + resúmenes de YouTube) con filtro estadístico, sombra, demo y real solo
con el ok de Sergio. Detalle en `docs/fabrica-estrategias.md`. Aditivo: no
apaga nada de lo anterior.

- Código nuevo: `apps/motor-voz/src/motor_de_voz/fabrica/` y `eas/fabrica/QH_ExportarVelas.mq5`.
- Cambios chicos en bots: horario de apertura (`hora_desde`/`hora_hasta`, hora
  del servidor) en la especificación, las señales y el EA (`InpHoraDesde/Hasta`);
  `mql5.generar(e, solo_demo, cuenta)`; `backtest.simular` devuelve todas las operaciones.
- Herramientas nuevas del agente: `trader_fabrica` y `trader_fabrica_aprobar_real`.
- Tests: 32 nuevos, pasan los 274 del motor. **Sin probar en la PC**: el
  exportador MQL5 sin compilar, el formato de `get_chart_history` del MCP, Groq
  real y los EAs con horario en el probador.
## Rama `quantumcore/arreglos-generador-ea`, 20/12/2026

Sale de `quantumcore/bloqueantes-ordenes-mt5` (4b5ce18). Arreglos de la prueba
de la 0.7.0: Sergio pidió un bot de rebotes en Bollinger y salió un RSI con
nombre "BollingerRebote", con stop de 300 puntos y spread de 260.

- Tipo nuevo `bollinger_rebote` (señales, backtest y EA con `iBands`): la vela
  pincha la banda con la mecha y cierra adentro.
- `trader_generar_ea` exige `regla_pedida`, `stop_puntos` y `tp_puntos` (sin
  valores por defecto). Si lo pedido o el nombre hablan de otra regla
  (Bollinger con tipo rsi) o de algo que no sabe (MACD, estocástico, VWAP…),
  devuelve `NO_SE_GENERAR` y no genera nada. La respuesta trae `regla_del_ea`.
- Stop contra spread, dos trabas: `bots-mt5.ts` rechaza al instalar un stop
  menor a 3 veces el spread actual, y el EA no arranca (tampoco en el probador)
  si `InpStopPuntos < InpMinStopSpreads × spread`.
- Charla completa a un archivo local para auditar (`motor_de_voz/auditoria.py`):
  con `QH_GUARDAR_CHARLA=1` en el `.env`, cada mensaje y cada herramienta (con
  argumentos y respuesta) va a `%LOCALAPPDATA%\QuantumTrader\charlas\*.jsonl`.
- La prueba del probador mide cuánto tarda cerrar MetaTrader y cuánto el
  probador (`tiempos` en el resultado y en el log de la app), para encontrar la
  demora de 5 minutos de la segunda prueba.
- Ojo: al poner un bot en una cuenta real, `enganchar` pone `InpSoloDemo=false`
  (pedido del 19/12). Esa traba ya no frena real: lo frenan el cartel REAL, la
  estrategia activa y el guardián.
- Probado en la PC por la sesión local (20/12, 06:03 a 06:27 UTC, demo de FTMO
  porque el MT5 de Exness de esa PC solo tiene la cuenta real): motor 275 y app
  378 pasan; Bollinger con `iBands`, estocástico rechazado sin archivo y stop
  corto rechazado, bien. La "demora" del probador era el cartel esperando el
  clic: aceptado, cerrar MT5 tardó 4,3 s y la prueba 15,9 s. Faltó la segunda
  prueba seguida y revisar el archivo de la charla (la PC dejó de responder).
- Por eso el cartel ahora se nota (`trader/cartel.ts`): sale atado a una
  ventana de la app traída al frente y encima de todo, la ventana titila y sale
  un aviso de Windows. Si a los 20 s sigue sin respuesta, el asistente lo dice
  una vez por voz. La confirmación se queda.

## Rama `quantumcore/bloqueantes-ordenes-mt5`, 19/12/2026

Pedido de Sergio: que opere solo, en demo y en real, sin filtro entre las dos,
y que los límites salgan de la estrategia de cada trader, no del código.

- `trader_mt5` (lectura) ya no abre órdenes: se sacaron `trade_send_*` de la lista.
- El cartel y la vista previa dicen DEMO o REAL según la cuenta abierta en MT5.
- `trader_cerrar_posicion` y `trader_modificar_posicion`, por el puente, sin cartel.
- Límites por estrategia (`trader/limites-estrategia.ts`): se guardan en
  `trader_guardar_estrategia` (`limites`, `limitesPorActivo`) y se activan con
  `trader_activar_estrategia`. Preparar y confirmar miden la orden contra la
  cuenta con la ruta nueva `/riesgo` del puente. Sin datos de MT5, un límite
  puesto frena la orden.
- **Probada en la PC de Sergio el 20/12/2026** (sesión local, instalador 0.7.0).
  El puente quedó recompilado. Arreglado ahí:
  - Toda orden válida reventaba después de prepararse (`recibida.ok` no existe,
    es `aceptada`). Lo cubre `tests/test_recorrido_orden.py`.
  - El guardián contaba como cerrada una posición que el bróker rechazó cerrar.
  - Groq rechazaba la llamada y el asistente seguía como si nada:
    `llamada_rechazada.py` reintenta una vez y, si no, dice que no se hizo.
  - `argumentos_orden.py` acepta "market", "" y números entre comillas.
  - Con el comité en pausa (hasta producción) el asistente no lo conoce; se
    prende solo con las dos claves y `COMITE_OPENAI_MODELO`.
- En la app se vio: activar una estrategia, frenar una compra de 5 lotes sin stop
  y preparar una válida. **Sin probar con órdenes reales ni demo**: abrir, mover
  SL/TP, cerrar y el guardián cerrando. Eso lo hace Sergio, con el mercado abierto.
- Ojo: sin estrategia activa no hay límite ninguno, y el modelo puede activar una
  guardada sin límites o volver a guardar la activa con límites más flojos.
- Sin cartel al abrir. Guardián de cuenta (`trader/guardian-cuenta.ts`), bots en
  demo y real con límites, replicador con límites, magic por bot.
- Libro de señales y modo sombra enchufados (`bots/libro_ordenes.py`).
- Perfil por trader (`trader/perfil-trader.ts`): un solo nombre para memoria,
  estrategias, límites, bitácora y la memoria del agente. Se cambia en el
  Centro de control y se aplica al reiniciar. Al arrancar copia lo guardado con
  el nombre anterior. La sesión de nube que lo empezó no dejó nada en GitHub.
- Comité de dos cerebros (`motor_de_voz/comite.py`, `trader_comite`): Anthropic y
  OpenAI por separado; `COMITE_OBLIGATORIO=1` exige consenso para confirmar.
  Falta elegir `COMITE_OPENAI_MODELO`. `LLM_PROVEEDOR=openai` para el agente.
  No se sumó el plugin de Anthropic de livekit: bajaba livekit-agents a 1.8.1.
- MCP de MT5: `trader_mt5` lee también símbolos, calendario, diarios y EAs.
- Deriv (sintéticos): el MT5 de Deriv funciona como cualquier otro. Se arregló
  que los símbolos con espacios y minúsculas ("Volatility 75 Index") se
  rechazaban, y el puente prueba FOK o IOC si el bróker no acepta RETURN.
  Con varios MT5, el que está abierto manda; `QH_TERMINAL_MT5` fija uno. El MCP
  usa el puerto 22346: con dos terminales abiertos, sólo uno lo tiene.

## Bots, 19/12/2026

Probado en la PC por el chat de la app, con MetaTrader de verdad:

- Crear, compilar y probar un bot en el probador de MT5, con aviso al terminar.
  Los números coinciden con el reporte de MT5.
- Cartel de poner a operar: muestra cuenta, demo, símbolo, lote y último
  resultado. Cancelado, no toca nada.
- Poner el bot en el gráfico, leer su estado y sacarlo: con el circuito real,
  pero con compras y ventas prohibidas y Algo Trading apagado.

**Sin probar:** un bot abriendo operaciones, y que MT5 prenda Algo Trading al
arrancar con `Enabled=1`. Las cuentas de esta PC son una demo de FTMO y una real.

**Cargar un EA propio** (`trader_cargar_ea` o el panel) y la pestaña **Trading
algorítmico** (por cuenta: estado, resultado real, última prueba) andan en la app.
El resultado en vivo tiene tests, pero ningún bot operó todavía. Falta: varios bots
a la vez en un mismo MetaTrader; `[StartUp]` abre uno solo.

### EAs intradía de la nube, un año (18/12/2025 a 18/12/2026)

FTMO, depósito 10.000 USD, velas de 1 minuto, sin comisión. Los cuatro compilan.

| EA | US30 | US100 |
|---|---|---|
| `QH_Bollinger_Apertura` (M1) | +502, FB 1,48, caída 3,4%, 40 op. | -82, FB 0,92, 34 op. |
| `QH_FadeGap` (M1) | +657, FB 1,24, caída 4,5%, 138 op. | -201, FB 0,92, 100 op. |
| `QH_MomentoIntradia_Ruido` (M30) | +270, FB 1,12, caída 6,5%, 225 op. | +871, FB 1,26, caída 5,3%, 225 op. |
| `QH_UltimaMediaHora` (M1) | -81, FB 0,93, 249 op. | -35, FB 0,98, 249 op. |

`trader_evaluar_backtest` sobre los informes reales: la chance de que el azar dé
algo así es 12% en FadeGap US30, 13% en Momento US100 y en Bollinger US30, y 30%
en Momento US30. **Ninguno demuestra ventaja todavía.** Bollinger US30 de junio
de 2025 a junio de 2026: +340, FB 1,21, 58 op.

Sin confirmar con ticks reales: no hay disco. Ninguno llega a varias operaciones por día.

Los bots `PruebaClaude*` de `MQL5/Experts/QuantumTrader` son de estas pruebas.
`PruebaClaudeRSI` quedó trabado a propósito: no abre operaciones.

## Inventario de funciones, 18/12/2026

Pedido de Sergio: todo probado antes de que lo pruebe él. "PC" es la app
empaquetada, hablándole por su ventana. El detalle de código está en
`REVISION_NUBE.md`, en la rama `quantumcore/revision-nube`.

| Función | Estado | Qué se probó |
|---|---|---|
| Memoria vectorial | Anda (PC) | Guardó un hábito y lo usó en otra sesión, con otras palabras |
| Botón Aprender | A medias (PC) | Apagado: no guardó nada y dijo que no ve la pantalla. Prendido, sin probar: comparte la pantalla de Sergio |
| Conectar MT5 y leer la cuenta | Anda (PC) | El saldo coincide con MT5 directo |
| Visión con Qwen | **Falla con los números** (PC) | Acertó símbolo y temporalidad, pero dio precios que no están en las últimas 200 velas H1 del símbolo, y llamó TradingView a MT5 |
| Bitácora, leer cierres | Anda (PC) | Misma cantidad de operaciones que MT5 y el mismo total neto |
| Bitácora, aviso al cerrar | Sin probar en vivo | Hace falta cerrar una operación |
| Bitácora, al abrir | Falta | Sólo registra las que abre el asistente |
| TradingView: conectar, analizar y dibujar | Anda (PC), con un error | Precio e indicadores coinciden con un cálculo aparte; dibujó y borró una línea. Llamó "mínimo del día" a uno de tres días antes. Los otros dibujos, sin probar en vivo |
| MT5: abrir orden | Sin probar en vivo | La prueba la hace Sergio: la cuenta es de FTMO |
| MT5: cerrar, mover SL/TP | Falta la herramienta | El puente ya tiene `/close` y `/modify` |
| MT5: crear EAs y backtesting | Anda (PC) | Ver "Bots" |
| MT5: bot operando | Sin probar en vivo | Ver "Bots" |
| Psicotrading | Unido, sin probar en PC | Sólo los tests |

**TradingView 3.5.1** abortaba al arrancar por los permisos de la carpeta copiada.
Sergio aprobó dar lectura a las apps aisladas sobre esa copia y la app ya lo hace
sola (trampa 2 de `CLAUDE.md`).

**RAM:** con la app y TradingView abiertos la PC bajó a 275 MB libres y la ventana
tardó más de un minuto en responder. Después se recuperó sola.

## Ramas

| Rama | Estado |
|---|---|
| `quantumcore/ajustes-mt5-orbe-voz` | La de trabajo. Incluye la rama de la nube y la memoria nueva. |
| `feat/vision-qwen-mt5-sobre-ajustes` | La de la nube, en origin (`f2bd9a0`). Ya está entera en la de trabajo. El bundle no hace falta. |
| `main` | `1134ea8`, sin tocar. Entra por fast-forward. |

Hay un worktree más, `contexto-trader`, en la rama `quantumcore/contexto-federado-ceos`.

### Mejora de memoria, commiteada

40 recuerdos fijos en el prompt y búsqueda mixta (vector más palabras). Toca
`agente.py`, `recuerdos.py` y `tests/test_recuerdos.py` (en `apps/motor-voz`);
la explicación está en `CLAUDE.md`. Pasan los 117 tests del motor.

### Sin commit en la carpeta de trabajo

- `graphify-out/GRAPH_REPORT.md` y `graph.json`: los regenera el hook.
- Sin versionar: `PREPARAR-OTRA-PC.cmd` y tres carpetas con fecha en
  `graphify-out/`. No borrarlas sin orden de Sergio.

## Prueba de memoria contra Neon

Hecha por la vía real (filtro de Groq, fastembed, tabla `recuerdos`), con el
usuario `prueba-claude`:

- **Guardar:** bien. Fila nueva con vector de 384 dimensiones.
- **Buscar con otra frase:** "paseo a mi mascota para calmarme" lo encontró
  (0,553). "Qué hago para despejarme después de una mala racha" no (0,226; el
  mínimo es 0,45).
- **Vencer:** bien. Al cambiar el hábito, el código reemplazó el recuerdo 7 por
  el 8. El 8 se venció a mano con la misma marca, porque el código sólo vence
  al reemplazar.
- No se borró nada y los otros 6 recuerdos quedaron iguales. No borrar el
  usuario `prueba-claude`.

De ahí salió la mejora: 40 recuerdos fijos en el prompt (eran 15) y
búsqueda por vector más palabras en común. Con 26 preguntas y 40 recuerdos
inventados, el modelo usó el correcto en 20 con los 40 fijos, en 17 con la
búsqueda nueva, en 13 a 16 con la vieja y en 6 a 7 sin memoria. Lo juzgó otro
modelo, así que es aproximado. Se probó hablándole al agente real por LiveKit,
**no desde la ventana de la app**.

## El repo de memoria vectorial que recuerda Sergio

No se encontró ninguno instalado en el Trader. `recuerdos.py` es código propio;
de afuera usa sólo fastembed y pgvector. No se pudo confirmar a cuál se refiere:

- **Hindsight** (`hindsightai/hindsight`), el más probable. Se le recomendó el
  16/12, pero sólo se leyó su README. Se descartó porque pide 1,5 a 2 GB de RAM.
  Tiene de más: búsqueda por fechas y relaciones, reordenado de resultados y
  conclusiones a partir de varios recuerdos.
- **claude-mem** (`thedotmack/claude-mem`): bajado en
  `~/.claude/plugins/marketplaces/thedotmack`. Es un plugin de Claude Code, no
  del Trader, y está deshabilitado. Tiene de más: línea de tiempo y resumen de
  cada sesión.
- **Memanto**: el servicio de memoria del QuantumCore viejo. En el copiloto
  anterior quedó como alternativa, no como memoria principal.

## Fallas abiertas

1. Arreglado el 19/12: se perdía el primer mensaje. La app espera a que el agente
   esté listo (`lk.agent.state`) antes de mandarlo.
2. **Se contradice con MT5:** dice que "no está conectado" mientras lee la cuenta
   por MCP (puente del panel desconectado, MCP conectado). En esa prueba además
   contestó dos veces.
3. **Poca RAM:** 60 `MemoryError` el 18/12 a las 11:51 UTC, con 1,3 GB libres de
   7,9. Más tarde, con la app cerrada, seguía en 1,2 GB libres.

4. **Dice que guarda un recuerdo "sólo si lo confirmás"** cuando el filtro ya lo
   guardó solo.

Se vieron y no se arreglaron. El saludo tardó 14,4, 7,3 y 8,0 s.

Ojo al leer logs: los `rpc fallo ... Method not supported at destination` de las
salas de `prueba-claude` son de la sonda, que no registra las herramientas del
escritorio. No son una falla de la app.

## Filtración en QUANTUM-CORE-420

Ese repo es público. Un commit del 18/12 en `codex/fase-4-coordinacion-git`
arrastró, por el gancho de graphify, datos de un documento local sin versionar.
No se encontraron contraseñas ni claves. Ya no están en la punta de la rama,
pero **siguen en el historial**.

**Falta que Sergio decida** si se reescribe ese historial con force-push o se
deja. Había pedido no forzar, así que no hacerlo sin su sí explícito. Aun
reescrito, GitHub puede conservar el commit viejo un tiempo. El detalle está en
`CONTEXTO-FEDERADO.md`, en la raíz de la federación (sólo en la PC).

Para no repetirlo: en `quantumcore-limpio`, commits y checkouts con
`GRAPHIFY_OMITIR_GANCHO=1`, y revisar `git show --stat` antes de subir.

## Pendiente para llevar el Trader a main

1. OK de Sergio, y fast-forward de `main`. Sin force-push.
2. Actualizar los worktrees de la federación. Los que tienen conflictos o cambios
   sin commit no se tocan; la tabla está en `CONTEXTO-FEDERADO.md`.

Los instaladores llevan claves reales: no se publican.

## Prueba de sobreajuste en la fábrica (rama `quantumcore/prueba-sobreajuste`)

`apps/motor-voz/src/motor_de_voz/fabrica/sobreajuste.py`. Corre sola cuando una
estrategia pasa el backtest (`circuito.probar` y `probar_propia`) y guarda el
veredicto en `referencia["sobreajuste"]`:

- **Sensibilidad**: cada parámetro del tipo de regla se mueve ±10 % y ±20 %
  (`CriteriosSobreajuste.rango` y `pasos`) y se corre el backtest con costos.
  Meseta (los vecinos ganan) o pico aislado (todas las variantes de un parámetro
  pierden → sobreajustada).
- **Walk-forward anclado** (4 bloques): elige la mejor entre la regla y sus
  vecinos con lo anterior y la mide en el bloque siguiente. Eficiencia ≤ 0 o
  menos de la mitad de los bloques ganando → sobreajustada.
- Veredicto `pasa` / `dudosa` / `sobreajustada` (el peor de los dos).
- `confirmar_mt5` no pasa a sombra una sobreajustada ni una sin veredicto: queda
  en `aprobada_backtest`. Solo con `forzar_sobreajuste=True` (pedido explícito de
  la persona), y queda anotado como FORZADA en el historial. `dudosa` pasa con aviso.
  `Reglas(exigir_sobreajuste=False)` lo apaga.
- Herramienta: `trader_fabrica` acción `probar_sobreajuste` (para aprobadas de
  antes) y parámetro `forzar_sobreajuste`. `trader_evaluar_backtest` suma
  `estabilidad` (ganancia por tramos del informe de MT5) y, con `estrategia`, el
  veredicto guardado por la fábrica.
- Límites: varía de a un parámetro (no ve picos en diagonal) y es sobre velas.
  Ojo con las velas sintéticas de los tests: con mechas de ruido independiente,
  TP > stop "gana" en una caminata al azar; es un artefacto de esas velas.

## Visión real y lectura del gráfico con datos (rama `quantumcore/vision-criterio-trader`, 21/12/2026)

Sobre `quantumcore/arreglos-072` (que ya trae la integración 0.7.2). Sin probar en la PC.

Qué estaba mal (prueba de la 0.7.2): con Aprender prendido la captura se le pegaba
al modelo de **texto** (gpt-oss-20b / qwen3.6-27b), que no ve imágenes en Groq;
el modelo recibía "te llegó la pantalla" y describía igual. Además el último cuadro
quedaba guardado al dejar de compartir, y `trader_dibujar_fibonacci` sólo tiraba
entre el máximo y el mínimo de las últimas 30 velas (de ahí el 50 % mal puesto).

Qué cambió:
- `vision.py`: lista de modelos con imágenes (Groq: `qwen/qwen3.8-27b`,
  `meta-models/muse-spark-open`). Sin `VISION_LLM_MODEL` y con texto ciego, Aprender
  usa `qwen/qwen3.8-27b`. Un modelo ciego nunca recibe captura y la nota se lo dice.
  Captura más vieja que `AGENTE_CUADRO_MAX_S` (120 s) no se manda; al dejar de
  compartir se borra.
- `analisis_tecnico/estructura.py` + `vista_grafico.py`: herramientas
  `trader_estructura_precio` (fractales Bill Williams/MT5, swings, tendencia,
  Fibonacci del último tramo; TradingView abierto o MT5 con símbolo+temporalidad),
  `trader_leer_dibujos` (dibujos de TradingView con precio y hora; un Fibonacci trae
  niveles y 50 %) y `trader_fibonacci`.
- Mientras se comparte pantalla o está Aprender, cada turno lee los dibujos y la nota
  dice "la persona dibujó..." (de ahí el "vi que dibujaste").
- `afirmaciones.py`: si dice que ve algo sin captura fresca, sin nota de dibujos y sin
  una herramienta que lea el gráfico, se corrige en el acto.
- `trader_dibujar_fibonacci` acepta `desde_precio`/`hasta_precio` exactos.
- App: `trader_leer_dibujos` y `dibujarFibonacciPorPrecios` en `capacidades/dibujos.ts`.

No se puede: leer dibujos de **MT5** (el paquete MetaTrader5 de Python no tiene
objetos; haría falta un indicador MQL5). Tests: motor 419 pasan; escritorio 4 nuevos
pasan; `buscar-terminales-mt5` y el typecheck de `SUPERVISOR_TOPE` ya fallaban en la base.

### Un solo botón "Ver y aprender" y voz que se trababa (misma rama, 21/12/2026)

- Decisión de Sergio: un solo botón **Ver y aprender**. Prendido comparte la pantalla
  entera, prende el modo enseñanza y el asistente la ve en cada mensaje; apagado no se
  manda pantalla y la charla común no gasta tokens de imagen. Reemplaza los botones
  "Compartir pantalla" y "Modo Aprendizaje" (`src/orbe/ver-y-aprender.ts`, probado en
  `test/ver-y-aprender.test.ts`). La memoria sigue guardando solo con ese botón.
- Voz que se traba o corta la frase (sin medir en la PC):
  - livekit-agents 1.8 pausaba la voz con cualquier ruido que el detector tomaba como
    habla y la retomaba a los 2 s ("falsa interrupción"); esa pausa no mira
    `min_words`. Ahora apagada: `AGENTE_REANUDAR_FALSA_INTERRUPCION=0`.
  - Eco: si la voz sale por parlantes y entra al micrófono, Whisper la transcribe y
    corta la frase. `eco.py`: si lo "oído" son casi las mismas palabras que el
    asistente dijo en los últimos 8 s, no se contesta y queda `eco:` en el log.
    Cancelación de eco del micrófono explícita en `sesion-remota.ts`.
  - Para medir en la PC: en el log del motor contar `voz cortada`, `falsa interrupcion`
    y `eco:`. Si sigue con auriculares y sin esas líneas, probar
    `FISH_LATENCY_MODE=balanced` (hoy `low`).
