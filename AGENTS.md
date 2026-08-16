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

## Objetivo del producto

El usuario final no configura nada: instala, aprieta Conectar y funciona.
Cualquier cambio que agregue un paso manual para el usuario va en contra del
producto y hay que resolverlo de otra forma.

## Publicar una versión

`PUBLICAR-NUEVA-VERSION.cmd` compila el instalador y lo sube al repo público de
descargas con nombre fijo, para que el botón de la landing nunca cambie de URL.
