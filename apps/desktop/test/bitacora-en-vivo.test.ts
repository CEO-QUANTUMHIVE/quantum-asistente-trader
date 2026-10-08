import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { BitacoraTrader, normalizarHistorial } from '../electron/main/trader/bitacora.js';
import { ClaveMt5, type AlmacenCifrado } from '../electron/main/trader/clave-mt5.js';
import { Mt5Mcp } from '../electron/main/trader/mt5-mcp.js';

/**
 * La bitácora, contra el terminal abierto de verdad.
 *
 * El calendario no se prueba con datos inventados: los días ganadores y
 * perdedores salen de `get_trading_history_positions`, y este test comprueba
 * que esa llamada, en el MT5 real, devuelve un historial que se agrupa sin
 * inventar nada. Se saltea sin `MT5_MCP_TOKEN`.
 *
 *   $env:MT5_MCP_TOKEN = '<clave de MT5 -> Opciones -> MCP -> Copiar>'
 *   npx vitest run test/bitacora-en-vivo.test.ts
 */
const token = process.env['MT5_MCP_TOKEN'] ?? '';
const URL_TERMINAL = 'http://127.0.0.1:22346/mcp';

const almacen: AlmacenCifrado = {
  isEncryptionAvailable: () => true,
  encryptString: (texto) => Buffer.from(`ENC(${[...texto].reverse().join('')})`, 'utf8'),
  decryptString: (datos) => {
    const bruto = datos.toString('utf8');
    if (!bruto.startsWith('ENC(')) throw new Error('corrupto');
    return [...bruto.slice(4, -1)].reverse().join('');
  },
};

const enVivo = token ? describe : describe.skip;
let carpeta: string;

afterAll(() => {
  if (carpeta) rmSync(carpeta, { recursive: true, force: true });
});

enVivo('Bitácora de trading en vivo', () => {
  function crearBitacora(): BitacoraTrader {
    carpeta ??= mkdtempSync(join(tmpdir(), 'bitacora-vivo-'));
    const clave = new ClaveMt5(join(carpeta, 'clave.bin'), almacen);
    clave.guardar(token);
    const mcp = new Mt5Mcp(clave, URL_TERMINAL, { timeoutMs: 15000 });
    return new BitacoraTrader(carpeta, 'usuario de prueba', (desde, hasta) =>
      mcp.llamar('get_trading_history_positions', {
        datetime_from: desde,
        datetime_to: hasta,
        limit: 5000,
      }),
    );
  }

  it('lee el historial real del terminal y agrupa por día', async () => {
    const bitacora = crearBitacora();
    // Un rango generoso: este terminal ya cerró operaciones antes de hoy.
    const resumen = await bitacora.resumen('2020-01-01', '2030-12-31');

    expect(resumen.operaciones).toBeGreaterThan(0);
    expect(resumen.dias.length).toBeGreaterThan(0);

    // Cada fila tiene que tener la forma que el panel espera.
    for (const dia of resumen.dias) {
      expect(dia.fecha).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(dia.ganadoras + dia.perdedoras + dia.breakeven).toBe(dia.operaciones);
      expect(Number.isFinite(dia.profit)).toBe(true);
    }

    // El profit total del calendario es la suma de sus días: si no cierra,
    // hay días que se están perdiendo en el camino.
    const suma = resumen.dias.reduce((total, dia) => total + dia.profit, 0);
    expect(Math.abs(suma - resumen.profit)).toBeLessThan(0.01);

    // Algo para mirar con los ojos.
    console.log(
      `[bitácora en vivo] ${resumen.operaciones} operaciones · ` +
        `${resumen.dias.length} días con actividad · profit ${resumen.profit} · ` +
        `mejor ${resumen.mejorDia ?? '—'} · peor ${resumen.peorDia ?? '—'} · ` +
        `racha verde ${resumen.rachaGanadora} / roja ${resumen.rachaPerdedora}`,
    );
  });

  it('el detalle de un día trae cada operación con su motivo de cierre', async () => {
    const bitacora = crearBitacora();
    const resumen = await bitacora.resumen('2020-01-01', '2030-12-31');
    const conActividad = resumen.dias[resumen.dias.length - 1]!;

    const dia = await bitacora.detalleDia(conActividad.fecha);
    expect(dia.operaciones).toBe(conActividad.operaciones);
    expect(dia.operacionesDetalle).toHaveLength(conActividad.operaciones);
    expect(dia.operacionesDetalle.every((op) => op.positionId !== '')).toBe(true);

    const conMotivo = dia.operacionesDetalle.filter((op) => op.motivoCierre).length;
    console.log(
      `[bitácora en vivo] ${conActividad.fecha}: ${dia.operacionesDetalle.length} operaciones, ` +
        `${conMotivo} con motivo de cierre`,
    );
  });

  it('una anotación sobrevive a la vuelta al disco y se fusiona por positionId', async () => {
    const bitacora = crearBitacora();
    const resumen = await bitacora.resumen('2020-01-01', '2030-12-31');
    const ultima = resumen.dias[resumen.dias.length - 1]!;
    const operacion = ultima.operaciones > 0 ? ultima : resumen.dias[0]!;

    const detalle = await bitacora.detalleDia(operacion.fecha);
    const objetivo = detalle.operacionesDetalle[0]!;

    await bitacora.anotarOperacion(objetivo.positionId, {
      nota: 'Prueba en vivo: entré por plan y salí en el objetivo.',
      emocion: 'calmado',
      setup: 'retesteo',
      reglasVioladas: [],
    });

    const releido = await bitacora.detalleDia(operacion.fecha);
    const anotada = releido.operacionesDetalle.find((o) => o.positionId === objetivo.positionId);
    expect(anotada?.anotacion?.nota).toContain('Prueba en vivo');
    expect(anotada?.anotacion?.emocion).toBe('calmado');
    // Las demás siguen sin anotación: la anotación va donde tiene que ir.
    expect(
      releido.operacionesDetalle.filter((o) => o.anotacion).length,
    ).toBe(1);
  });

  it('el historial sin normalizar no es el que se muestra', () => {
    // Garantía de que lo que pintó el panel salió de normalizarHistorial, no
    // del JSON crudo del terminal (que trae snake_case y campos de más).
    const bruto = {
      positions: [
        { position_id: '77', symbol: 'XAUUSD', type: 'buy', close_time: '2026-10-08T12:00:00', profit: 12.5 },
      ],
    };
    const [op] = normalizarHistorial(bruto);
    expect(op).toMatchObject({ positionId: '77', simbolo: 'XAUUSD', lado: 'compra', profit: 12.5 });
    expect((op as unknown as Record<string, unknown>)['position_id']).toBeUndefined();
  });
});
