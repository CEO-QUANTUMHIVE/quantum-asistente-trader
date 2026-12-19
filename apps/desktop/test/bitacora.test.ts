import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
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
    await bitacora.anotarDia('2026-10-08', { nota: 'Día de mierda: operé contra la tendencia.' });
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
      bitacora.anotarDia('2026-10-08', { nota: 'mi api key es sk-123' }),
    ).rejects.toThrow(/contraseñas|secretos/);
    await expect(
      bitacora.anotarDia('2026-10-08', { psicologia: 'mi token es abc123' }),
    ).rejects.toThrow(/contraseñas|secretos/);
  });

  it('rechaza anotar nada, y una fecha mal escrita', async () => {
    await expect(bitacora.anotarDia('2026-10-08', {})).rejects.toThrow(/nada que anotar/);
    await expect(bitacora.anotarDia('2026-10-08', { nota: '   ' })).rejects.toThrow(/nada que anotar/);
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
    await bitacora.anotarDia('2026-10-08', { nota: 'nota válida' });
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

/**
 * Un diario tiene que servir aunque MT5 esté cerrado.
 *
 * Lo que se blindacá acá es el truco fácil de caer: mostrar la última foto
 * como si fuera de hoy. Por eso la foto sólo se devuelve con su sello
 * (`desactualizado`, `momentoLectura`, `motivoLectura`), sólo se guarda cuando
 * la lectura salió bien, y nunca tapa el error cuando no hay foto que mostrar.
 *
 * Lo escrito, en cambio, no depende de MT5: vive en esta máquina y se
 * superpone sobre la foto con lo que haya más nuevo.
 */
describe('el diario guardado (se lee y se actualiza sin depender del terminal)', () => {
  it('con MT5 caído devuelve lo guardado, marcado y con la fecha a la vista', async () => {
    await bitacora.resumen('2026-10-01', '2026-10-31'); // la sincronización buena
    fallar = true;

    const guardado = await bitacora.resumen('2026-10-01', '2026-10-31');

    expect(guardado.desactualizado).toBe(true);
    expect(guardado.motivoLectura).toBe('MT5 no responde');
    expect(guardado.momentoLectura).toBeTruthy();
    // Los números son los del diario guardado, no cero y no un calendario en blanco.
    expect(guardado.profit).toBe(25);
    expect(guardado.dias).toHaveLength(3);
    expect(guardado.erroresRecurrentes).toEqual([]);
  });

  it('sin nada guardado el error sale afuera: diario no hay', async () => {
    fallar = true;
    await expect(bitacora.resumen('2026-10-01', '2026-10-31')).rejects.toThrow('MT5 no responde');
    // Tampoco se guarda un diario de una lectura que nunca salió bien.
    expect((await bitacora.leerTodo()).espejos).toBeUndefined();
  });

  it('vuelve a ser lectura fresca en cuanto MT5 contesta', async () => {
    await bitacora.resumen('2026-10-01', '2026-10-31');
    fallar = true;
    expect((await bitacora.resumen('2026-10-01', '2026-10-31')).desactualizado).toBe(true);

    fallar = false;
    const fresco = await bitacora.resumen('2026-10-01', '2026-10-31');
    expect(fresco.desactualizado).toBeUndefined();
    expect(fresco.motivoLectura).toBeUndefined();
    // El sello siempre está: es lo que permite saber de cuándo es lo que se mira.
    expect(fresco.momentoLectura).toBeTruthy();
  });

  it('acumula entre lecturas: si MT5 recorta el historial, el diario no pierde días', async () => {
    await bitacora.resumen('2026-10-01', '2026-10-31'); // vio los 5 cierres

    // Así llega a pasar cuando el terminal devuelve menos historial que antes.
    const recortado = new BitacoraTrader(carpeta, 'usuario de prueba', async () => ({
      positions: [HISTORIAL.positions[4]!],
    }));
    const resumen = await recortado.resumen('2026-10-01', '2026-10-31');
    expect(resumen.dias.map((d) => d.fecha)).toEqual(['2026-10-06', '2026-10-07', '2026-10-08']);
    expect(resumen.profit).toBe(25);

    // Y con el terminal caído, los tres siguen ahí.
    const caido = new BitacoraTrader(carpeta, 'usuario de prueba', async () => {
      throw new Error('MT5 no responde');
    });
    const guardado = await caido.resumen('2026-10-01', '2026-10-31');
    expect(guardado.desactualizado).toBe(true);
    expect(guardado.dias.map((d) => d.fecha)).toEqual(['2026-10-06', '2026-10-07', '2026-10-08']);
  });

  it('lo que se anota con MT5 caído aparece igual: lo escrito no es del terminal', async () => {
    await bitacora.resumen('2026-10-01', '2026-10-31');
    fallar = true;
    await bitacora.anotarDia('2026-10-08', {
      psicologia: 'Anotado con MetaTrader cerrado.',
      errores: ['Entré sin confirmación'],
    });

    const guardado = await bitacora.resumen('2026-10-01', '2026-10-31');

    expect(guardado.desactualizado).toBe(true);
    expect(guardado.dias.find((d) => d.fecha === '2026-10-08')?.psicologia).toContain('MetaTrader cerrado');
    // Hasta los agregados se recalculan: el patrón tiene que verse aunque el
    // profit venga del diario guardado.
    expect(guardado.erroresRecurrentes[0]).toMatchObject({ error: 'Entré sin confirmación', dias: 1 });
    expect(guardado.diasMalos.map((d) => d.fecha)).toEqual(['2026-10-08']);
  });

  it('anotar no borra el diario guardado', async () => {
    await bitacora.resumen('2026-10-01', '2026-10-31');
    await bitacora.anotarDia('2026-10-08', { nota: 'esto no debería tirar el diario' });

    const datos = await bitacora.leerTodo();
    const espejo = datos.espejos![datos.cuentaActiva!]!;
    expect(Object.values(espejo.operaciones)).toHaveLength(5);
  });

  it('el detalle de un día se sirve del diario guardado, con sus operaciones de a una', async () => {
    await bitacora.resumen('2026-10-01', '2026-10-31');
    fallar = true;

    const detalle = await bitacora.detalleDia('2026-10-07');

    expect(detalle.desactualizado).toBe(true);
    expect(detalle.profit).toBe(15);
    expect(detalle.operacionesDetalle.map((o) => o.positionId)).toEqual(['3', '4']);
    expect(detalle.momentoLectura).toBeTruthy();
  });

  it('un día que nunca se sincronizó, con MT5 caído, no se contesta de yapa', async () => {
    await bitacora.resumen('2026-10-01', '2026-10-31'); // sólo cubre octubre
    fallar = true;

    await expect(bitacora.detalleDia('2026-09-15')).rejects.toThrow(/todavía no estaba en el diario/);
  });

  it('devuelve el saldo de la cuenta: es la base del % del calendario', async () => {
    const conSaldo = new BitacoraTrader(
      carpeta,
      'usuario de prueba',
      async () => HISTORIAL,
      async () => ({ login: '12345', balance: 5000, currency: 'USD' }),
    );

    const fresco = await conSaldo.resumen('2026-10-01', '2026-10-31');
    expect(fresco.balance).toBe(5000);
    expect(fresco.moneda).toBe('USD');

    // El saldo no depende de que el terminal conteste ahora: viene guardado.
    fallar = true;
    const guardado = await conSaldo.resumen('2026-10-01', '2026-10-31');
    expect(guardado.balance).toBe(5000);
  });

  it('cada cuenta tiene su diario: no se mezclan los profits de dos cuentas', async () => {
    let cuenta = 'demo-1';
    let historialActivo: unknown = HISTORIAL;
    const conCuentas = new BitacoraTrader(
      carpeta,
      'usuario de prueba',
      async () => historialActivo,
      async () => ({ login: cuenta, balance: 5000 }),
    );

    const demo = await conCuentas.resumen('2026-10-01', '2026-10-31');
    expect(demo.dias).toHaveLength(3);

    // Otra cuenta, con otro historial: tiene que arrancar su diario aparte.
    cuenta = 'real-2';
    historialActivo = { positions: [HISTORIAL.positions[4]!] };
    const real = await conCuentas.resumen('2026-10-01', '2026-10-31');
    expect(real.dias.map((d) => d.fecha)).toEqual(['2026-10-08']);
    expect(real.profit).toBe(-40);

    // Al volver a la primera, su diario sigue intacto y sin nada de la otra.
    cuenta = 'demo-1';
    historialActivo = HISTORIAL;
    const deVuelta = await conCuentas.resumen('2026-10-01', '2026-10-31');
    expect(deVuelta.dias).toHaveLength(3);
    expect(deVuelta.profit).toBe(25);
  });
});

describe('archivo por usuario', () => {
  it('cada usuario tiene su propio archivo de anotaciones', async () => {
    const otro = new BitacoraTrader(carpeta, 'otro usuario', async () => HISTORIAL);
    await bitacora.anotarDia('2026-10-08', { nota: 'nota del primero' });
    await otro.anotarDia('2026-10-08', { nota: 'nota del segundo' });

    expect((await bitacora.leerTodo()).dias['2026-10-08']!.nota).toBe('nota del primero');
    expect((await otro.leerTodo()).dias['2026-10-08']!.nota).toBe('nota del segundo');
  });
});

/**
 * La psicología del día y los errores a corregir.
 *
 * El motivo de esto: marcaba entradas sin análisis y perdía, y el panel sólo
 * mostraba números. Un día en rojo sin decir por qué no enseña nada — la
 * pregunta "¿qué hiciste mal?" es la que importa, y tiene que estar al lado
 * del profit.
 *
 * Dos formas de escribir: el asistente anota desde la conversación y la
 * persona desde el panel (enfoque C). Por eso los errores se acumulan en vez
 * de pisarse: si uno agrega y el otro pisa, se pierde lo primero.
 */
describe('psicología del día y errores a corregir', () => {
  it('la psicología, los errores y el plan llegan al resumen del calendario', async () => {
    await bitacora.anotarDia('2026-10-08', {
      psicologia: 'Prisa por recuperar después del stop de la mañana.',
      errores: ['Entré sin confirmación de rechazo', 'Agrandé el stop'],
      planRespetado: false,
    });

    const dia = (await bitacora.resumen('2026-10-01', '2026-10-31')).dias.find(
      (d) => d.fecha === '2026-10-08',
    );

    expect(dia?.psicologia).toContain('Prisa por recuperar');
    expect(dia?.errores).toEqual(['Entré sin confirmación de rechazo', 'Agrandé el stop']);
    expect(dia?.planRespetado).toBe(false);
  });

  it('el detalle del día trae lo mismo, para escribir encima desde el panel', async () => {
    await bitacora.anotarDia('2026-10-08', {
      psicologia: 'Sobreconfianza después de la racha.',
      errores: ['Agrandé el stop'],
    });
    const dia = await bitacora.detalleDia('2026-10-08');

    expect(dia.psicologia).toContain('Sobreconfianza');
    expect(dia.errores).toEqual(['Agrandé el stop']);
  });

  it('se puede anotar sólo un error, sin tener que redactar nada más', async () => {
    await bitacora.anotarDia('2026-10-08', { errores: ['Operé contra la tendencia del contexto'] });
    const dia = await bitacora.detalleDia('2026-10-08');

    expect(dia.errores).toEqual(['Operé contra la tendencia del contexto']);
    expect(dia.nota).toBeUndefined();
  });

  it('los errores se acumulan: el asistente anota uno y la persona agrega otro', async () => {
    await bitacora.anotarDia('2026-10-08', { errores: ['Entré sin confirmación'] });
    await bitacora.anotarDia('2026-10-08', { errores: ['Agrandé el stop'] });
    await bitacora.anotarDia('2026-10-08', { nota: 'y encima llegué tarde' });

    const dia = await bitacora.detalleDia('2026-10-08');
    expect(dia.errores).toEqual(['Entré sin confirmación', 'Agrandé el stop']);
    // La nota no se pierde por venir sola en otra anotación.
    expect(dia.nota).toContain('llegué tarde');
  });

  it('el mismo error escrito distinto entra una sola vez, con el texto del primero', async () => {
    await bitacora.anotarDia('2026-10-08', { errores: ['  Entré SIN confirmación '] });
    await bitacora.anotarDia('2026-10-08', { errores: ['entré sin confirmación'] });

    // Cuenta una vez y conserva lo primero que se escribió, que es lo que la
    // persona vio aparecer en el panel.
    expect((await bitacora.detalleDia('2026-10-08')).errores).toEqual(['Entré SIN confirmación']);
  });

  it('editar un error con otra anotación no borra lo ya anotado', async () => {
    await bitacora.anotarDia('2026-10-08', {
      nota: 'mal día',
      psicologia: 'Prisa',
      errores: ['Agrandé el stop'],
    });
    await bitacora.anotarDia('2026-10-08', { planRespetado: false });

    const dia = await bitacora.detalleDia('2026-10-08');
    expect(dia.nota).toBe('mal día');
    expect(dia.psicologia).toBe('Prisa');
    expect(dia.errores).toEqual(['Agrandé el stop']);
    expect(dia.planRespetado).toBe(false);
  });
});

describe('errores recurrentes y días malos', () => {
  /** Anota un error en cada uno de los días que se pasen. */
  async function anotar(fechas: string[], error: string) {
    for (const fecha of fechas) await bitacora.anotarDia(fecha, { errores: [error] });
  }

  it('cuenta en cuántos días apareció cada error, del más repetido al menos', async () => {
    // El mismo error en tres días, otro en uno: no es lo mismo.
    await anotar(['2026-10-06', '2026-10-07', '2026-10-08'], 'Entré sin confirmación');
    await anotar(['2026-10-07'], 'Agrandé el stop');

    const resumen = await bitacora.resumen('2026-10-01', '2026-10-31');

    expect(resumen.erroresRecurrentes[0]).toMatchObject({
      error: 'Entré sin confirmación',
      dias: 3,
      fechas: ['2026-10-06', '2026-10-07', '2026-10-08'],
    });
    expect(resumen.erroresRecurrentes[1]).toMatchObject({ error: 'Agrandé el stop', dias: 1 });
  });

  it('en un mismo día el error escrito dos veces cuenta una sola vez', async () => {
    await bitacora.anotarDia('2026-10-07', { errores: ['Operé contra la tendencia', 'operé contra la TENDENCIA'] });

    const resumen = await bitacora.resumen('2026-10-01', '2026-10-31');
    expect(resumen.erroresRecurrentes).toHaveLength(1);
    expect(resumen.erroresRecurrentes[0]!.dias).toBe(1);
  });

  it('sin errores anotados, la lista queda vacía y no inventa ninguno', async () => {
    const resumen = await bitacora.resumen('2026-10-01', '2026-10-31');
    expect(resumen.erroresRecurrentes).toEqual([]);
  });

  it('los días malos salen del peor al menos, con lo que se anotó de cada uno', async () => {
    // 06/10: +50 (no entra), 07/10: +15 (no entra), 08/10: -40 (el peor).
    await bitacora.anotarDia('2026-10-08', {
      psicologia: 'Quise recuperar de un tirón.',
      errores: ['Entré sin confirmación'],
    });

    const resumen = await bitacora.resumen('2026-10-01', '2026-10-31');

    expect(resumen.diasMalos).toHaveLength(1);
    expect(resumen.diasMalos[0]).toMatchObject({ fecha: '2026-10-08', profit: -40 });
    expect(resumen.diasMalos[0]!.psicologia).toContain('recuperar');
    expect(resumen.diasMalos[0]!.errores).toEqual(['Entré sin confirmación']);
  });

  it('un día con nota pero en verde no es un día malo', async () => {
    await bitacora.anotarDia('2026-10-06', { nota: 'tuve stop pero cerré en verde' });
    await bitacora.anotarDia('2026-10-08', { nota: 'todo mal' });

    const resumen = await bitacora.resumen('2026-10-01', '2026-10-31');

    // 06/10 cierra en +50: anotado o no, no es un día malo. Lo que define el
    // signo es el profit de MT5, no la nota.
    expect(resumen.diasMalos.map((d) => d.fecha)).toEqual(['2026-10-08']);
    expect(resumen.diasMalos[0]!.nota).toBe('todo mal');
    expect(resumen.diasMalos[0]!.profit).toBe(-40);
  });
});

describe('Bitácora: comisiones', () => {
  const fila = {
    position_id: '9', type: 'buy', symbol: 'US30.cash', open_time: '2026-12-13T23:00:00', open_volume: 10,
    open_price: 1, close_time: '2026-12-14T10:00:00', close_price: 2, profit: 100,
  };

  it('el resultado es neto, y una lectura sin comisiones no lo pisa', async () => {
    const carpeta = await mkdtemp(join(tmpdir(), 'bitacora-costos-'));
    let responde = true;
    const pedidos: string[] = [];
    const bitacora = new BitacoraTrader(carpeta, 'u', async () => ({ positions: [fila] }), undefined, async (desde) => {
      pedidos.push(desde);
      if (!responde) throw new Error('puente cerrado');
      return { '9': -3.2 };
    });
    const neto = await bitacora.resumen('2026-12-14', '2026-12-14');
    expect(neto.profit).toBe(96.8);
    expect(neto).not.toHaveProperty('operacionesSinComisiones');
    expect(pedidos).toEqual(['2026-12-13T23:00:00']);

    responde = false;
    expect((await bitacora.resumen('2026-12-14', '2026-12-14')).profit).toBe(96.8);
    await rm(carpeta, { recursive: true, force: true });
  });

  it('si nunca se pudieron leer, dice en cuántas faltan', async () => {
    const carpeta = await mkdtemp(join(tmpdir(), 'bitacora-costos-'));
    const bitacora = new BitacoraTrader(carpeta, 'u', async () => ({ positions: [fila] }));
    expect(await bitacora.resumen('2026-12-14', '2026-12-14')).toMatchObject({ profit: 100, operacionesSinComisiones: 1 });
    await rm(carpeta, { recursive: true, force: true });
  });
});
