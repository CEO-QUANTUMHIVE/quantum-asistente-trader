import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { blindarSalidas, type FlujoConsola } from '../electron/main/consola.js';

/**
 * El 2026-10-07 la app murió con:
 *
 *   Uncaught Exception: Error: EPIPE: broken pipe, write
 *     at Socket._write (node:internal/net:61:18)
 *     ...
 *     at WebContents.<anonymous> (out/main/index.js:2301:20)
 *
 * Esa línea es el handler de `console-message` de la ventana orbe llamando a
 * `process.stdout.write`. La tubería de stdout se rompe cada vez que muere la
 * consola que lanzó Electron, y en una app empaquetada no hay consola que
 * valga: la escritura falla y nada la atrapa, así que Electron aborta y se
 * cierra el trader (con TradingView, que sale como hijo).
 *
 * La consola del proceso principal es best effort: si no se puede escribir, se
 * pierde el renglón de log y sigue la app. Nunca al revés.
 */
describe('consola del proceso principal', () => {
  it('escribe el texto tal cual cuando la consola está sana', () => {
    const escritos: string[] = [];
    const flujo: FlujoConsola = {
      write: (texto) => {
        escritos.push(texto);
        return true;
      },
      on: () => flujo,
    };

    blindarSalidas([flujo]);

    expect(flujo.write('[orbe:log] hola\n')).toBe(true);
    expect(escritos).toEqual(['[orbe:log] hola\n']);
  });

  it('una tubería rota tira el renglón y no el proceso', () => {
    const epipe = () => Object.assign(new Error('write EPIPE'), { code: 'EPIPE' });
    const flujo: FlujoConsola = {
      write: () => {
        throw epipe();
      },
      on: () => flujo,
    };

    blindarSalidas([flujo]);

    expect(() => flujo.write('[orbe:log] mensaje del renderer\n')).not.toThrow();
  });

  it('un error que llega por el camino asíncrono tampoco escapa', () => {
    const flujo = new Writable({ write: (_c, _e, cb) => cb() });

    blindarSalidas([flujo]);

    // Sin nadie escuchando, EventEmitter tira "Unhandled error" y mata el
    // proceso: es el mismo crash por otro camino.
    expect(() =>
      flujo.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' })),
    ).not.toThrow();
  });
});
