import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EventosTrader } from '../electron/main/trader/eventos.js';

const temporales: string[] = [];

afterEach(async () => {
  await Promise.all(temporales.splice(0).map((ruta) => rm(ruta, { recursive: true, force: true })));
});

async function dirTemporal(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'qh-trader-eventos-'));
  temporales.push(dir);
  return dir;
}

describe('EventosTrader', () => {
  it('registra eventos en orden, uno por linea, separados por usuario', async () => {
    const dir = await dirTemporal();
    const ana = new EventosTrader(dir, 'Ana');
    const juan = new EventosTrader(dir, 'Juan');

    await ana.registrar('ACTIVO_CAMBIADO', { simbolo: 'EURUSD' });
    await ana.registrar('TIMEFRAME_CAMBIADO', { temporalidad: '15' });
    await juan.registrar('ACTIVO_CAMBIADO', { simbolo: 'BTCUSD' });

    const deAna = await ana.leerTodos();
    expect(deAna.map((e) => e.tipo)).toEqual(['ACTIVO_CAMBIADO', 'TIMEFRAME_CAMBIADO']);
    expect(deAna[0]?.datos).toEqual({ simbolo: 'EURUSD' });
    expect(deAna[0]?.cuando).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    const deJuan = await juan.leerTodos();
    expect(deJuan.map((e) => e.tipo)).toEqual(['ACTIVO_CAMBIADO']);
  });

  it('no falla al leer si todavia no se registro ningun evento', async () => {
    const dir = await dirTemporal();
    const eventos = new EventosTrader(dir, 'nadie');
    expect(await eventos.leerTodos()).toEqual([]);
  });
});
