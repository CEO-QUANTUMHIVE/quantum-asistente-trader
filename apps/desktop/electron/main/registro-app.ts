/**
 * El log del proceso principal de la app, en un archivo.
 *
 * Hasta el 20/12/2026 lo que escribía la app ("[bots] prueba de…",
 * "[auto-updater]", "[guardian-cuenta]", "[avisos]") iba a la consola y en la
 * app instalada no quedaba en ningún lado. Ahora se copia a
 * %LOCALAPPDATA%\QuantumTrader\logs\app.log. Al pasar 5 MB se renombra a
 * app.log.1 (se pisa el anterior) y se empieza otro.
 */

import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { format } from 'node:util';

const MAXIMO_BYTES = 5 * 1024 * 1024;

export function escribirLinea(archivo: string, texto: string, ahora: Date = new Date()): void {
  try {
    mkdirSync(dirname(archivo), { recursive: true });
    try {
      if (statSync(archivo).size > MAXIMO_BYTES) renameSync(archivo, `${archivo}.1`);
    } catch {
      // todavía no existe
    }
    appendFileSync(archivo, `${ahora.toISOString()} ${texto.replace(/\s+$/, '')}\n`, 'utf8');
  } catch {
    // el log nunca rompe la app
  }
}

/** Copia console.* y process.stdout.write al archivo, sin dejar de escribir en la consola. */
export function instalarRegistro(archivo: string): void {
  for (const nivel of ['log', 'info', 'warn', 'error'] as const) {
    const original = console[nivel].bind(console);
    console[nivel] = (...args: unknown[]) => {
      original(...args);
      escribirLinea(archivo, `${nivel === 'log' || nivel === 'info' ? '' : `${nivel.toUpperCase()} `}${format(...args)}`);
    };
  }
  const escribir = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((trozo: string | Uint8Array, ...resto: unknown[]) => {
    escribirLinea(archivo, typeof trozo === 'string' ? trozo : Buffer.from(trozo).toString('utf8'));
    return (escribir as (...a: unknown[]) => boolean)(trozo, ...resto);
  }) as typeof process.stdout.write;
}
