import { describe, expect, it, vi } from 'vitest';
import type { OperacionBitacora } from '../electron/main/trader/bitacora.js';
import { VigiaCierres } from '../electron/main/trader/vigia-cierres.js';

function op(positionId: string, extra: Partial<OperacionBitacora> = {}): OperacionBitacora {
  return {
    positionId,
    simbolo: 'US30.cash',
    lado: 'venta',
    volumen: 1,
    abiertaEn: '2026-12-10T16:45:00',
    cerradaEn: `2026-12-10T16:${positionId.padStart(2, '0')}:00`,
    fecha: '2026-12-10',
    precioApertura: 50380,
    precioCierre: 50370,
    profit: 5.9,
    ...extra,
  };
}

describe('VigiaCierres', () => {
  it('la primera lectura sólo aprende lo que había: no anuncia operaciones viejas', async () => {
    const avisar = vi.fn();
    const vigia = new VigiaCierres(async () => [op('1'), op('2')], avisar);
    expect(await vigia.revisar()).toEqual([]);
    expect(avisar).not.toHaveBeenCalled();
  });

  it('avisa una sola vez cada operación nueva y saltea las ya anotadas', async () => {
    let lectura = [op('1')];
    const avisar = vi.fn();
    const vigia = new VigiaCierres(async () => lectura, avisar);
    await vigia.revisar();

    lectura = [
      op('1'),
      op('3', { motivoCierre: 'Stop loss', profit: -16.6 }),
      op('2', { anotacion: { nota: 'ya la anoté', reglasVioladas: [], creadaEn: 'x' } }),
    ];
    const avisadas = await vigia.revisar();
    expect(avisadas.map((c) => c.positionId)).toEqual(['3']);
    expect(avisar).toHaveBeenCalledWith([
      {
        positionId: '3',
        simbolo: 'US30.cash',
        lado: 'venta',
        volumen: 1,
        profit: -16.6,
        motivoCierre: 'Stop loss',
        cerradaEn: '2026-12-10T16:03:00',
      },
    ]);

    expect(await vigia.revisar()).toEqual([]);
    expect(avisar).toHaveBeenCalledOnce();
  });

  it('con MT5 no disponible no aprende nada y espera a que aparezca', async () => {
    let lectura: OperacionBitacora[] | null = null;
    const avisar = vi.fn();
    const vigia = new VigiaCierres(async () => lectura, avisar);
    await vigia.revisar();
    lectura = [op('1')];
    expect(await vigia.revisar()).toEqual([]);
    lectura = [op('1'), op('2')];
    expect((await vigia.revisar()).map((c) => c.positionId)).toEqual(['2']);
  });

  it('si MT5 falla guarda el motivo y no rompe', async () => {
    const vigia = new VigiaCierres(async () => {
      throw new Error('MT5 no responde');
    }, vi.fn());
    expect(await vigia.revisar()).toEqual([]);
    expect(vigia.ultimoFallo).toBe('MT5 no responde');
  });
});
