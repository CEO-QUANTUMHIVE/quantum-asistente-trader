import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buscarTerminalesMt5 } from '../electron/main/trader/buscar-terminales-mt5.js';

// Con archivos de verdad a propósito: la versión anterior se inyectaba en
// todos los tests, y la real falló siempre sin que ninguno se enterara.
describe('buscarTerminalesMt5', () => {
  let raiz: string;
  let programas: string;
  let datos: string;

  beforeEach(async () => {
    raiz = await mkdtemp(join(tmpdir(), 'qh mt5 '));
    programas = join(raiz, 'Program Files');
    datos = join(raiz, 'Terminal');
    await mkdir(programas, { recursive: true });
  });
  afterEach(() => rm(raiz, { recursive: true, force: true }));

  async function crear(ruta: string): Promise<string> {
    await mkdir(dirname(ruta), { recursive: true });
    await writeFile(ruta, '');
    return ruta;
  }
  async function usado(id: string, instalacion: string, fecha: string): Promise<void> {
    const ini = await crear(join(datos, id, 'config', 'common.ini'));
    await utimes(ini, new Date(fecha), new Date(fecha));
    await writeFile(join(datos, id, 'origin.txt'), `\uFEFF${instalacion}`, 'utf16le');
  }

  it('encuentra terminales en carpetas con espacios', async () => {
    const exe = await crear(join(programas, 'MetaTrader 5 EXNESS', 'terminal64.exe'));
    expect(await buscarTerminalesMt5([programas], datos)).toEqual([exe]);
  });

  it('pone primero el que se usó último', async () => {
    const a = await crear(join(programas, 'A MT5', 'terminal64.exe'));
    const b = await crear(join(programas, 'B MT5', 'terminal64.exe'));
    const sinUso = await crear(join(programas, '0 MT5', 'terminal64.exe'));
    await usado('x', dirname(a), '2026-08-25');
    await usado('y', dirname(b), '2026-12-18');
    expect(await buscarTerminalesMt5([programas], datos)).toEqual([b, a, sinUso]);
  });

  it('encuentra uno instalado fuera de Program Files si ya se usó', async () => {
    const exe = await crear(join(raiz, 'otro disco', 'MT5', 'terminal64.exe'));
    await usado('x', dirname(exe), '2026-12-18');
    expect(await buscarTerminalesMt5([programas], datos)).toEqual([exe]);
  });

  it('ignora la copia liveupdate y las carpetas que no existen', async () => {
    await crear(join(programas, 'liveupdate', 'terminal64.exe'));
    expect(await buscarTerminalesMt5([programas, join(raiz, 'no existe')], datos)).toEqual([]);
  });
});
