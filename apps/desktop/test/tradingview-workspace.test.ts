import { describe, expect, it, vi } from 'vitest';
import {
  paneFocus,
  paneList,
  paneSetLayout,
  tabList,
  tabNew,
  watchlistAdd,
  type EvaluarWorkspace,
} from '../electron/main/trader/capacidades/workspace.js';

function respuestaJson(data: unknown): Response {
  return { ok: true, status: 200, json: async () => data } as Response;
}

describe('workspace de TradingView', () => {
  it('lista únicamente pestañas reales del gráfico y la landing', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(respuestaJson([
      { id: 'a', type: 'page', title: 'BTC', url: 'https://www.tradingview.com/chart/abc/' },
      { id: 'b', type: 'page', title: 'New tab', url: 'app://window/new-tab' },
      { id: 'c', type: 'page', title: 'Auxiliar', url: 'https://example.com/' },
    ])) as unknown as typeof fetch;

    await expect(tabList(fetchImpl)).resolves.toMatchObject({
      success: true,
      tab_count: 2,
      tabs: [
        { id: 'a', chart_id: 'abc', is_chart: true },
        { id: 'b', chart_id: null, is_chart: false },
      ],
    });
  });

  it('confirma una pestaña nueva ya abierta en el selector de layouts', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(respuestaJson([
      { id: 'landing', type: 'page', title: 'New tab', url: 'app://window/new-tab' },
    ])) as unknown as typeof fetch;

    await expect(tabNew({}, fetchImpl)).resolves.toMatchObject({
      success: true,
      verified: true,
      action: 'new_tab_opened',
      tab_count: 1,
    });
  });

  it('normaliza el estado de paneles y el nombre del layout', async () => {
    const evaluar = vi.fn().mockResolvedValue({
      layout: '4', chart_count: 4, active_index: 2, panes: [{ index: 0 }],
    }) as unknown as EvaluarWorkspace;

    await expect(paneList(evaluar)).resolves.toEqual({
      success: true,
      layout: '4',
      layout_name: '2x2 grid',
      chart_count: 4,
      active_index: 2,
      panes: [{ index: 0 }],
    });
  });

  it('cambia el layout y lo relee antes de afirmar éxito', async () => {
    const evaluar = vi.fn()
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ layout: '2v', chart_count: 2, active_index: 0, panes: [] }) as unknown as EvaluarWorkspace;

    await expect(paneSetLayout(evaluar, '1x2')).resolves.toMatchObject({
      success: true,
      verified: true,
      layout: '2v',
      chart_count: 2,
    });
    expect((evaluar as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toContain('setLayout("2v")');
  });

  it('no valida el foco si la relectura no confirma el panel activo', async () => {
    const evaluar = vi.fn()
      .mockResolvedValueOnce({ focused: 1, total: 3 })
      .mockResolvedValueOnce({ layout: '3h', chart_count: 3, active_index: 0, panes: [] }) as unknown as EvaluarWorkspace;

    await expect(paneFocus(evaluar, 1)).resolves.toMatchObject({
      success: false,
      verified: false,
      focused_index: 1,
      active_index: 0,
    });
  });

  it('agrega un símbolo y sólo confirma cuando aparece en el watchlist', async () => {
    const evaluar = vi.fn()
      .mockResolvedValueOnce({ opened: false, ready: true })
      .mockResolvedValueOnce({ found: true })
      .mockResolvedValueOnce('NASDAQ:AAPL') as unknown as EvaluarWorkspace;
    const cliente = { enviar: vi.fn().mockResolvedValue(undefined) };

    await expect(watchlistAdd(evaluar, cliente as never, 'AAPL')).resolves.toMatchObject({
      success: true,
      verified: true,
      symbol: 'AAPL',
      added_as: 'NASDAQ:AAPL',
    });
    expect(cliente.enviar).toHaveBeenCalledTimes(5);
  });
});
