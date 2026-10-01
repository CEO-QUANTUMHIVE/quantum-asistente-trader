# Plan de ajustes — 2026-10-01 (rama quantumcore/ajustes-mt5-orbe-voz)

Aprobado por Sergio ("dale activa"). TDD: test primero, verlo fallar, código mínimo.

## A. Conexión MT5 confiable (bloqueante)
1. `Mt5Local.iniciar()` mata el proceso hijo si falla (sin huérfanos).
2. Antes de relanzar, mata huérfano propio (`this.proceso`) y, si el puerto
   responde 401 (puente viejo con otro token), libera el puerto.
3. Ventana de espera 10 s → tope total de 45 s (el puente frío tarda hasta 15 s+).
4. `conexiones.ts`: filtrar rutas `liveupdate` de la detección de terminal en
   ejecución (copia transitoria de auto-actualización de MT5).
5. Tests: `test/mt5-local.test.ts`, `test/conexiones-trader.test.ts`.

## B. Globo (orbe) arrastrable
1. Activar arrastre (marcas `qh-drag`) en la ventana del orbe.
2. Persistir posición en userData; al expandir/anclar, usar la posición
   guardada en vez de esquina inferior derecha fija.
3. Lógica de posición como módulo puro (testable sin electron).

## C. Voz con acento argentino
1. Investigar motores/voces disponibles (motores.py, agente.py, config).
2. Decidir vía: prompt+instrucciones de sesión, voz del catálogo, o TTS es-AR.
3. Requiere despliegue del motor de voz en servidor si toca config.

## D. Indicador de carga visible
1. Al apretar Conectar (TradingView/MT5): spinner en el botón + cursor wait
   mientras `conectandoServicios` / la promesa de conexión está en vuelo.
2. Verificación visual manual (CSS, sin test unitario posible en la suite actual).

## Verificación final
- `npm run typecheck` + `npm test` en verde.
- `npm run build` en apps/desktop (la app corre desde `out/`).
- Recorrido real: Conectar → cuenta visible; arrastrar orbe; voz.
