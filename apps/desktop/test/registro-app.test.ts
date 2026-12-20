import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { escribirLinea } from '../electron/main/registro-app.js';

describe('log de la app', () => {
  it('agrega líneas con fecha y rota al pasar 5 MB', () => {
    const dir = mkdtempSync(join(tmpdir(), 'log-'));
    const archivo = join(dir, 'logs', 'app.log');
    escribirLinea(archivo, '[bots] prueba de X: cerrar MT5 4.3 s\n', new Date('2026-12-20T06:00:00Z'));
    expect(readFileSync(archivo, 'utf8')).toBe('2026-12-20T06:00:00.000Z [bots] prueba de X: cerrar MT5 4.3 s\n');
    writeFileSync(archivo, 'x'.repeat(5 * 1024 * 1024 + 1));
    escribirLinea(archivo, 'nueva');
    expect(existsSync(`${archivo}.1`)).toBe(true);
    expect(readFileSync(archivo, 'utf8')).toMatch(/nueva\n$/);
  });
});
