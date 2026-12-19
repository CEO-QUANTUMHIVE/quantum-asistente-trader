import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { incluirLocales, instrumentar, magicoDe } from '../electron/main/trader/instrumentar-ea.js';
import { parametrosDe } from '../electron/main/trader/bots-mt5.js';

const EA = [
  '// void OnTimer() no es una funcion: esta en un comentario',
  'input group "Riesgo"',
  'input double InpRiesgoPct = 0.5;  // por operacion',
  'input ENUM_MA_METHOD InpMetodo = MODE_EMA;',
  'input long InpMagic = 123;',
  'int OnInit() { return(INIT_SUCCEEDED); }',
  'void OnTick() {}',
].join('\n');

describe('instrumentar un EA de afuera', () => {
  it('conserva la estrategia y agrega una sola vez cada función', () => {
    const codigo = instrumentar(EA, 'Mio');
    expect(codigo).toContain('int EaOriginal_OnInit() {');
    expect(codigo.match(/^int OnInit\(/gm)).toHaveLength(1);
    expect(codigo).toContain('resultado = EaOriginal_OnInit();');
    expect(codigo).not.toContain('EaOriginal_OnDeinit(reason)');
    expect(codigo).toContain('"QuantumTrader\\\\Mio"');
    expect(codigo).toContain('if(InpMetodo != (MODE_EMA))');
    expect(magicoDe(codigo)).toBe(123);
  });

  it('un enum no va al .set, que MT5 leería como cero', () => {
    expect(parametrosDe(instrumentar(EA, 'Mio'))).toEqual({
      InpRiesgoPct: '0.5', InpMagic: '123', InpCuenta: '0', InpSoloDemo: 'true',
    });
  });

  it.each([
    ['una DLL', `#import "user32.dll"\n${EA}`, /DLL/],
    ['OnTimer propio', `${EA}\nvoid OnTimer() {}`, /OnTimer/],
    ['sin número mágico', EA.replace('InpMagic', 'InpOtro'), /mágico/],
    ['un indicador', EA.replace('OnTick', 'OnCalculate'), /no es un EA/],
  ])('rechaza %s', (_caso, codigo, motivo) => {
    expect(() => instrumentar(codigo, 'Mio')).toThrow(motivo);
  });

  it('mete los .mqh de la misma carpeta y avisa si falta uno', async () => {
    const carpeta = mkdtempSync(join(tmpdir(), 'ea-'));
    writeFileSync(join(carpeta, 'Comun.mqh'), 'int ayuda() { return(1); }');
    writeFileSync(join(carpeta, 'A.mq5'), `#include <Trade/Trade.mqh>\n#include "Comun.mqh"\n${EA}`);
    const codigo = await incluirLocales(join(carpeta, 'A.mq5'));
    expect(codigo).toContain('int ayuda()');
    expect(codigo).toContain('#include <Trade/Trade.mqh>');
    expect(codigo).not.toContain('"Comun.mqh"');
    writeFileSync(join(carpeta, 'B.mq5'), '#include "Falta.mqh"');
    await expect(incluirLocales(join(carpeta, 'B.mq5'))).rejects.toThrow(/Falta\.mqh/);
    writeFileSync(join(carpeta, 'C.mq5'), '#include "../x.mqh"');
    await expect(incluirLocales(join(carpeta, 'C.mq5'))).rejects.toThrow(/otra carpeta/);
    rmSync(carpeta, { recursive: true, force: true });
  });
});
