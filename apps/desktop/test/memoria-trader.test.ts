import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoriaTrader } from '../electron/main/trader/memoria.js';

const temporales: string[] = [];

afterEach(async () => {
  await Promise.all(temporales.splice(0).map((ruta) => rm(ruta, { recursive: true, force: true })));
});

describe('memoria Trader', () => {
  it('separa la memoria por usuario y encuentra reglas relevantes', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'qh-trader-memory-'));
    temporales.push(dir);
    const ana = new MemoriaTrader(dir, 'Ana');
    const juan = new MemoriaTrader(dir, 'Juan');

    await ana.guardar('estrategia', 'Esperar ruptura y retesteo antes de entrar.', ['ruptura']);
    await juan.guardar('preferencia', 'Opera solamente durante Londres.', ['sesion']);

    expect((await ana.buscar('ruptura')).map((x) => x.contenido)).toEqual([
      'Esperar ruptura y retesteo antes de entrar.',
    ]);
    expect(await ana.buscar('Londres')).toEqual([]);
  });

  it('rechaza secretos y credenciales', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'qh-trader-memory-'));
    temporales.push(dir);
    const memoria = new MemoriaTrader(dir, 'cliente');
    await expect(memoria.guardar('diario', 'Mi API key es abc123')).rejects.toThrow(/secretos/);
  });
});
