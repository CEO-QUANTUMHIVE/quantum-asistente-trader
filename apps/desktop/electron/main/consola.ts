/**
 * La consola del proceso principal es best effort.
 *
 * El 2026-10-07 la app se cerró sola con:
 *
 *   Uncaught Exception: Error: EPIPE: broken pipe, write
 *     at Socket._write (node:internal/net:61:18)
 *     at Writable.write (node:internal/streams/writable:510:10)
 *     at WebContents.<anonymous> (out/main/index.js:2301:20)
 *
 * Esa línea es el handler de `console-message` de la ventana orbe llamando a
 * `process.stdout.write`. La tubería de stdout se rompe cada vez que muere la
 * consola que lanzó Electron -- y en el instalador no hay consola que valga.
 * La escritura falla, nadie la atrapa y Electron aborta el proceso entero (con
 * TradingView, que muere como hijo). El usuario lo ve como "se cerró solo".
 *
 * Hay dos caminos para el mismo fallo y hay que tapar los dos: el `write`
 * puede lanzar sincrónicamente (el stack de arriba) y el stream puede emitir
 * `'error'` después (EventEmitter tira "Unhandled error" si nadie escucha).
 *
 * Se parchea `write` en el propio objeto y se agrega un oyente de `'error'`,
 * en vez de reescribir los trece call sites: así también quedan cubiertos los
 * `console.log` del proceso principal y cualquier `process.stdout.write` que
 * se agregue después. Si no se puede escribir, se pierde un renglón de log y
 * sigue la app. Nunca al revés.
 */

export interface FlujoConsola {
  write: (texto: string) => unknown;
  on: (evento: string, oyente: (error: Error) => void) => unknown;
}

const YA_BLINDADOS = new WeakSet<FlujoConsola>();

export function blindarSalidas(
  flujos: FlujoConsola[] = [process.stdout, process.stderr],
): void {
  for (const flujo of flujos) {
    if (YA_BLINDADOS.has(flujo)) continue;
    YA_BLINDADOS.add(flujo);

    const original = flujo.write.bind(flujo);
    flujo.write = (texto: string) => {
      try {
        return original(texto);
      } catch {
        // EPIPE (la tubería murió), ERR_STREAM_DESTROYED, EBADF (salida sin
        // descriptor en una app de ventana): se descarta el renglón.
        return true;
      }
    };

    flujo.on('error', () => {
      // Que quede escuchado es lo que importa: sin este oyente el propio
      // emit('error') levanta la excepción no atrapada que cierra la app.
    });
  }
}
