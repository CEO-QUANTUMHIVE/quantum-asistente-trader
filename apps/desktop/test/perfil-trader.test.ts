import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PerfilTrader, copiarDatosDelNombreAnterior, nombreDelTrader } from '../electron/main/trader/perfil-trader.js';
import { nombreSeguro } from '../electron/main/trader/memoria.js';

describe('perfil del trader', () => {
  it('el perfil guardado manda; si no, QH_USUARIO y después Windows', () => {
    expect(nombreDelTrader({ nombre: 'Sergio', creadoEn: '' }, { QH_USUARIO: 'x' }, () => 'win')).toBe('Sergio');
    expect(nombreDelTrader(null, { QH_USUARIO: 'x' }, () => 'win')).toBe('x');
    expect(nombreDelTrader(null, {}, () => 'win')).toBe('win');
  });

  it('guarda y lee, y rechaza un nombre inválido', () => {
    const perfil = new PerfilTrader(join(mkdtempSync(join(tmpdir(), 'perfil-')), 'p.json'));
    expect(perfil.leer()).toBeNull();
    perfil.guardar('Hermano de Sergio');
    expect(perfil.leer()?.nombre).toBe('Hermano de Sergio');
    expect(() => perfil.guardar('x')).toThrow(/2 a 40/);
  });

  it('copia lo del nombre anterior sin pisar lo que ya tiene el nuevo', () => {
    const raiz = mkdtempSync(join(tmpdir(), 'perfil-'));
    const memoria = join(raiz, 'memoria-trader');
    mkdirSync(memoria);
    writeFileSync(join(memoria, 'usuario.json'), '["viejo"]');
    writeFileSync(join(memoria, 'otro.json'), '["ajeno"]');
    const copiados = copiarDatosDelNombreAnterior([memoria, join(raiz, 'no-existe')], 'usuario', 'Sergio', nombreSeguro);
    expect(copiados).toHaveLength(1);
    expect(readFileSync(join(memoria, 'sergio.json'), 'utf8')).toBe('["viejo"]');
    writeFileSync(join(memoria, 'usuario.json'), '["cambiado"]');
    copiarDatosDelNombreAnterior([memoria], 'usuario', 'Sergio', nombreSeguro);
    expect(readFileSync(join(memoria, 'sergio.json'), 'utf8')).toBe('["viejo"]');
  });
});
