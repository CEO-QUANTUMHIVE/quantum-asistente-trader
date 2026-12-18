import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorValidacion } from '../electron/main/errores-rpc.js';
import { BitacoraTrader, type OperacionBitacora } from '../electron/main/trader/bitacora.js';
import {
  detectarPatrones,
  emocionDe,
  estadisticaPorEmocion,
  juntarEmociones,
  validarCheckin,
  validarEmocion,
} from '../electron/main/trader/psicotrading.js';

/**
 * Psicotrading: lo que blindan estos tests es que un patrón aparezca cuando
 * pasó y **no** aparezca cuando no pasó. Un detector que marca todo es tan
 * inútil como uno que no marca nada, y de los dos el que marca de más es el
 * que hace daño: le dice a alguien que opera por revancha sin que sea cierto.
 */

let siguienteId = 1;
function op(campos: Partial<OperacionBitacora> & { abiertaEn: string; cerradaEn: string; profit: number }): OperacionBitacora {
  return {
    positionId: String(siguienteId++),
    simbolo: 'EURUSD',
    lado: 'compra',
    volumen: 0.1,
    fecha: campos.cerradaEn.slice(0, 10),
    precioApertura: 1.1,
    precioCierre: 1.1,
    ...campos,
  };
}

beforeEach(() => {
  siguienteId = 1;
});

describe('emociones', () => {
  it('reconoce la lista, sinónimos y acentos', () => {
    expect(emocionDe('Frustración')).toBe('frustracion');
    expect(emocionDe('calmado')).toBe('calma');
    expect(emocionDe('revancha')).toBe('venganza');
    expect(emocionDe('re manija')).toBeUndefined();
    expect(emocionDe('')).toBeUndefined();
  });

  it('valida intensidad y momento, y dice qué valores existen', () => {
    expect(validarEmocion('miedo', 4, 'antes')).toEqual({ emocion: 'miedo', intensidad: 4, momento: 'antes' });
    expect(validarEmocion('miedo')).toEqual({ emocion: 'miedo', momento: 'durante' });
    expect(() => validarEmocion('miedo', 7)).toThrow(/1 a 5/);
    expect(() => validarEmocion('miedo', 2.5)).toThrow(/1 a 5/);
    expect(() => validarEmocion('miedo', 3, 'mañana')).toThrow(/antes, durante, despues/);
    expect(() => validarEmocion('re manija')).toThrow(/calma, confianza/);
  });

  it('una emoción nueva del mismo momento reemplaza a la vieja; las otras quedan', () => {
    const juntas = juntarEmociones(
      [
        { emocion: 'calma', momento: 'antes' },
        { emocion: 'miedo', momento: 'durante', intensidad: 2 },
      ],
      [{ emocion: 'ansiedad', momento: 'durante', intensidad: 4 }],
    );
    expect(juntas).toEqual([
      { emocion: 'calma', momento: 'antes' },
      { emocion: 'ansiedad', momento: 'durante', intensidad: 4 },
    ]);
  });

  it('el check-in exige momento e intensidad', () => {
    const ahora = '2026-12-18T10:00:00.000Z';
    expect(validarCheckin({ momento: 'inicio', emocion: 'ansioso', intensidad: 3, energia: 2 }, ahora)).toEqual({
      momento: 'inicio',
      emocion: 'ansiedad',
      intensidad: 3,
      energia: 2,
      creadoEn: ahora,
    });
    expect(() => validarCheckin({ momento: 'durante', emocion: 'calma', intensidad: 3 }, ahora)).toThrow(/inicio/);
    expect(() => validarCheckin({ momento: 'inicio', emocion: 'calma' }, ahora)).toThrow(/intensidad/);
  });
});

describe('patrones', () => {
  it('sube el lote y vuelve a entrar enseguida después de perder', () => {
    const perdida = op({ abiertaEn: '2026-12-01T10:00:00', cerradaEn: '2026-12-01T10:20:00', profit: -50 });
    const revancha = op({ abiertaEn: '2026-12-01T10:25:00', cerradaEn: '2026-12-01T10:40:00', profit: 30, volumen: 0.3 });
    const patrones = detectarPatrones([revancha, perdida]);
    const tipos = Object.fromEntries(patrones.map((p) => [p.tipo, p]));

    expect(tipos['lote_tras_perdida']?.operaciones).toEqual([revancha.positionId]);
    expect(tipos['revancha']?.operaciones).toEqual([revancha.positionId]);
    expect(tipos['revancha']?.profit).toBe(30);
  });

  it('no marca nada si la pérdida fue hace rato, con el mismo lote y el mismo símbolo', () => {
    const perdida = op({ abiertaEn: '2026-12-01T10:00:00', cerradaEn: '2026-12-01T10:20:00', profit: -50 });
    const tranquila = op({ abiertaEn: '2026-12-01T13:00:00', cerradaEn: '2026-12-01T13:30:00', profit: 20 });
    expect(detectarPatrones([perdida, tranquila])).toEqual([]);
  });

  it('después de una ganadora, subir el lote no es "tras pérdida"', () => {
    const ganadora = op({ abiertaEn: '2026-12-01T10:00:00', cerradaEn: '2026-12-01T10:20:00', profit: 50 });
    const grande = op({ abiertaEn: '2026-12-01T10:21:00', cerradaEn: '2026-12-01T10:40:00', profit: -10, volumen: 1 });
    expect(detectarPatrones([ganadora, grande]).map((p) => p.tipo)).toEqual([]);
  });

  it('una operación abierta mientras la perdedora seguía abierta no cuenta como reacción', () => {
    const perdida = op({ abiertaEn: '2026-12-01T10:00:00', cerradaEn: '2026-12-01T11:00:00', profit: -50 });
    const paralela = op({ abiertaEn: '2026-12-01T10:30:00', cerradaEn: '2026-12-01T10:45:00', profit: 5, volumen: 1, simbolo: 'XAUUSD' });
    expect(detectarPatrones([perdida, paralela])).toEqual([]);
  });

  it('salta de símbolo dentro de la hora de una pérdida', () => {
    const perdida = op({ abiertaEn: '2026-12-01T10:00:00', cerradaEn: '2026-12-01T10:20:00', profit: -50 });
    const salto = op({ abiertaEn: '2026-12-01T10:50:00', cerradaEn: '2026-12-01T11:00:00', profit: -5, simbolo: 'XAUUSD' });
    const patrones = detectarPatrones([perdida, salto]);
    expect(patrones.map((p) => p.tipo)).toEqual(['cambio_simbolo_tras_perdida']);
  });

  it('cuenta rachas de 3 pérdidas y lista la más larga', () => {
    const horas = ['09', '10', '11', '12', '13', '14', '15', '16'];
    const resultados = [-1, -1, -1, 5, -1, -1, -1, -1];
    const ops = resultados.map((profit, i) =>
      op({ abiertaEn: `2026-12-02T${horas[i]}:00:00`, cerradaEn: `2026-12-02T${horas[i]}:30:00`, profit }),
    );
    const racha = detectarPatrones(ops).find((p) => p.tipo === 'racha_perdedora');
    expect(racha?.veces).toBe(2);
    expect(racha?.operaciones).toEqual(['5', '6', '7', '8']);
    expect(racha?.profit).toBe(-4);
  });

  it('fuera de horario sólo con horario, y entiende horarios que cruzan medianoche', () => {
    const tarde = op({ abiertaEn: '2026-12-03T22:30:00', cerradaEn: '2026-12-03T22:45:00', profit: 1 });
    const manana = op({ abiertaEn: '2026-12-04T09:30:00', cerradaEn: '2026-12-04T09:45:00', profit: 1 });
    expect(detectarPatrones([tarde, manana])).toEqual([]);
    expect(
      detectarPatrones([tarde, manana], { horario: { desde: '08:00', hasta: '17:00' } }).find((p) => p.tipo === 'fuera_de_horario')
        ?.operaciones,
    ).toEqual([tarde.positionId]);
    expect(
      detectarPatrones([tarde, manana], { horario: { desde: '22:00', hasta: '02:00' } }).find((p) => p.tipo === 'fuera_de_horario')
        ?.operaciones,
    ).toEqual([manana.positionId]);
    expect(() => detectarPatrones([tarde], { horario: { desde: '25:00', hasta: '02:00' } })).toThrow(/HH:MM/);
  });

  it('ganadora cortada: cerró antes del TP que tenía, en compra y en venta', () => {
    const compraCortada = op({ abiertaEn: '2026-12-05T10:00:00', cerradaEn: '2026-12-05T10:10:00', profit: 5, precioCierre: 1.105, takeProfit: 1.11 });
    const compraEnTp = op({ abiertaEn: '2026-12-05T11:00:00', cerradaEn: '2026-12-05T11:10:00', profit: 10, precioCierre: 1.11, takeProfit: 1.11 });
    const ventaCortada = op({ abiertaEn: '2026-12-05T12:00:00', cerradaEn: '2026-12-05T12:10:00', profit: 5, lado: 'venta', precioCierre: 1.095, takeProfit: 1.09 });
    const sinTp = op({ abiertaEn: '2026-12-05T13:00:00', cerradaEn: '2026-12-05T13:10:00', profit: 5 });
    const cortadas = detectarPatrones([compraCortada, compraEnTp, ventaCortada, sinTp]).find((p) => p.tipo === 'ganadoras_cortadas');
    expect(cortadas?.operaciones).toEqual([compraCortada.positionId, ventaCortada.positionId]);
  });
});

describe('estadística por emoción', () => {
  it('cruza emoción con resultado y cuenta el texto libre viejo si se reconoce', () => {
    const base = { creadaEn: '2026-12-01T00:00:00Z', reglasVioladas: [] as string[] };
    const ops: OperacionBitacora[] = [
      { ...op({ abiertaEn: '2026-12-01T10:00:00', cerradaEn: '2026-12-01T10:10:00', profit: -20 }), anotacion: { ...base, nota: '', emociones: [{ emocion: 'venganza', momento: 'antes', intensidad: 4 }] } },
      { ...op({ abiertaEn: '2026-12-01T11:00:00', cerradaEn: '2026-12-01T11:10:00', profit: -10 }), anotacion: { ...base, nota: 'x', emocion: 'revancha' } },
      { ...op({ abiertaEn: '2026-12-01T12:00:00', cerradaEn: '2026-12-01T12:10:00', profit: 15 }), anotacion: { ...base, nota: 'x', emocion: 'tranquilo', emociones: [{ emocion: 'calma', momento: 'antes', intensidad: 2 }, { emocion: 'calma', momento: 'despues', intensidad: 4 }] } },
      { ...op({ abiertaEn: '2026-12-01T13:00:00', cerradaEn: '2026-12-01T13:10:00', profit: 99 }), anotacion: { ...base, nota: 'x', emocion: 're manija' } },
      op({ abiertaEn: '2026-12-01T14:00:00', cerradaEn: '2026-12-01T14:10:00', profit: 50 }),
    ];
    expect(estadisticaPorEmocion(ops)).toEqual([
      { emocion: 'venganza', operaciones: 2, ganadoras: 0, perdedoras: 2, profit: -30, tasaAcierto: 0, intensidadMedia: 4 },
      { emocion: 'calma', operaciones: 1, ganadoras: 1, perdedoras: 0, profit: 15, tasaAcierto: 100, intensidadMedia: 3 },
    ]);
  });
});

describe('BitacoraTrader con psicotrading', () => {
  const HISTORIAL = {
    positions: [
      { position_id: '1', symbol: 'XAUUSD', type: 'buy', open_time: '2026-12-01T10:00:00', close_time: '2026-12-01T10:20:00', open_volume: 0.1, open_price: 4000, close_price: 3990, profit: -100 },
      { position_id: '2', symbol: 'XAUUSD', type: 'buy', open_time: '2026-12-01T10:22:00', close_time: '2026-12-01T10:40:00', open_volume: 0.5, open_price: 3990, close_price: 3985, profit: -250 },
    ],
  };
  let carpeta: string;
  let bitacora: BitacoraTrader;
  let fallar: boolean;

  beforeEach(() => {
    carpeta = mkdtempSync(join(tmpdir(), 'psicotrading-'));
    fallar = false;
    bitacora = new BitacoraTrader(carpeta, 'prueba', async () => {
      if (fallar) throw new Error('MT5 no responde');
      return HISTORIAL;
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    rmSync(carpeta, { recursive: true, force: true });
  });

  it('anotar sólo la emoción conserva la nota, el setup y las reglas', async () => {
    await bitacora.anotarOperacion('2', { nota: 'Entré a recuperar.', setup: 'ninguno', reglasVioladas: ['sin setup'] });
    const anotada = await bitacora.anotarOperacion('2', { emociones: [validarEmocion('venganza', 5, 'antes')] });
    expect(anotada.nota).toBe('Entré a recuperar.');
    expect(anotada.setup).toBe('ninguno');
    expect(anotada.reglasVioladas).toEqual(['sin setup']);
    expect(anotada.emociones).toEqual([{ emocion: 'venganza', intensidad: 5, momento: 'antes' }]);
  });

  it('sin nota, sin nota anterior y sin emociones sigue siendo un error', async () => {
    await expect(bitacora.anotarOperacion('1', {})).rejects.toThrow(/vacía/);
  });

  it('el check-in se guarda y anotar el día después no lo borra', async () => {
    await bitacora.registrarCheckin('2026-12-01', { momento: 'inicio', emocion: 'ansiedad', intensidad: 4, energia: 2 });
    await bitacora.anotarDia('2026-12-01', { errores: ['entré a recuperar'] });
    const lectura = await bitacora.psicologia('2026-12-01', '2026-12-01');
    expect(lectura.checkins).toMatchObject([{ fecha: '2026-12-01', momento: 'inicio', emocion: 'ansiedad', intensidad: 4, energia: 2 }]);
  });

  it('la lectura trae patrones, emociones, advertencias y límites', async () => {
    await bitacora.anotarOperacion('2', { emociones: [validarEmocion('venganza', 5, 'antes')] });
    const lectura = await bitacora.psicologia('2026-12-01', '2026-12-01');

    expect(lectura.operaciones).toBe(2);
    expect(lectura.conEmocion).toBe(1);
    expect(lectura.patrones.map((p) => p.tipo).sort()).toEqual(['lote_tras_perdida', 'revancha']);
    expect(lectura.emociones).toEqual([
      { emocion: 'venganza', operaciones: 1, ganadoras: 0, perdedoras: 1, profit: -250, tasaAcierto: 0, intensidadMedia: 5 },
    ]);
    expect(lectura.advertencias.join(' ')).toMatch(/casualidad/);
    expect(lectura.limites.join(' ')).toMatch(/stop loss no se detecta/);
    expect(lectura.desactualizado).toBeUndefined();
  });

  it('con MT5 caído y nada guardado, el error sale tal cual: nunca "sin patrones"', async () => {
    fallar = true;
    await expect(bitacora.psicologia('2026-12-01', '2026-12-01')).rejects.toThrow(/MT5 no responde/);
  });

  it('con MT5 caído y diario guardado, lee lo guardado y lo dice', async () => {
    await bitacora.psicologia('2026-12-01', '2026-12-01');
    fallar = true;
    const lectura = await bitacora.psicologia('2026-12-01', '2026-12-01');
    expect(lectura.desactualizado).toBe(true);
    expect(lectura.motivoLectura).toMatch(/MT5 no responde/);
    expect(lectura.patrones.length).toBe(2);
  });
});

describe('ServicioTrader: psicotrading', () => {
  async function armar() {
    vi.doMock('electron', () => ({ dialog: { showMessageBox: vi.fn() } }));
    const { ServicioTrader } = await import('../electron/main/trader/servicio.js');
    const carpeta = mkdtempSync(join(tmpdir(), 'psicotrading-servicio-'));
    const bitacora = new BitacoraTrader(carpeta, 'prueba', async () => ({ positions: [] }));
    const servicio = new ServicioTrader(
      {} as never, {} as never, 'paper', undefined, undefined, undefined, undefined, undefined, bitacora,
    );
    return { servicio, bitacora, carpeta };
  }

  it('un check-in mal armado es VALIDATION_ERROR, no una falla de MT5', async () => {
    const { servicio, carpeta } = await armar();
    await expect(servicio.psicotradingCheckin({ momento: 'inicio', emocion: 'calma', intensidad: 9 })).rejects.toBeInstanceOf(ErrorValidacion);
    rmSync(carpeta, { recursive: true, force: true });
  });

  it('intensidad con una emoción fuera de la lista no se pierde en silencio', async () => {
    const { servicio, carpeta } = await armar();
    await expect(
      servicio.bitacoraAnotar({ positionId: '7', nota: 'x', emocion: 're manija', intensidad: 3 }),
    ).rejects.toBeInstanceOf(ErrorValidacion);
    rmSync(carpeta, { recursive: true, force: true });
  });

  it('una emoción de la lista se guarda también con forma', async () => {
    const { servicio, bitacora, carpeta } = await armar();
    await servicio.bitacoraAnotar({ positionId: '7', emocion: 'Frustración', intensidad: 4, momento: 'despues' });
    const guardado = await bitacora.leerTodo();
    expect(guardado.operaciones['7']).toMatchObject({
      emocion: 'Frustración',
      emociones: [{ emocion: 'frustracion', intensidad: 4, momento: 'despues' }],
    });
    rmSync(carpeta, { recursive: true, force: true });
  });

  it('el horario va completo y en HH:MM', async () => {
    const { servicio, carpeta } = await armar();
    await expect(servicio.psicotradingLeer({ horarioDesde: '08:00' })).rejects.toBeInstanceOf(ErrorValidacion);
    await expect(servicio.psicotradingLeer({ horarioDesde: '8', horarioHasta: '17:00' })).rejects.toBeInstanceOf(ErrorValidacion);
    const lectura = (await servicio.psicotradingLeer({ horarioDesde: '08:00', horarioHasta: '17:00', dias: 7 })) as {
      operaciones: number;
    };
    expect(lectura.operaciones).toBe(0);
    rmSync(carpeta, { recursive: true, force: true });
  });
});
