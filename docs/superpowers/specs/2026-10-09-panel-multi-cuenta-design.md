# Panel multi-cuentas (replicación de órdenes) — diseño

> Spec para el plan `docs/superpowers/plans/2026-10-09-panel-multi-cuenta.md`.
> Decisiones tomadas con Sergio el 09/10/2026.

## Problema

Sergio opera con 5 cuentas live de distintas empresas de fondeo en distintos
VPS, manejadas por su hermano desde otra PC. Quiere **decidir una vez** en
TradingView con Quantum y apretar **un botón** para que esa decisión se ejecute
en las cuentas activadas del grupo: abrir, cerrar, poner y mover SL/TP.

## Qué NO es

- **No es un EA ni un bot autónomo**: la decisión es siempre humana (el clic).
  No se automatiza la entrada ni la salida.
- **No se oculta nada**: cada orden lleva el `magic` y el `comment` que ya lleva
  hoy, y cada VPS firma con su propio terminal. El objetivo es operar en grupo,
  no burlar la detección de nadie. Si una empresa de fondeo prohíbe copiado o
  multi-cuenta, la respuesta es elegir otra empresa, no disimular.
- **No se borra el gate de live**: se reemplaza por consentimiento explícito por
  cuenta (Sergio lo autorizó el 09/10/2026), con registro de quién autorizó qué
  y cuándo.

## Topología

```
  PC de Sergio (maestro)  ──┐
  PC del hermano           ──┤   WebSocket saliente (sin abrir puertos)
  VPS 1..N (seguidores)    ──┴──►  hub en la VM de Oracle (qh-voz-proxy / api.py)
                                        agrupa por organización (usuario)
```

- **No existe hoy** un canal entre instancias: `api.py:131` asigna
  `sala = f"{agente}-{secrets.token_hex(6)}"` — una sala aleatoria por token, es
  decir, instancias incomunicadas. Por eso se agrega el hub.
- Cada desktop se conecta **saliendo** hacia `motorUrl` (el mismo host de
  `/api/token`, que ya funciona detrás del proxy), así ningún VPS abre puertos.

## Instancias, grupos y cuentas

- **Instancia**: un desktop registrado con `{instanciaId, nombre, usuario}`.
  `instanciaId` se genera una vez y vive en `userData`.
- **Grupo**: `{grupoId, nombre, miembros: instanciaId[]}` guardado en el servidor
  por organización. Activar/desactivar una cuenta es sacarla o meterla de un
  grupo sin desvincular la instancia.
- El panel **Multi-cuentas** (sección nueva del Centro de Control) lista las
  instancias con su estado (online/offline), sus cuentas, y permite armar grupos
  y activar cuentas. Todo con un clic: sin archivos, sin claves a mano.

## Mensajes del hub

JSON por WebSocket, todos los tipos llevan `v: 1`:

```jsonc
{"v":1,"tipo":"registro","instanciaId":"…","nombre":"VPS-1","cuentas":[…]}
{"v":1,"tipo":"orden","id":"…","grupoId":"…","origen":"…",
 "accion":"abrir|cerrar|mover_sl","simbolo":"XAUUSD","lado":"compra",
 "tipoOrden":"mercado|limite|stop","precio":0,"loteReferencia":0.1,
 "sl":4000.0,"tp":4100.0,"positionId":"…","movimiento":{"sl":null,"tp":4100}}
{"v":1,"tipo":"resultado","id":"…","instanciaId":"…","ok":true,
 "detalle":"enviada","positionId":"…"}
{"v":1,"tipo":"ping"}
```

El hub sólo reenvía dentro de la misma organización y **nunca** almacena
ordenes: es un buzón, no un libro.

## Ejecución en el seguidor

1. Recibe `orden`, valida contra la cuenta activa que tenga configurada.
2. Calcula el tamaño con **su propia regla** (las tres que pidió Sergio):
   - `riesgo_pct`: `%` del saldo de *su* cuenta ÷ distancia al SL → lote.
   - `lote_fijo`: el lote configurado en esa cuenta.
   - `divisor`: `loteReferencia / divisor` (mantiene la proporción del maestro).
3. `POST /preview` (order_check) y si revisa bien `POST /order`.
4. Responde `resultado` con el `positionId` real, o el error tal cual.

`cerrar` manda la operación contraria; `mover_sl` manda `TRADE_ACTION_SLTP`.
Ambos nuevos en el puente (`quantum_mt5_bridge.py`), que hoy sólo tiene
`/preview` y `/order`.

## Live con consentimiento

- El chequeo `if not estado["demo"]: raise` pasa a: exigir que la cuenta esté
  **autorizada** en esa instancia (`autorizarLive`), guardado con
  `{login, servidor, autorizadaEn, autorizadaPor}` en `userData`.
- La autorización la da una persona desde el panel, con la cuenta visible; queda
  registrada y se puede revocar desde el mismo lugar.
- El maestro pide confirmación (nativa de Windows) **una sola vez** por acción;
  el seguidor ya quedó autorizado al vincular la cuenta, y cada resultado vuelve
  al panel para que se vea 5/5 o el error concreto.

## Verificación

- Unit: puente (Python), hub (Python), cliente y seguidor (TS).
- Recorrido real: dos instancias conectadas al hub, una maestra y una seguidora,
  cuenta demo → el clic abre en las dos y el panel muestra los dos resultados.
  Recién después se prueba con una cuenta live autorizada.

## Fuera de alcance (por ahora)

- Copiado entre *distintas* organizaciones/usuarios.
- Réplica automática sin clic (eso sí sería un bot).
- Latencia de voz, que se calla cuando hablan, que habla demasiado (aparcados).
