import { describe, expect, it, vi } from 'vitest';
import {
  alternarAutoplayReplay,
  avanzarReplay,
  detenerReplay,
  iniciarReplay,
  type EvaluarReplay,
} from '../electron/main/trader/capacidades/replay.js';
import {
  operacionesEstrategia,
  resultadosEstrategia,
  type EvaluarStrategyTester,
} from '../electron/main/trader/capacidades/strategy-tester.js';

const sinEspera = async () => undefined;

describe('Replay visual verificado', () => {
  it('inicia y espera que exista fecha real antes de confirmar', async () => {
    const evaluar = vi.fn()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce('ok')
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(1722470400000) as unknown as EvaluarReplay;

    await expect(iniciarReplay(evaluar, '2024-08-01', sinEspera)).resolves.toMatchObject({
      success: true,
      verified: true,
      replay_started: true,
      current_date: 1722470400000,
    });
  });

  it('no afirma avance cuando la fecha no cambia', async () => {
    const evaluar = vi.fn()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(10)
      .mockResolvedValueOnce(undefined);
    for (let i = 0; i < 12; i += 1) evaluar.mockResolvedValueOnce(10);

    await expect(avanzarReplay(evaluar as unknown as EvaluarReplay, sinEspera)).resolves.toMatchObject({
      success: false,
      verified: false,
      previous_date: 10,
      current_date: 10,
    });
  });

  it('rechaza una demora peligrosa antes de tocar CDP', async () => {
    const evaluar = vi.fn() as unknown as EvaluarReplay;
    await expect(alternarAutoplayReplay(evaluar, 777)).rejects.toThrow(/Demora inválida/);
    expect(evaluar).not.toHaveBeenCalled();
  });

  it('detiene y relee el estado', async () => {
    const evaluar = vi.fn()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(false) as unknown as EvaluarReplay;
    await expect(detenerReplay(evaluar)).resolves.toMatchObject({ success: true, verified: true, action: 'replay_stopped' });
  });
});

describe('Strategy Tester de solo lectura', () => {
  it('devuelve métricas reales del reporte ya calculado', async () => {
    const evaluar = vi.fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce('ready')
      .mockResolvedValueOnce({ metrics: { net_profit: 25, total_trades: 4 }, strategy: 'EMA', currency: 'USD', source: 'internal_api' }) as unknown as EvaluarStrategyTester;

    await expect(resultadosEstrategia(evaluar, sinEspera)).resolves.toMatchObject({
      success: true,
      ready: 'ready',
      metric_count: 2,
      strategy: 'EMA',
      metrics: { net_profit: 25, total_trades: 4 },
    });
  });

  it('limita y normaliza las operaciones sin ejecutar ninguna', async () => {
    const evaluar = vi.fn()
      .mockResolvedValueOnce(['Oculta'])
      .mockResolvedValueOnce('ready')
      .mockResolvedValueOnce({ trades: [{ id: 1, side: 'buy' }], total_orders: 7, source: 'internal_api' }) as unknown as EvaluarStrategyTester;

    await expect(operacionesEstrategia(evaluar, 500, sinEspera)).resolves.toMatchObject({
      success: true,
      trade_count: 1,
      total_orders: 7,
      unhidden_strategies: ['Oculta'],
    });
    expect((evaluar as ReturnType<typeof vi.fn>).mock.calls[2]![0]).toContain('orders.length-100');
  });
});
