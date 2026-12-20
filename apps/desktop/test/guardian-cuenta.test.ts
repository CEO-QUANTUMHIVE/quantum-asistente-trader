import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { GuardianCuenta } from '../electron/main/trader/guardian-cuenta.js';
import { AlmacenLimites, motivoParaFrenar } from '../electron/main/trader/limites-estrategia.js';

const ESTRATEGIA = { categoria: 'estrategia', datos: { nombre: 'Fondeo', limites: { perdidaDiariaMaxPct: 5, drawdownMaxPct: 10 } } };

function riesgo(equity: number) {
  return {
    cuenta: '77', demo: true, balance: 10_000, equity, resultadoCerradoHoy: 0, operacionesHoy: 1,
    posicionesAbiertas: 2, horaServidor: 0, diaServidor: '2026-12-19', simbolo: null, bid: null, ask: null,
    posiciones: [
      { ticket: 1, simbolo: 'US30', magico: 81000001, volumen: 1, flotante: -300 },
      { ticket: 2, simbolo: 'US30', magico: 8142026, volumen: 1, flotante: -300 },
    ],
  };
}

async function armar(equity: number) {
  const almacen = new AlmacenLimites(join(await mkdtemp(join(tmpdir(), 'guardian-')), 'l.json'));
  await almacen.activar('Fondeo');
  const puente = {
    disponible: vi.fn(async () => true),
    riesgo: vi.fn(async () => riesgo(equity)),
    cerrarPosicion: vi.fn(async (): Promise<unknown> => ({ resultado: { retcode: 10009, comment: 'done' } })),
  };
  const detenerBots = vi.fn(async () => {});
  const guardian = new GuardianCuenta({
    almacen,
    memoria: { estrategia: vi.fn(async () => ESTRATEGIA as never) },
    puente: puente as never,
    detenerBots,
  });
  return { almacen, puente, detenerBots, guardian };
}

describe('guardián de la cuenta', () => {
  it('dentro de los límites no toca nada', async () => {
    const { guardian, puente } = await armar(9_800);
    expect((await guardian.revisar()).estado).toBe('en_regla');
    expect(puente.cerrarPosicion).not.toHaveBeenCalled();
  });

  it('un cierre que el bróker rechaza no cuenta como cerrado', async () => {
    const { guardian, puente } = await armar(9_500);
    puente.cerrarPosicion.mockResolvedValue({ resultado: { retcode: 10018, comment: 'Market closed' } });
    const revision = await guardian.revisar();
    expect(revision).toMatchObject({ estado: 'frenada', cerradas: 0 });
    expect(revision.fallidas?.[0]).toContain('10018 Market closed');
    // Sigue abierta: en la pasada siguiente lo vuelve a intentar.
    await guardian.revisar();
    expect(puente.cerrarPosicion).toHaveBeenCalledTimes(4);
  });

  it('en la pérdida diaria cierra todo, frena los bots y congela el día', async () => {
    const { guardian, puente, detenerBots, almacen } = await armar(9_500);
    const revision = await guardian.revisar();
    expect(revision).toMatchObject({ estado: 'frenada', cerradas: 2 });
    expect(detenerBots).toHaveBeenCalled();
    expect(puente.cerrarPosicion).toHaveBeenCalledWith({ positionId: '1', confirmacionUsuario: true });
    expect(await almacen.congelada('77', '2026-12-19')).toMatch(/pérdida del día/);
    expect(await almacen.congelada('77', '2026-12-20')).toBeNull();
  });

  it('el drawdown congela sin vencimiento', async () => {
    const { guardian, almacen } = await armar(9_000);
    await guardian.revisar();
    expect(await almacen.congelada('77', '2027-01-05')).toMatch(/drawdown/);
  });

  it('sin pérdida diaria ni drawdown en la estrategia no hay nada que vigilar', () => {
    expect(motivoParaFrenar({ loteMaximo: 1 }, { balance: 10_000, equity: 1, resultadoCerradoHoy: 0 }, 10_000)).toBeNull();
  });
});

describe('posiciones sin protección (20/12/2026)', () => {
  it('avisa una sola vez por ticket la posición sin SL o sin TP, y no la cierra', async () => {
    const { guardian, puente } = await armar(9_800);
    const sinProteccion = vi.fn();
    (guardian as unknown as { deps: { sinProteccion: unknown } }).deps.sinProteccion = sinProteccion;
    puente.riesgo.mockImplementation(async () => {
      const r = riesgo(9_800);
      return { ...r, posiciones: [{ ...r.posiciones[0]!, sl: 0, tp: 40_100 }, { ...r.posiciones[1]!, sl: 39_900, tp: 40_100 }] };
    });
    await guardian.revisar();
    await guardian.revisar();
    expect(sinProteccion).toHaveBeenCalledOnce();
    expect(sinProteccion).toHaveBeenCalledWith({ cuenta: '77', posiciones: [{ ticket: 1, simbolo: 'US30', falta: 'stop loss' }] });
    expect(puente.cerrarPosicion).not.toHaveBeenCalled();
  });
});
