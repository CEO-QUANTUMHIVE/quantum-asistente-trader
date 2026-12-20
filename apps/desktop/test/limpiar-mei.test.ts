import { mkdirSync, mkdtempSync, utimesSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { limpiarMeiViejas } from '../electron/main/trader/limpiar-mei.js';

describe('carpetas _MEI del puente', () => {
  it('borra solo las _MEI de más de una hora y no toca lo demás', async () => {
    const temp = mkdtempSync(join(tmpdir(), 'mei-'));
    const vieja = join(temp, '_MEI12345');
    const nueva = join(temp, '_MEI99999');
    const otra = join(temp, 'otra-cosa');
    for (const d of [vieja, nueva, otra]) {
      mkdirSync(d);
      writeFileSync(join(d, 'python.dll'), 'x'.repeat(1000));
    }
    const ahora = Date.now();
    const haceDosHoras = new Date(ahora - 2 * 3_600_000);
    utimesSync(vieja, haceDosHoras, haceDosHoras);
    utimesSync(otra, haceDosHoras, haceDosHoras);
    expect(await limpiarMeiViejas(temp, ahora)).toEqual({ borradas: 1, bytes: 1000 });
    expect(existsSync(vieja)).toBe(false);
    expect(existsSync(nueva)).toBe(true);
    expect(existsSync(otra)).toBe(true);
  });

  it('sin carpeta temporal no falla', async () => {
    expect(await limpiarMeiViejas(join(tmpdir(), 'no-existe-qh'))).toEqual({ borradas: 0, bytes: 0 });
  });
});
