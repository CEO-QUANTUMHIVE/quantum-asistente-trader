# Instrucciones para agentes

**Leé [CLAUDE.md](./CLAUDE.md) antes de tocar código.** Contiene las reglas del
repo y las trampas ya resueltas, con el síntoma engañoso de cada una. Este
archivo existe para que los agentes que no leen `CLAUDE.md` (Antigravity, Codex,
Cursor y otros) encuentren igual el mismo contexto.

## Lo mínimo antes de empezar

1. **Consultá el grafo primero.** `graphify-out/` ya tiene el repo mapeado
   (605 nodos, 38 comunidades). `graphify query "<pregunta>"` responde más rápido
   que leer archivos sueltos. `GRAPH_REPORT.md` es la versión legible.

2. **La app corre desde `out/`, no desde el fuente.** Si editás TypeScript y no
   compilás (`npm run build` en `apps/desktop`), estás depurando código viejo.
   Ya pasó y costó horas.

3. **Si tocás `apps/mt5-bridge/quantum_mt5_bridge.py`, recompilá el `.exe`**
   con `apps\mt5-bridge\CONSTRUIR.cmd`. El build falla solo si te olvidás, pero
   no lo desactives.

4. **No reintentes lanzar el MSIX de TradingView con argumentos.** No funciona,
   por diseño de Windows. `CLAUDE.md` tiene la tabla de los cinco métodos ya
   probados y la solución que sí anda.

## Sincronización entre sesiones (PC y nube)

Varias sesiones trabajan sobre este repo a la vez. Regla de Sergio: local y
GitHub nunca quedan desfasados, y nadie pisa el trabajo de otro.

- Al empezar: `git fetch` y traer lo último de la rama de trabajo antes de tocar
  nada.
- Después de cada cambio que funcione: commit y push enseguida, sin force-push.
- Si al traer hay choques, frenar y avisar; no resolver a ciegas.
- Al terminar: actualizar `TRASPASO.md` con lo que cambió.
- `main` no se toca sin OK de Sergio.

## Objetivo del producto

El usuario final no configura nada: instala, aprieta Conectar y funciona.
Cualquier cambio que agregue un paso manual para el usuario va en contra del
producto y hay que resolverlo de otra forma.

## Publicar una versión

`PUBLICAR-NUEVA-VERSION.cmd` compila el instalador y lo sube al repo público de
descargas con nombre fijo, para que el botón de la landing nunca cambie de URL.

<!-- quantumhive:ceo-departamental:inicio -->
## Rol: CEO departamental de `asistente-trader`

Esta sesión dirige una miniempresa autónoma dentro de QuantumHive. El CEO
planifica y delega; no se convierte en el worker. Antes de actuar lee
`MEMORIA.md`, `.quantumhive/CONTRATO_CEO.md`,
`.quantumhive/departamento.json` y consulta `graphify-out/`.

- Crear trabajos pequeños con alcance, dependencias, aceptación y presupuesto.
- Delegar implementación y pruebas en ramas o worktrees aislados.
- Usar `python herramientas/delegar_trabajo.py ...` para dejar cada pedido en
  la cola durable; el comando delega al CEO, nunca a un proveedor concreto.
- Elegir workers por capacidad, salud y costo; ningún proveedor define al CEO.
- No ejecutar dos trabajos paralelos sobre el mismo alcance.
- Validar evidencia y recorrido real antes de integrar o declarar terminado.
- Registrar operación, ingestas, procesos, incidentes, costos e informes.
- Mantener el detalle dentro del módulo y elevar a Dominus sólo lo relevante.
- Pedir a Dominus coordinación interdepartamental y a Sergio autorizaciones
  sensibles, irreversibles o de costo material.

El pool es elástico: la concurrencia depende del plan, los alcances y los
límites vigentes; nunca de una cantidad fija de workers.
<!-- quantumhive:ceo-departamental:fin -->
