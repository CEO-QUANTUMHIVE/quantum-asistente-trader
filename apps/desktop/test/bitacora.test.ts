import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { BitacoraTrader, normalizarHistorial } from '../electron/main/trader/bitacora.js';

/**
 * La bitácora cuenta días ganadores y perdedores a partir del historial real de
 * MT5. Lo que estos tests blindan es la parte que no se puede adivinar:
 *
 * - la agrupación por día y el signo de cada uno;
 * - que una operación sin cierre no le invente un resultado;
 * - que si MT5 no contesta, el error salga afuera en vez de convertirse en un
 *   "no hubo operaciones" — un fallo tapado se ve igual que un sistema sano,
 *   que es la regla que más veces costó horas en este repo.
 */

const HISTORIAL = {
  positions: [
    {
      position_id: '1', symbol: 'XAUUSD', type: 'buy',
      open_time: '2026-10-06T10:00:00', close_time: '2026-10-06T10:30:00',
      open_volume: 0.1, open_price: 4000, close_price: 4010,
      profit: 100, close_reason: 'Take profit',
    },
    {
      position_id: '2', symbol: 'XAUUSD', type: 'sell',
      open_time: '2026-10-06T11:00:00', close_time: '2026-10-06T11:20:00',
      open_volume: 0.1, open_price: 4020, close_price: 4025,
      profit: -50, close_reason: 'Stop loss',
    },
    {
      position_id: '3', symbol: 'US30', type: 'buy',
      open_time: '2026-10-07T09:00:00', close_time: '2026-10-07T09:10:00',
      profit: 25, close_reason: 'manual',
    },
    {
      position_id: '4', symbol: 'US30', type: 'buy',
      open_time: '2026-10-07T10:00:00', close_time: '2026-10-07T10:05:00',
      profit: -10, close_reason: 'Stop loss',
    },
    // El día más reciente, en pérdida: así la racha se corta ahí.
    {
      position_id: '5', symbol: 'US30', type: 'buy',
      open_time: '2026-10-08T10:00:00', close_time: '2026-10-08T10:05:00',
      profit: -40, close_reason: 'Stop loss',
    },
  ],
};

let carpeta: string;
let bitacora: BitacoraTrader;
let historialLlamado: Array<{ desde: string; hasta: string }> = [];
let fallar = false;

function crear() {
  carpeta = mkdtempSync(join(tmpdir(), 'bitacora-'));
  historialLlamado = [];
  fallar = false;
  bitacora = new BitacoraTrader(carpeta, 'usuario de prueba', async (desde, hasta) => {
    historialLlamado.push({ desde, hasta });
    if (fallar) throw new Error('MT5 no responde');
    return HISTORIAL;
  });
}

beforeEach(crear);
afterAll(() => {
  if (carpeta) rmSync(carpeta, { recursive: true, force: true });
});

describe('agrupación por día', () => {
  it('suma el profit de cada día y marca el signo', async () => {
    const resumen = await bitacora.resumen('2026-10-01', '2026-10-31');

    expect(resumen.dias.map((d) => [d.fecha, d.profit, d.operaciones])).toEqual([
      ['2026-10-06', 50, 2],
      ['2026-10-07', 15, 2],
      ['2026-10-08', -40, 1],
    ]);
    // Operaciones en positivo: la 1 (+100) y la 3 (+25). En negativo: 2, 4 y 5.
    expect(resumen.ganadoras).toBe(2);
    expect(resumen.perdedoras).toBe(3);
    expect(resumen.profit).toBe(25);
    expect(resumen.mejorDia).toBe('2026-10-06');
    expect(resumen.peorDia).toBe('2026-10-08');
  });

  it('cuenta la racha perdedora desde el día más reciente', async () => {
    const resumen = await bitacora.resumen('2026-10-01', '2026-10-31');
    expect(resumen.rachaPerdedora).toBe(1);
    expect(resumen.rachaGanadora).toBe(0);
  });

  it('cuenta la racha ganadora cuando el último día cerró en verde', async () => {
    const conVerde = new BitacoraTrader(carpeta, 'usuario de prueba', async () => ({
      positions: HISTORIAL.positions.map((p) =>
        p.position_id === '5' ? { ...p, profit: 40 } : p,
      ),
    }));
    const resumen = await conVerde.resumen('2026-10-01', '2026-10-31');
    // 08 en verde, 07 en verde (15 > 0), 06 en verde (50 > 0): tres seguidos.
    expect(resumen.rachaGanadora).toBe(3);
    expect(resumen.rachaPerdedora).toBe(0);
    // Con los tres días en verde no hay peor día: null, no un día inventado.
    expect(resumen.peorDia).toBeNull();
  });

  it('pide el historial con el rango completo de días que cubre', async () => {
    await bitacora.resumen('2026-10-01', '2026-10-31');
    expect(historialLlamado).toEqual([
      { desde: '2026-10-01T00:00:00', hasta: '2026-10-31T23:59:59' },
    ]);
  });

  it('las operaciones fuera del rango no entran al resumen', async () => {
    const resumen = await bitacora.resumen('2026-10-07', '2026-10-08');
    expect(resumen.dias.map((d) => d.fecha)).toEqual(['2026-10-07', '2026-10-08']);
    expect(resumen.operaciones).toBe(3);
  });
});

describe('normalizar el historial de MT5', () => {
  it('descarta lo que no tiene cierre, en vez de inventarle un resultado', () => {
    const operaciones = normalizarHistorial({
      positions: [
        { position_id: '9', symbol: 'XAUUSD', close_time: '2026-10-08T10:00:00', profit: 10 },
        { position_id: '10', symbol: 'XAUUSD', open_time: '2026-10-08T10:00:00', profit: 999 },
      ],
    });
    expect(operaciones).toHaveLength(1);
    expect(operaciones[0]!.positionId).toBe('9');
  });

  it('descarta la que no trae id de posición: no se le puede anotar nada', () => {
    const operaciones = normalizarHistorial({
      positions: [{ symbol: 'XAUUSD', close_time: '2026-10-08T10:00:00', profit: 10 }],
    });
    expect(operaciones).toHaveLength(0);
  });

  it('acepta la lista suelta y la forma { positions: [...] }', () => {
    const filas = [{ position_id: '1', close_time: '2026-10-08T10:00:00', profit: 5 }];
    expect(normalizarHistorial(filas)).toHaveLength(1);
    expect(normalizarHistorial({ positions: filas })).toHaveLength(1);
  });

  it('un profit ausente cuenta como cero y no rompe el agregado', () => {
    const ops = normalizarHistorial({
      positions: [{ position_id: '1', close_time: '2026-10-08T10:00:00' }],
    });
    expect(ops[0]!.profit).toBe(0);
  });
});

describe('anotaciones', () => {
  it('el detalle del día trae la anotación fusionada por positionId', async () => {
    await bitacora.anotarOperacion('3', {
      nota: 'Entré por retesteo del soporte y respeté el plan.',
      emocion: 'calmado',
      setup: 'retesteo',
      reglasVioladas: [],
    });
    const dia = await bitacora.detalleDia('2026-10-07');
    const anotada = dia.operacionesDetalle.find((o) => o.positionId === '3');

    expect(anotada?.anotacion?.nota).toContain('retesteo del soporte');
    expect(anotada?.anotacion?.emocion).toBe('calmado');
    expect(dia.operacionesDetalle.find((o) => o.positionId === '4')?.anotacion).toBeUndefined();
  });

  it('la nota del día aparece en el resumen del calendario', async () => {
    await bitacora.anotarDia('2026-10-08', 'Día de mierda: operé contra la tendencia.');
    const resumen = await bitacora.resumen('2026-10-01', '2026-10-31');
    expect(resumen.dias.find((d) => d.fecha === '2026-10-08')?.nota).toContain('contra la tendencia');
  });

  it('editar una anotación conserva la fecha de creación', async () => {
    const primera = await bitacora.anotarOperacion('1', { nota: 'primera' });
    const segunda = await bitacora.anotarOperacion('1', { nota: 'segunda' });
    expect(segunda.creadaEn).toBe(primera.creadaEn);
    expect(segunda.editadaEn).toBeTruthy();
    expect(segunda.nota).toBe('segunda');
  });

  it('no guarda contraseñas ni tokens en la bitácora', async () => {
    await expect(
      bitacora.anotarDia('2026-10-08', 'mi api key es sk-123'),
    ).rejects.toThrow(/contraseñas|secretos/);
  });

  it('rechaza una nota vacía y una fecha mal escrita', async () => {
    await expect(bitacora.anotarDia('2026-10-08', '   ')).rejects.toThrow(/vacía/);
    await expect(bitacora.detalleDia('08-10-2026')).rejects.toThrow(/AAAA-MM-DD/);
  });
});

describe('cuando algo falla, el fallo se ve', () => {
  it('si MT5 no responde, el error sale afuera y no se disfraza de día vacío', async () => {
    fallar = true;
    await expect(bitacora.resumen('2026-10-01', '2026-10-31')).rejects.toThrow('MT5 no responde');
    await expect(bitacora.detalleDia('2026-10-08')).rejects.toThrow('MT5 no responde');
  });

  it('un archivo de anotaciones corrupto no tira abajo la lectura de los números', async () => {
    await bitacora.anotarDia('2026-10-08', 'nota válida');
    writeFileSync(join(carpeta, 'usuario_de_prueba.json'), '{esto no es json', 'utf8');
    // Los números vienen de MT5: tienen que seguir siendo legibles igual.
    const resumen = await bitacora.resumen('2026-10-01', '2026-10-31');
    expect(resumen.dias).toHaveLength(3);
  });

  it('si no existe el archivo de anotaciones, arranca vacío sin error', async () => {
    const resumen = await bitacora.resumen('2026-10-01', '2026-10-31');
    expect(resumen.dias.every((d) => d.nota === undefined)).toBe(true);
  });
});

describe('el detalle de un día', () => {
  it('trae sólo esa fecha, con el detalle de cada operación', async () => {
    const dia = await bitacora.detalleDia('2026-10-07');
    expect(dia.operaciones).toBe(2);
    expect(dia.ganadoras).toBe(1);
    expect(dia.perdedoras).toBe(1);
    expect(dia.profit).toBe(15);
    expect(dia.simbolos).toEqual(['US30']);
    expect(dia.operacionesDetalle.map((o) => o.positionId)).toEqual(['3', '4']);
    expect(dia.operacionesDetalle[0]!.motivoCierre).toBe('manual');
  });

  it('un día sin operaciones devuelve lista vacía, no un error', async () => {
    const dia = await bitacora.detalleDia('2026-10-05');
    expect(dia.operaciones).toBe(0);
    expect(dia.operacionesDetalle).toEqual([]);
    expect(dia.profit).toBe(0);
  });
});

describe('archivo por usuario', () => {
  it('cada usuario tiene su propio archivo de anotaciones', async () => {
    const otro = new BitacoraTrader(carpeta, 'otro usuario', async () => HISTORIAL);
    await bitacora.anotarDia('2026-10-08', 'nota del primero');
    await otro.anotarDia('2026-10-08', 'nota del segundo');

    expect((await bitacora.leerTodo()).dias['2026-10-08']!.nota).toBe('nota del primero');
    expect((await otro.leerTodo()).dias['2026-10-08']!.nota).toBe('nota del segundo');
  });
});
