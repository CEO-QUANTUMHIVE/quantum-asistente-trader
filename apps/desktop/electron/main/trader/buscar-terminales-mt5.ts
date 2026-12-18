import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * La copia ...liveupdate\terminal64.exe es transitoria: la crea la
 * auto-actualización de MT5 y la borra apenas termina. wmic puede devolver
 * esa ruta primero y, si se la pasamos a --path, el puente no logra enlazar.
 * Nunca es la ruta que queremos.
 */
export function esRutaDeActualizacion(ruta: string): boolean {
  return /\\liveupdate\\/i.test(ruta);
}

/** Que una carpeta no exista es normal; cualquier otro motivo queda anotado. */
function anotar(que: string, error: unknown): void {
  if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
  process.stderr.write(`[mt5] no pude leer ${que}: ${error instanceof Error ? error.message : String(error)}\n`);
}

async function subcarpetas(carpeta: string): Promise<string[]> {
  try {
    return (await readdir(carpeta, { withFileTypes: true }))
      .filter((e) => e.isDirectory())
      .map((e) => join(carpeta, e.name));
  } catch (error) {
    anotar(carpeta, error);
    return [];
  }
}

async function existeArchivo(ruta: string): Promise<boolean> {
  try {
    return (await stat(ruta)).isFile();
  } catch (error) {
    anotar(ruta, error);
    return false;
  }
}

/**
 * Los terminal64.exe instalados, el usado más recientemente primero.
 *
 * Lee las carpetas con Node y no con `cmd /c dir "..."`: Node escapa las
 * comillas internas, cmd no las entiende y la búsqueda fallaba siempre.
 *
 * `carpetaDatos` es %APPDATA%\MetaQuotes\Terminal: cada terminal que se abrió
 * alguna vez deja ahí su `origin.txt` (dónde está instalado) y un
 * `config\common.ini` que reescribe al cerrarse.
 */
export async function buscarTerminalesMt5(carpetas: string[], carpetaDatos: string): Promise<string[]> {
  // Clave en minúsculas: Windows no distingue, y las dos fuentes pueden diferir.
  const terminales = new Map<string, { ruta: string; uso: number }>();

  for (const datos of await subcarpetas(carpetaDatos)) {
    try {
      const origen = (await readFile(join(datos, 'origin.txt'), 'utf16le')).replace(/^\uFEFF/, '').trim();
      const uso = (await stat(join(datos, 'config', 'common.ini'))).mtimeMs;
      const ruta = join(origen, 'terminal64.exe');
      terminales.set(ruta.toLowerCase(), { ruta, uso });
    } catch (error) {
      anotar(datos, error);
    }
  }
  for (const carpeta of carpetas) {
    for (const instalacion of await subcarpetas(carpeta)) {
      const ruta = join(instalacion, 'terminal64.exe');
      const clave = ruta.toLowerCase();
      if (!terminales.has(clave)) terminales.set(clave, { ruta, uso: 0 });
    }
  }

  const encontrados: string[] = [];
  for (const { ruta } of [...terminales.values()].sort((a, b) => b.uso - a.uso)) {
    if (!esRutaDeActualizacion(ruta) && await existeArchivo(ruta)) encontrados.push(ruta);
  }
  return encontrados;
}
