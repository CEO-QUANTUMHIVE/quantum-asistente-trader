# Panel multi-cuentas (replicación de órdenes) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Un botón en el panel que replica la orden que decide una persona en
todas las cuentas activas de un grupo, entre instancias Quantum conectadas al
mismo hub, abriendo, cerrando y moviendo SL/TP.

**Architecture:** Un hub WebSocket liviano agrupa las instancias por
organización en la VM de Oracle; cada desktop se conecta **saliendo** (sin abrir
puertos en los VPS). El maestro publica un mensaje `orden`, cada seguidor calcula
el lote con **su propia regla**, manda order_check + orden por su puente local y
devuelve el resultado real. El puente gana `/close`, `/modify` y consentimiento
de live por cuenta (reemplaza el bloqueo absoluto, autorizado por Sergio).

**Tech Stack:** TypeScript + Electron (desktop), Python 3 + FastAPI/starlette
(hub y puente), Vitest y pytest.

**Spec:** `docs/superpowers/specs/2026-10-09-panel-multi-cuenta-design.md`

## Global Constraints

- Español rioplatense en todo texto visible, nombres de archivo y mensajes de
  error (sin tildes en commits, sí en UI).
- La app corre desde `out/`: `npm run build` antes de dar nada por probado.
- Rama `quantumcore/ajustes-mt5-orbe-voz`; nunca `main`. Commits separados por
  tema, en inglés no — en el estilo del repo (`feat(x): …`).
- Nada de secretos impresos ni subidos; el token del puente y el del hub viajan
  en headers, nunca en logs.
- El usuario final no configura nada a mano: no se piden URLs, puertos ni
  archivos. Vincular instancias es un clic desde el panel.
- Sin cuentas live sin consentimiento registrado; sin pasos de Windows
  automáticos en máquinas sin operador.
- Pruebas: `npm test` en `apps/desktop` y
  `uv run --project "apps\motor-voz" python -m pytest "apps\motor-voz\tests" -q`.
  El puente: `python apps\mt5-bridge\test_quantum_mt5_bridge.py` (unittest).
- Paridad de herramientas 72 en cada build: `scripts/verificar-herramientas-motor-voz.mjs`
  no se toca salvo que se agregue una herramienta nueva al asistente.

## Review Focus

1. **Una instancia recibe una orden de otra organización.** El hub debe
   rechazarla: test `hub no cruza organizaciones` (T2).
2. **Seguidor apagado o desconectado a mitad de la acción.** El maestro debe
   ver 4/5 con el motivo por cuenta, nunca un silencio: test
   `sin respuesta se reporta el fallo` (T4); el panel lo muestra y se verifica
   a mano en el recorrido real (T6).
3. **Cálculo de lote con SL ausente en `riesgo_pct`.** Sin distancia no hay
   riesgo que calcular: test `riesgo_pct sin sl usa el lote mínimo` (T4).
4. **Cuenta live sin consentimiento.** Debe rechazar con el mensaje exacto del
   puente, y la orden no sale: test `live sin autorizar se niega` (T1).
5. **Reintento duplicado.** El mismo `id` de orden recibido dos veces no debe
   mandar dos veces: test `el mismo id no se ejecuta dos veces` (T4).

---

### Task 1: Puente — cerrar, mover SL/TP y consentimiento de live

**Files:**
- Modify: `apps/mt5-bridge/quantum_mt5_bridge.py`
- Test: `apps/mt5-bridge/test_quantum_mt5_bridge.py`

**Interfaces:**
- Consumes: `AdaptadorMt5._pedido`, `AdaptadorMt5.enviar_demo` (existentes).
- Produce:
  - `POST /autorizar` `{"login":"…","servidor":"…"}` → `{"autorizada":true}`
  - `POST /revocar` `{"login":"…"}` → `{"autorizada":false}`
  - `POST /close` `{"positionId":"…","simbolo":"…","lado":"…","cantidad":0.1}` →
    `{"resultado":{…}}`
  - `POST /modify` `{"positionId":"…","simbolo":"…","sl":4000.0|null,"tp":4100.0|null}`
    → `{"resultado":{…}}`
  - `AdaptadorMt5.enviar(datos)` reemplaza a `enviar_demo`: misma validación de
    `confirmacionUsuario`, pero el chequeo `demo` pasa a exigir el consentimiento
    del archivo `autorizaciones.json` junto al ejecutable.

- [ ] **Step 1: Escribir los tests que fallan**

```python
def test_live_sin_autorizar_se_niega(self):
    adaptador = AdaptadorMt5(mt5=FalsoMt5(demo=False), ruta=carpeta)
    with self.assertRaises(PermissionError):
        adaptador.enviar({"simbolo": "XAUUSD", "lado": "compra", "cantidad": 1,
                          "confirmacionUsuario": True})

def test_live_autorizada_envia(self):  # autorizar() antes, luego enviar() ok
def test_revocar_vuelve_a_bloquear(self): ...
def test_close_manda_operacion_contraria(self): ...   # FalsoMt5 registra el pedido
def test_modify_manda_sltp_con_null_para_quitar(self): ...
```

- [ ] **Step 2:** Correr y verlos fallar
  `python apps\mt5-bridge\test_quantum_mt5_bridge.py` → FAIL (método inexistente).

- [ ] **Step 3: Implementar** `enviar`, `autorizar`, `revocar`, `cerrar`,
  `modificar` en `quantum_mt5_bridge.py`: rutas nuevas en `do_POST`, y
  `autorizaciones.json` leído/escrito con `json` (formato
  `{"<login>": {"servidor": "…", "autorizadaEn": "ISO"}}`).

- [ ] **Step 4:** Correr → PASS.
- [ ] **Step 5:** Commit `feat(puente): cerrar, mover sltp y consentimiento de live`.

### Task 2: Hub de replicación en el motor de voz

**Files:**
- Create: `apps/motor-voz/src/motor_de_voz/replicacion.py`
- Modify: `apps/motor-voz/src/motor_de_voz/api.py` (montar la ruta)
- Test: `apps/motor-voz/tests/test_replicacion.py`

**Interfaces:**
- Produce: `class Hub` con
  `conectar(organizacion: str, instancia: str, enviar: Callable[[bytes], None]) -> None`,
  `desconectar(organizacion: str, instancia: str) -> None`,
  `recibir(organizacion: str, origen: str, datos: bytes) -> list[tuple[str, bytes]]`
  (devuelve a quién reenviar; nunca devuelve a `origen`), y `estados(organizacion)`.
- **Grupos** (persistidos por organización en `grupos-<organizacion>.json` junto
  al resto de los datos del motor; miembro = `{instanciaId, login}` — se activa
  cuenta por cuenta, no máquina entera):
  - `GET  /api/replicacion/grupos` → `{"grupos":[{"grupoId","nombre","miembros":[…]}],
    "instancias":[{"instanciaId","nombre","online","cuentas":[…]}]}`
  - `POST /api/replicacion/grupos` `{"grupoId"?,"nombre","miembros":[…]}` → el grupo
  - `DELETE /api/replicacion/grupos/{grupoId}` → `{"ok":true}`
  - Las tres rutas exigen `X-Clave-Producto` y una `organización` derivada del
    mismo criterio que `/api/token` (`api.py:47`), nunca de la query string.

- [ ] **Step 1: Tests** — `test_no_reenvia_al_origen`,
  `test_no_cruza_organizaciones` (dos orgs con la misma instancia id),
  `test_desconectado_no_recibe`.
- [ ] **Step 2:** `uv run --project apps\motor-voz python -m pytest apps\motor-voz\tests -q`
  → FAIL por import inexistente.
- [ ] **Step 3: Implementar** `replicacion.py` + endpoint
  `@web.websocket_router? ` — la ruta real es `web.websocket("/api/replicacion")`
  sobre la misma app que expone `/api/token` (ver `api.py:171`), validando el
  header `X-Clave-Producto` en el handshake.
- [ ] **Step 4:** pytest → PASS.
- [ ] **Step 5:** Commit `feat(hub): canal entre instancias por organizacion`.

### Task 3: Cliente del hub en el desktop

**Files:**
- Create: `apps/desktop/electron/main/trader/replicacion.ts`
- Test: `apps/desktop/test/replicacion.test.ts`

**Interfaces:**
- Produce:
  ```ts
  export interface CuentaInstancia { login: string; servidor: string; demo: boolean; nombre: string }
  export type MensajeReplicacion =
    | { v: 1; tipo: 'registro'; instanciaId: string; nombre: string; cuentas: CuentaInstancia[] }
    | { v: 1; tipo: 'orden'; id: string; grupoId: string; origen: string; accion: 'abrir'|'cerrar'|'mover_sl'
        simbolo?: string; lado?: 'compra'|'venta'; tipoOrden?: 'mercado'|'limite'|'stop'
        precio?: number; loteReferencia?: number; sl?: number|null; tp?: number|null
        positionId?: string; movimiento?: { sl?: number|null; tp?: number|null } }
    | { v: 1; tipo: 'resultado'; id: string; instanciaId: string; ok: boolean
        detalle: string; positionId?: string };
  export class HubReplicacion {
    constructor(o: { url: string; claveProducto: string; usuario: string; instanciaId: string;
                     WebSocketImpl?: typeof WebSocket });
    conectar(): Promise<void>;
    desconectar(): void;
    publicar(m: MensajeReplicacion): void;
    on(evento: 'orden'|'estados'|'error', cb: (dato: unknown) => void): void;
    get online(): boolean;
  }
  ```
- Consumes: nada del desktop todavía (se inyecta el `WebSocketImpl` en tests).

- [ ] **Step 1: Tests** — `conecta con el header de clave`, `publica json con v:1`,
  `al recibir orden dispara el evento`, `sin conexión publicar no tira`.
- [ ] **Step 2:** `npx vitest run test/replicacion.test.ts` → FAIL.
- [ ] **Step 3: Implementar** con `ws` (ya es dependencia).
- [ ] **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(desktop): cliente del hub de replicacion`.

### Task 4: Seguidor — ejecutar la orden recibida y responder

**Files:**
- Create: `apps/desktop/electron/main/trader/replicador.ts`
- Test: `apps/desktop/test/replicador.test.ts`

**Interfaces:**
- Produce:
  ```ts
  export type ReglaTamano =
    | { modo: 'riesgo_pct'; valor: number }
    | { modo: 'lote_fijo'; valor: number }
    | { modo: 'divisor'; valor: number };
  export function calcularLote(regla: ReglaTamano, x: {
      loteReferencia: number; sl?: number|null; precio: number;
      saldo: number; valorPuntoPorLote: number; paso: number; minimo: number; }): number;
  export class Seguidor {
    constructor(o: { puente: string; clave: string; instanciaId: string;
                     cuentas: Record<string, ReglaTamano>; fetchImpl?: typeof fetch });
    ejecutar(m: MensajeReplicacion & { tipo: 'orden' }): Promise<MensajeReplicacion & { tipo: 'resultado' }>;
  }
  ```
  `ejecutar` de-duplica por `id` (Map con los últimos 200), arma el cuerpo del
  puente (`/order`, `/close`, `/modify`), y cualquier error se devuelve como
  `ok:false` con `detalle` tal cual.
- Consumes: `HubReplicacion.on('orden', …)` (T3), rutas del puente (T1).

- [ ] **Step 1: Tests** — `riesgo_pct calcula por distancia al sl`,
  `riesgo_pct sin sl usa el minimo`, `divisor reparte el lote del maestro`,
  `lote_fijo ignora el loteReferencia`, `el mismo id no se ejecuta dos veces`,
  `sin respuesta se reporta el fallo`.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3: Implementar** `calcularLote` puro + `Seguidor`.
- [ ] **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat(desktop): seguidor que ejecuta y responde`.

### Task 5: Panel "Multi-cuentas" con grupos, estados y el botón

**Files:**
- Modify: `apps/desktop/src/centro/CentroControl.tsx` (pestaña nueva `multi`)
- Modify: `apps/desktop/src/centro/centro.css`
- Modify: `apps/desktop/electron/main/index.ts` (levantar `HubReplicacion` y
  `Seguidor`, exponer IPC `replicacion:*`)
- Modify: `apps/desktop/electron/main/trader/servicio.ts` (publicar la orden
  cuando el operador aprieta, con confirmación nativa una sola vez)

**Interfaces:**
- IPC: `replicacion:estado` → `{instancias:[{instanciaId,nombre,online,cuentas,activa}], grupos:[…]}`
  (lee de `GET /api/replicacion/grupos`, T2); `replicacion:grupo-guardar` y
  `replicacion:grupo-borrar` (POST/DELETE, T2); `replicacion:autorizar-live`
  `{"login":…}` (puente, T1); `replicacion:ejecutar` `{"accion":…, …}` →
  `{resultado:[{instanciaId, ok, detalle}]}`.
- UI: pestaña **Multi-cuentas** con tarjeta por instancia (online/offline, cuentas
  con switch de activa y de "autorizar live"), grupos con sus miembros, y botón
  **"Ejecutar en el grupo"** que muestra `3/4 respondieron` con el error del que
  falló.

- [ ] **Step 1:** `npm run typecheck` debe fallar por IPC inexistente (los tipos
  del preload) — es el test.
- [ ] **Step 2:** Implementar IPC + pestaña + CSS.
- [ ] **Step 3:** `npm run typecheck` PASS, `npm test` PASS, `npm run build` PASS
  con paridad 72.
- [ ] **Step 4:** Commit `feat(panel): seccion multi-cuentas con grupos y boton`.

### Task 6: Recorrido real con dos instancias

**Files:** ninguno nuevo; evidencia en el informe.

- [ ] **Step 1:** `& "C:\Program Files\Git\bin\bash.exe" apps/motor-voz/desplegar-a-oracle.sh`
  → hub desplegado, contenedor `Up`, `registered worker`.
- [ ] **Step 2:** Levantar dos instancias (la del hermano es la segunda) contra
  el mismo usuario, armar un grupo con una cuenta demo en cada una.
- [ ] **Step 3:** Apretar el botón con MT5 abierto en ambas: las dos abren la
  misma posición y el panel muestra `2/2`. Cerrar desde el panel: las dos
  cierran. Mover el TP: las dos lo mueven.
- [ ] **Step 4:** Cerrar MT5 en una: el botón devuelve `1/2` con el motivo.
- [ ] **Step 5:** Commit final si hubo cambios y actualizar Graphify.
