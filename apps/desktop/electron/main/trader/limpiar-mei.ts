/**
 * El puente MT5 es un .exe de PyInstaller "onefile": cada vez que arranca se
 * descomprime en %TEMP%\_MEIxxxxx (unos 42 MB) y al salir bien lo borra. Si
 * se lo cierra a la fuerza la carpeta queda: en la PC de Sergio había 29
 * (20/12/2026) con el disco casi lleno.
 *
 * Antes de lanzar el puente se borran las _MEI* de más de una hora. Una en uso
 * no se puede borrar (Windows tiene abiertos sus .dll) y se deja en paz.
 */

import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';

export async function limpiarMeiViejas(
  temporal: string,
  ahora: number = Date.now(),
  edadMinimaMs = 60 * 60_000,
): Promise<{ borradas: number; bytes: number }> {
  let borradas = 0;
  let bytes = 0;
  let nombres: string[];
  try {
    nombres = await readdir(temporal);
  } catch {
    return { borradas, bytes };
  }
  for (const nombre of nombres) {
    if (!/^_MEI\d+$/i.test(nombre)) continue;
    const ruta = join(temporal, nombre);
    try {
      const info = await stat(ruta);
      if (!info.isDirectory() || ahora - info.mtimeMs < edadMinimaMs) continue;
      const tamano = await tamanoDe(ruta);
      await rm(ruta, { recursive: true, force: true, maxRetries: 0 });
      borradas += 1;
      bytes += tamano;
    } catch {
      // en uso por un puente vivo, o sin permiso: se deja
    }
  }
  return { borradas, bytes };
}

async function tamanoDe(ruta: string): Promise<number> {
  let total = 0;
  for (const e of await readdir(ruta, { withFileTypes: true })) {
    const hijo = join(ruta, e.name);
    total += e.isDirectory() ? await tamanoDe(hijo) : (await stat(hijo)).size;
  }
  return total;
}
