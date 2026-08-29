import { expect, test, describe, vi } from 'vitest';
import {
  agregarIndicador,
  configurarIndicador,
  eliminarIndicador,
  alternarIndicador
} from '../electron/main/trader/capacidades/indicadores.js';
import {
  leerLineasPine,
  leerEtiquetasPine,
  leerTablasPine,
  leerBoxesPine
} from '../electron/main/trader/capacidades/pine-graficos.js';

describe('Capacidades de Indicadores y Gráficos Pine', () => {
  test('agregarIndicador evalúa script', async () => {
    const mockEval = vi.fn().mockResolvedValue({ success: true, entity_id: 'test-id' });
    const res = await agregarIndicador(mockEval, 'Sessions');
    expect(mockEval).toHaveBeenCalled();
    expect(res).toEqual({ success: true, entity_id: 'test-id' });
  });

  test('configurarIndicador evalúa script de overrides', async () => {
    const mockEval = vi.fn().mockResolvedValue({ success: true, aplicados: { len: 20 } });
    const res = await configurarIndicador(mockEval, 'test-id', { len: 20 });
    expect(mockEval).toHaveBeenCalled();
  });

  test('eliminarIndicador lanza script en cliente', async () => {
    const mockEval = vi.fn().mockResolvedValue({ success: true, verificado: true });
    const res = await eliminarIndicador(mockEval, 'test-id');
    expect(mockEval).toHaveBeenCalled();
  });

  test('alternarIndicador', async () => {
    const mockEval = vi.fn().mockResolvedValue({ success: true, visible: true });
    const res = await alternarIndicador(mockEval, 'test-id', true);
    expect(mockEval).toHaveBeenCalled();
  });

  test('leerLineasPine', async () => {
    const mockEval = vi.fn().mockResolvedValue([]);
    await leerLineasPine(mockEval, 'MBB', true);
    expect(mockEval).toHaveBeenCalled();
  });

  test('leerEtiquetasPine', async () => {
    const mockEval = vi.fn().mockResolvedValue([]);
    await leerEtiquetasPine(mockEval, 'Sessions');
    expect(mockEval).toHaveBeenCalled();
  });

  test('leerTablasPine', async () => {
    const mockEval = vi.fn().mockResolvedValue([]);
    await leerTablasPine(mockEval, 'Tokyo');
    expect(mockEval).toHaveBeenCalled();
  });

  test('leerBoxesPine', async () => {
    const mockEval = vi.fn().mockResolvedValue([]);
    await leerBoxesPine(mockEval, 'Bollinger Bands', true);
    expect(mockEval).toHaveBeenCalled();
  });
});
