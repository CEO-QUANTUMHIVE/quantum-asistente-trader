# Traspaso, 18/12/2026

Para arrancar una sesión nueva en este repo. Las reglas y trampas están en
`CLAUDE.md`; acá va sólo en qué quedó todo. **Este repo es público**: no
escribas acá datos privados.

## Lo primero que hay que resolver

1. La mejora de memoria quedó commiteada en la rama de trabajo. Falta
   **probarla desde la ventana de la app** y **actualizar el instalador**.
2. El bundle de la rama de la nube no está en la PC. Sin él no se puede seguir
   hacia `main`.

## Ramas

| Rama | Estado |
|---|---|
| `quantumcore/ajustes-mt5-orbe-voz` | La de trabajo. `fa578e5` más este traspaso y la mejora de memoria, subida a origin. Incluye `ff18967` (memoria, pregunta al cerrar operaciones, saludo más rápido) y dos arreglos de build que ya estaban en origin. |
| `feat/vision-qwen-mt5` | Hecha en una sesión de la nube. **No está en origin** (a esa sesión GitHub le dio 403) **ni en esta PC**. Son 3 commits sobre `1134ea8`, sin `ff18967`. Viaja en `entrega/feat-vision-qwen-mt5.bundle`, que se baja del chat de esa sesión. |
| `main` | `1134ea8`, sin tocar. Está 55 commits detrás de `fa578e5` (más los de hoy) y no tiene nada propio: entra por fast-forward. |

Hay un worktree más, `contexto-trader`, en la rama `quantumcore/contexto-federado-ceos`.

### Mejora de memoria, commiteada

40 recuerdos fijos en el prompt y búsqueda mixta (vector más palabras). Toca
`agente.py`, `recuerdos.py` y `tests/test_recuerdos.py` (en `apps/motor-voz`);
la explicación está en `CLAUDE.md`. Pasan los 117 tests del motor. La app
instalada en esta PC ya tiene los dos archivos nuevos; el instalador no.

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

1. **Se pierde el primer mensaje** si se escribe antes de que arranque la sesión
   del agente. En el log: `ignoring text stream with topic 'lk.chat', no
   callback attached`.
2. **Se contradice con MT5:** dice que "no está conectado" mientras lee la cuenta
   por MCP (puente del panel desconectado, MCP conectado). En esa prueba además
   contestó dos veces.
3. **Poca RAM:** 60 `MemoryError` el 18/12 a las 11:51 UTC, con 1,3 GB libres de
   7,9. Más tarde, con la app cerrada, seguía en 1,2 GB libres.

Las tres se vieron y no se arreglaron. El saludo tardó 14,4, 7,3 y 8,0 s.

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

1. Probar la mejora de memoria desde la ventana de la app. Toca `agente.py`,
   igual que la rama de la nube.
2. Conseguir el bundle y traer la rama:
   `git fetch <bundle> feat/vision-qwen-mt5:feat/vision-qwen-mt5`
3. Rebasarla sobre `quantumcore/ajustes-mt5-orbe-voz`. Se espera un choque en
   `agente.py`.
4. Probar: tests de escritorio y motor, la visión con una captura real
   (`VISION_SMOKE_IMAGEN=<captura>` y `pytest -m smoke tests/test_vision.py -s`),
   y la app con MT5 abierto (`trader_estado_mt5`).
   - `VISION_MODEL=qwen/qwen3.8-27b` ya está en el `.env` local del motor; falta
     en el de la app instalada. El modelo leyó bien un gráfico sintético en 3,1 s.
5. Unir y recién ahí llevar a `main` y subir. Sergio lo autorizó **después** de
   unir y probar la rama de la nube. También se le ofreció ir a `main` sin esa
   rama y no contestó. Sin force-push.
6. Actualizar los worktrees de la federación. Los que tienen conflictos o cambios
   sin commit no se tocan; la tabla está en `CONTEXTO-FEDERADO.md`.

Aparte, **falta actualizar el instalador**: los de `apps/desktop/release/` son
anteriores a este código (el último es el 0.6.1, del 16/12). Llevan claves
reales, así que no se publican.
