# Modo Aprendizaje — diseño

> Fecha: 2026-08-27 · Estado: aprobado por Sergio, listo para implementar.
>
> **Para el agente que implemente esto:** todo lo que dice este documento sobre
> el código actual está verificado contra el repo el 2026-08-27. No lo
> re-deduzcas ni lo asumas distinto. Si algo no coincide con lo que ves, parate
> y preguntá: significa que el repo cambió después de escribirse el spec.

## 1. Qué es

**Dos botones, dos funciones distintas.**

| Botón | Qué hace |
| --- | --- |
| **Compartir pantalla** (ya existe) | El agente ve el gráfico en cada mensaje y puede guardar memoria suelta (lecciones, reglas, observaciones) con `trader_recordar`. Es el comportamiento de hoy y **no cambia**. |
| **Modo Aprendizaje** (nuevo) | Todo lo anterior **más**: el agente entiende que le están enseñando una estrategia, la acumula mientras el trader explica, y al final la **estructura y la guarda** como estrategia con nombre. |

Modo Aprendizaje es un superconjunto: necesita ver, así que enciende la pantalla
compartida si estaba apagada. Lo que agrega es la intención de capturar **una
estrategia estructurada**, no anotaciones sueltas.

Caso de uso real que hay que soportar (palabras de Sergio):

> configuro bandas de bollinger en período 30 desviación 3.0, le muestro el
> patrón visual que quiero que aprenda — vela de 15 min con rechazo cuando se
> viene moviendo así y las bandas están en dirección empinada, filtro de no
> entrar si las bandas están laterales — entrar cada vez que pase.

Al final de esa explicación el agente debe poder decir: *"Entendí: Bollinger
30/3.0 en 15m, entrada por rechazo de vela con bandas empinadas, filtro: no
operar con bandas laterales. ¿La guardo? ¿Cómo la llamamos?"* — y recién con el
sí, guardarla.

## 2. Fuera de alcance (fases futuras, NO implementar acá)

Estas cosas se conversaron y quedan explícitamente para después. Si el plan de
implementación las incluye, está mal:

- **Backtest** de la estrategia aprendida, prueba en otros activos/horarios,
  medición de tasa de aciertos.
- **Optimización automática** de la estrategia (agregar filtros, ajustar
  parámetros por resultados).
- **Bots automáticos** en MT5 o TradingView que ejecuten la estrategia.
- **Modo grabar sesión** (grabar sesiones del trader o de operaciones
  automatizadas).
- **Editar o versionar** una estrategia ya guardada.

Esta fase sólo produce **la estrategia capturada y guardada en un formato que
las fases siguientes puedan leer**. Ese es el único requisito de cara al futuro:
el formato de guardado (sección 6) es contrato.

## 3. Estado verificado del código (no re-investigar)

| Hecho | Dónde | Por qué importa |
| --- | --- | --- |
| Mientras hay pantalla compartida, **cada** mensaje del usuario ya lleva una foto adjunta. No hay heurística de palabras clave. | `agente.py` → `mirar_si_lo_piden()` | La visión "mientras hablo" **ya existe**. No hay que construirla, ni para un botón ni para el otro. |
| La foto se borra del historial al terminar la respuesta. Sobrevive sólo el texto que el modelo escribió. | `imagen.py` → `FotoDelTurno.olvidar()`, enganchado en `speech_created` | Lo que el modelo no deje escrito, se pierde. La habilidad tiene que exigirle que escriba lo que ve. Ver 5.3. |
| El renderer ya registra un método RPC que el agente Python llama: `sala.registerRpcMethod('quantum.desktop.tool', ...)`. Sus **respuestas viajan renderer → agente** y funcionan hoy. | `src/orbe/sesion-remota.ts` ~línea 63 | Prueba de que el token actual permite publicar datos desde el renderer. Por eso la señal de modo puede ir por RPC **sin tocar el servidor**. Ver 5.1. |
| El token de LiveKit **no** concede `can_update_own_metadata`. | `api.py` → `api.VideoGrants(room_join=True, room=sala, can_publish=True, can_subscribe=True)` | **No uses `localParticipant.setAttributes()`**: falla en silencio y obliga a redeployar el servidor de tokens. |
| `MemoriaTrader.guardar()` acepta un 4º parámetro `datos?: Record<string, unknown>` para datos estructurados. | `electron/main/trader/memoria.ts` | Es el lugar donde va la estrategia estructurada. Ya existe, hoy no lo usa ninguna herramienta. |
| `ServicioTrader.recordar()` **no** pasa `datos`: sólo categoría, contenido y etiquetas. | `electron/main/trader/servicio.ts` → `recordar()` | Por eso `trader_recordar` no alcanza para una estrategia y hace falta una herramienta nueva. Ver sección 6. |
| La memoria vive en `app.getPath('userData')/memoria-trader/<usuario>.json`, en la máquina del usuario. | `electron/main/index.ts` ~línea 551 | La estrategia aprendida es local. El agente corre en una VM y no puede escribir ahí salvo por herramienta. |
| `estrategias/` sólo tiene `__init__.py`: **no hay ningún `.json`**. `trader_cargar_estrategia` hoy siempre devuelve "Estrategia 'ejemplo' no encontrada. Disponibles: ". | `motor_de_voz/estrategias/`, `conocimiento/gestor.py` → `cargar_estrategia()` | Bug preexistente. **No lo arregles en esta fase** — pero no construyas encima asumiendo que funciona. Las estrategias del usuario van a memoria local, no a ese directorio (que es código empaquetado del servidor y se pisa en cada deploy). |
| Las habilidades se descubren solas: `_DIR_HABILIDADES.glob("*.md")`. | `conocimiento/gestor.py` → `listar_habilidades()` | Un `.md` nuevo en `habilidades/` queda disponible sin registrarlo en ningún índice. Pero **sí** hay que nombrarlo en la descripción de `trader_consultar_habilidad`, que lista las habilidades a mano. |
| `estado.observando` es la bandera de pantalla compartida y la maneja el proceso principal. `EstadoOrbe` vive duplicado en `electron/canales.ts` y en `src/orbe/Orbe.tsx` (comentado como "espejo"). | `electron/canales.ts`, `src/orbe/Orbe.tsx` ~línea 29 | Si agregás un campo al estado, va en **los dos** archivos o el espejo queda desincronizado. |

## 4. Decisiones de diseño ya tomadas

Estas se discutieron y se cerraron. No las reabras.

1. **Se llama "Modo Aprendizaje"**, no "Modo Profesor". El que enseña es el
   trader; el que aprende es el agente. Los documentos de negocio dicen "Modo
   Profesor" y hay que alinearlos (fase 5).
2. **Son dos botones distintos**, no uno. Compartir pantalla sigue existiendo tal
   cual para ver y anotar memoria suelta. Modo Aprendizaje es el que estructura
   una estrategia.
3. **Modo Aprendizaje exige ver.** Si se activa con la pantalla apagada, la
   enciende. Si se apaga la pantalla mientras está activo, Modo Aprendizaje se
   apaga también: no se puede aprender un patrón visual a ciegas.
4. **Propone al final, no pieza por pieza.** El agente no interrumpe en cada
   vela que se señala. Acumula mientras el trader explica y propone la
   estrategia completa cuando reconoce que está cerrada.
5. **Nunca guarda solo.** La estrategia se guarda únicamente con confirmación
   explícita del trader, igual que las órdenes. Coherente con la regla que ya
   está en `INSTRUCCIONES_TRADER` ("la memoria se escribe únicamente cuando la
   persona pide recordar algo o confirma expresamente").

## 5. Arquitectura

### 5.1 La señal: RPC del renderer al agente

Como son dos botones, "hay pantalla compartida" ya **no** implica modo
aprendizaje. El agente necesita que se lo digan.

**Mecanismo: RPC renderer → agente**, simétrico al RPC agente → renderer que ya
existe para las herramientas.

Por qué esta vía y no otra:

- **No toca el servidor de tokens.** Ya está probado que el renderer puede
  publicar datos hacia el agente: las respuestas del RPC de herramientas viajan
  en esa dirección hoy y funcionan.
- **No usa atributos de participante.** `setAttributes()` exigiría
  `can_update_own_metadata` en el token, que no está concedido — fallaría en
  silencio.
- **No usa el canal de texto.** Mandar un mensaje marcador por `lk.chat`
  ensuciaría el historial de conversación y podría aparecer en la transcripción
  visible del orbe.

Del lado Python, `local_participant.register_rpc_method()` es la API para que un
agente reciba llamadas del cliente. Del lado renderer,
`localParticipant.performRpc({ destinationIdentity, method, payload })`.

**Detalles que hay que resolver bien, porque son donde esto se rompe:**

- **Identidad del destino.** El renderer necesita la identity del agente. Hay un
  solo participante remoto: sacarla de `sala.remoteParticipants`. El repo ya
  asume un único participante remoto en los handlers de transcripción y de
  `ActiveSpeakersChanged`.
- **El agente puede no haber entrado todavía** cuando se aprieta el botón.
  Manejalo: si no hay participante remoto, esperar `RoomEvent.ParticipantConnected`
  antes de mandar, o reintentar.
- **Reconexión.** Si la sala se cae y se reconecta, la sesión del agente es
  nueva y no sabe nada del modo. El renderer tiene que **volver a mandar** el
  estado cuando la sesión vuelve a `lista`, si Modo Aprendizaje sigue encendido.
- **Errores.** Si el RPC falla, el botón **no** debe quedar encendido en la UI
  mintiendo. Mostrar el aviso con `setAviso()` y volver el estado atrás, igual
  que hace `alternarVision()` hoy con `qh.vision(false)` en el catch.

Nombre del método RPC: `quantum.agente.modo` con payload
`{"modo_aprendizaje": true}` / `false`.

### 5.2 Qué hace el agente con la señal

Guarda el estado en la sesión y lo usa para decidir el comportamiento del turno.
Igual que `modalidad.py`, **el módulo nuevo no debe importar livekit**, así el
test lo ejercita con objetos falsos.

Sugerencia de ubicación: `apps/motor-voz/src/motor_de_voz/aprendizaje.py`, con
una clase chica que guarde el flag y arme el texto que se le inyecta al modelo.

### 5.3 Cómo acumula

El modelo no tiene memoria entre turnos más allá del historial de conversación,
y las imágenes se borran de ese historial (ver `imagen.py`).

**La acumulación ocurre en el texto que el modelo escribe.** La habilidad le
exige dejar registrado, en su propia respuesta, cada pieza que va viendo
(indicador y parámetros, condición de entrada, filtro, ejemplo marcado). Ese
texto sobrevive; la foto no.

Esto no es una limitación a esquivar: es la misma doctrina que ya está
documentada en `imagen.py` y en `INSTRUCCIONES_TRADER`. **No inventes un almacén
paralelo de estado en Python para "recordar" lo que se vio en las fotos.**

### 5.4 Cómo propone y guarda

1. El modelo reconoce que la explicación está cerrada (tiene al menos:
   indicador con parámetros, condición de entrada, y temporalidad).
2. Resume la estrategia hablada y pregunta si la guarda y cómo se llama.
3. Con el sí explícito, llama a **`trader_guardar_estrategia`** (sección 6).
4. Sin el sí, no llama nada.

## 6. La herramienta nueva: `trader_guardar_estrategia`

`trader_recordar` no alcanza porque guarda texto libre, y una estrategia en
prosa no se puede backtestear en la fase siguiente. La herramienta nueva usa el
parámetro `datos` que `MemoriaTrader.guardar()` ya soporta.

`trader_recordar` **no se toca**: sigue siendo lo que usa el botón de Compartir
pantalla para anotar lecciones y reglas sueltas.

### 6.1 Contrato de datos

Este JSON es **contrato con las fases futuras**. Los nombres de campo no se
cambian por gusto.

```json
{
  "nombre": "rebote-bollinger-15m",
  "activos": ["NAS100"],
  "temporalidad": "15m",
  "indicadores": [
    {
      "nombre": "Bollinger Bands",
      "parametros": { "periodo": 30, "desviacion": 3.0 }
    }
  ],
  "entrada": {
    "descripcion": "rechazo de vela contra la banda",
    "condiciones": [
      "vela de 15m con rechazo sobre la banda",
      "bandas en dirección empinada"
    ]
  },
  "filtros": ["no entrar si las bandas están laterales"],
  "salida": { "stop": null, "objetivo": null },
  "ejemplos": [
    { "cuando": "2026-08-27 14:30 NAS100", "que_paso": "rechazo y rebote", "valida": true }
  ],
  "notas": ""
}
```

Reglas del contrato:

- **Campos desconocidos van vacíos o `null`, nunca inventados.** Si el trader no
  dijo dónde pone el stop, `salida.stop` es `null`. Esto va explícito en la
  habilidad **y** en la descripción de la herramienta.
- `nombre` es obligatorio y lo elige el trader, no el modelo.
- `indicadores[].parametros` es libre: las claves son las que use el indicador.

### 6.2 Los TRES lugares donde hay que declararla

Ver trampa #6 de `CLAUDE.md`. Una herramienta vive en tres archivos y el chequeo
automático **sólo cubre dos**:

| Archivo | Qué se agrega | ¿Lo verifica el script? |
| --- | --- | --- |
| `apps/motor-voz/src/motor_de_voz/herramientas_escritorio.py` | `@llm.function_tool` + `async def trader_guardar_estrategia(...)` + alta en la lista `tools` del bloque `if trader:` | **Sí** |
| `apps/desktop/electron/main/herramientas.ts` | `case 'trader_guardar_estrategia':` en el switch | **Sí** |
| `apps/desktop/electron/main/herramientas-definicion.ts` | entrada en `HERRAMIENTAS_LIVE` (camino directo de Gemini) | **NO — a mano** |

`apps/desktop/scripts/verificar-herramientas-motor-voz.mjs` corre al inicio de
cada build y falla nombrando la herramienta que falte de los dos primeros. El
tercero no lo mira nadie: si te lo olvidás, la herramienta no existe para el
camino Gemini y nadie avisa.

También hay que implementar `ServicioTrader.guardarEstrategia()` en
`apps/desktop/electron/main/trader/servicio.ts`, que valide y llame a
`this.memoria.guardar('estrategia', resumen, etiquetas, datos)`.

**Validación**: seguir el patrón de `recordar()` — tirar `ErrorValidacion` (está
en `apps/desktop/electron/main/errores-rpc.ts:25`, y `errores-rpc.ts` ya la mapea
a `VALIDATION_ERROR`) si falta `nombre` o si `indicadores` no es un array. No
dejes que un JSON malformado llegue a la memoria: la fase de backtest lo va a
leer creyendo que está bien.

## 7. Archivos a tocar, por fase

### Fase 1 — La herramienta y el guardado

Se puede probar sin tocar la UI ni el prompt. Empezar acá.

1. `apps/desktop/electron/main/trader/servicio.ts` → método `guardarEstrategia()`.
2. `apps/desktop/electron/main/herramientas.ts` → `case 'trader_guardar_estrategia'`.
3. `apps/desktop/electron/main/herramientas-definicion.ts` → entrada en `HERRAMIENTAS_LIVE`.
4. `apps/motor-voz/src/motor_de_voz/herramientas_escritorio.py` → declaración
   `@llm.function_tool` y alta en la lista `tools`.
5. **Tests** en `apps/desktop/test/servicio-trader.test.ts`: que guarde con
   `datos` estructurados, y que rechace un payload sin `nombre`. Seguir el
   patrón de los tests que ya están ahí.

### Fase 2 — La señal de modo

6. `apps/motor-voz/src/motor_de_voz/aprendizaje.py` — **nuevo**. El flag y el
   texto que se le inyecta al modelo. **Sin importar livekit** (mismo criterio
   que `modalidad.py`), para que sea testeable con objetos falsos.
7. `apps/motor-voz/src/motor_de_voz/agente.py` → registrar el método RPC
   `quantum.agente.modo` con `ctx.room.local_participant.register_rpc_method()`.
8. `apps/desktop/src/orbe/sesion-remota.ts` → método para mandar el modo por
   `performRpc`, resolviendo la identity del agente, esperando a que entre si
   hace falta, y re-enviando en reconexión. Ver los detalles en 5.1.
9. **Tests**: uno de Python en `apps/motor-voz/tests/test_aprendizaje.py`,
   copiando el patrón de sesión falsa de `apps/motor-voz/tests/test_modalidad.py`.
   Del lado TS, test del reenvío en reconexión con dependencias inyectadas —
   **no** dispares una sala real.

### Fase 3 — La habilidad

10. `apps/motor-voz/src/motor_de_voz/habilidades/modo_aprendizaje.md` — **nuevo**.
    Copiar la estructura de `habilidades/analizar_grafico.md` (Objetivo / Inputs /
    Pasos numerados en mayúscula / Herramientas permitidas / Salida esperada /
    Verificaciones). Contenido obligatorio:
    - Que mientras reciba imágenes, deje escrito en su respuesta cada dato que ve
      (indicador, parámetros, condición, filtro, ejemplo) — porque la foto se borra.
    - Que **no** interrumpa pieza por pieza.
    - Que proponga la estrategia completa cuando tenga indicador + parámetros +
      entrada + temporalidad.
    - Que pregunte el nombre y espere confirmación explícita antes de guardar.
    - Que los campos que el trader no dijo van vacíos, **nunca inventados**.
11. `herramientas_escritorio.py` → agregar `modo_aprendizaje` a la lista de
    habilidades en la descripción de `trader_consultar_habilidad` (hoy dice
    "analizar_grafico, preparar_operacion, supervisar_disciplina").
12. `INSTRUCCIONES_TRADER` en el mismo archivo → un párrafo **corto** que le diga
    que cuando esté en Modo Aprendizaje cargue la habilidad `modo_aprendizaje`.
    Corto de verdad: ese texto va en cada pedido.

### Fase 4 — Los botones

13. `apps/desktop/electron/canales.ts` → campo `aprendiendo: boolean` en
    `EstadoOrbe`, y canal `modoAprendizaje: 'orbe:modo-aprendizaje'` en `CANALES`.
14. `apps/desktop/src/orbe/Orbe.tsx` → el mismo campo en la interfaz espejo
    `EstadoOrbe` (~línea 29) y en `ESTADO_INICIAL` (~línea 69).
15. `apps/desktop/electron/preload/index.ts` → `modoAprendizaje: (activo: boolean) => Promise<EstadoOrbe>`.
16. `apps/desktop/electron/main/index.ts` → handler del canal, junto al de
    `CANALES.vision` (~línea 471).
17. `apps/desktop/src/orbe/Orbe.tsx` → botón nuevo en el bloque `orbe__pantalla`
    (~línea 388), al lado del de Compartir pantalla. Reglas de la decisión 3:
    encender Modo Aprendizaje enciende la pantalla si estaba apagada; apagar la
    pantalla apaga Modo Aprendizaje.
18. `apps/desktop/src/orbe/orbe.css` → estado visual del botón. Mirá lo que ya
    existe antes de agregar clases.
19. `apps/desktop/src/orbe/Orbe.tsx` → `TITULOS.observando` (~línea 519) dice
    "TradingView listo · imagen sólo cuando la pedís", que **ya está
    desactualizado**: la imagen va en cada mensaje. Corregirlo y agregar el
    título del modo nuevo.

### Fase 5 — Documentos

20. `docs/negocio/documento-comercial.md` y su `.docx` — renombrar "Modo
    Profesor" a "Modo Aprendizaje". **El `.docx` es la fuente de verdad** (ver
    `docs/negocio/README.md`); el `.md` es el espejo para diffs. Los dos tienen
    que quedar iguales.
21. `docs/negocio/dossier-inversores.md` y su `.docx` — mismo renombre.
22. `docs/negocio/README.md` — sacar "Modo Profesor" de la lista de cosas sin
    implementar (backtest, Replay, ONNX y bots siguen sin implementar).
23. `CLAUDE.md` del repo — si aparece una trampa nueva al implementar, anotarla.
    No lo edites por gusto.

## 8. Trampas que aplican a esta tarea

De `CLAUDE.md`, las que van a morder acá:

- **La app corre desde `out/`, no desde el fuente.** Después de tocar
  `electron/`, `npm run build` en `apps/desktop`. Al diagnosticar, verificá la
  fecha de `out/main/index.js` contra el fuente **primero**.
- **No agregues heurísticas de palabras clave para decidir cuándo mirar.** Ya
  existieron, ya fallaron, y está documentado por qué no pueden funcionar.
  `pide_ver_grafico` sobrevive para un solo trabajo (avisar que falta apretar el
  botón cuando no hay imagen) y no hay que ampliarlo.
- **Los tests no disparan procesos reales.** Inyectá dependencias, usá
  `vi.useFakeTimers()` para bucles con `setTimeout`.
- **Errores tragados = horas perdidas.** Si capturás un error para reintentar
  (el RPC del modo, por ejemplo), guardá el último motivo y propagalo en el
  mensaje final. Un mensaje genérico en una ruta de red es un bug.
- **Nunca borres archivos ni carpetas sin orden explícita de Sergio.**
- **Actualizá Graphify antes de confirmar** (`graphify . --update`). El hook de
  post-commit sólo mira archivos de código: los `.md` de esta tarea **no**
  disparan nada.
- El motor de voz corre en un servidor aparte. Los cambios de Python
  (habilidad, herramienta, RPC, instrucciones) **no llegan solos**: hay que
  correr `powershell -ExecutionPolicy Bypass -File apps\motor-voz\DESPLEGAR-MOTOR-VOZ.ps1`,
  que reinicia servicios en producción. Correrlo sin una sesión de voz activa.

## 9. Verificación — qué tiene que dar antes de decir "listo"

No se llama operativo a nada sin haber corrido el recorrido real.

1. `npm test` en `apps/desktop`: **48 que ya pasaban siguen pasando**, más los
   nuevos. Cero fallos.
2. El chequeo de herramientas pasa: corre solo al inicio de `npm run build`.
3. Recorrido real, con la app compilada y el motor desplegado:
   - **Control — Compartir pantalla solo:** apretar sólo Compartir pantalla,
     pedir un análisis. El agente analiza y **no** propone guardar ninguna
     estrategia. El comportamiento de hoy no cambió.
   - **Modo Aprendizaje:** apretarlo con la pantalla apagada y verificar que la
     enciende. Explicar hablando una estrategia con indicador, parámetros,
     entrada y filtro, marcando algo en el gráfico.
   - Verificar que el agente **no** interrumpe pieza por pieza.
   - Verificar que al final propone la estrategia y pide el nombre.
   - Decir que sí y verificar que aparece en
     `%APPDATA%\quantum-asistente-trader\memoria-trader\<usuario>.json` con
     `categoria: "estrategia"` y el objeto `datos` completo y bien formado.
   - Decir que **no** en otra prueba y verificar que **no** se guardó nada.
   - **Apagar la pantalla con Modo Aprendizaje encendido** y verificar que Modo
     Aprendizaje se apaga también (decisión 3).
   - **Reconexión:** cortar la sesión con Modo Aprendizaje encendido, dejar que
     reconecte, y verificar que el agente sigue en modo aprendizaje (o sea: que
     el reenvío de 5.1 funciona). Este es el caso que más fácil se rompe.

## 10. Preguntas abiertas

Ninguna bloqueante. Dos cosas que van a aparecer y ya tienen respuesta:

- **¿Qué pasa si el trader enseña dos estrategias en la misma sesión?** Se
  guardan como dos entradas distintas, cada una con su nombre. La herramienta no
  hace merge.
- **¿Y si quiere corregir una que ya guardó?** Fuera de alcance (sección 2). Por
  ahora se guarda una entrada nueva.
