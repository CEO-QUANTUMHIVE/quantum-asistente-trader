import { describe, expect, it, vi } from 'vitest';
import { Seguidor, calcularLote } from '../electron/main/trader/replicador.js';

const ORO = { valorPuntoPorLote: 100, paso: 0.01, minimo: 0.01 };

function seguidor(opciones: Record<string, unknown> = {}, fetchImpl = fetchFalso()) {
  return {
    fetchImpl,
    instancia: new Seguidor({
      // .invalid nunca resuelve: si alguna vez se colara un fetch real en la
      // suite, falla de entrada en vez de pegarle al puente de una máquina
      // de verdad.
      puente: 'http://puente-de-prueba.invalid',
      clave: 'clave-de-prueba',
      instanciaId: 'vps-2',
      claveCuenta: 'vps-2',
      reglas: { 'vps-2': { modo: 'riesgo_pct', valor: 1 } },
      datosSimbolo: async () => ORO,
      saldoCuenta: async () => 1_000,
      fetchImpl,
      ...opciones,
    }),
  };
}

function fetchFalso(estado = 200, cuerpo: Record<string, unknown> = { resultado: { deal: 55 } }) {
  const cuerpos: Array<{ ruta: string; cuerpo: Record<string, unknown> }> = [];
  const impl = vi.fn(async (url: string, init?: RequestInit) => {
    cuerpos.push({ ruta: url, cuerpo: JSON.parse(String(init?.body)) as Record<string, unknown> });
    return new Response(JSON.stringify(cuerpo), { status: estado });
  });
  return Object.assign(impl, { cuerpos });
}

const ORDEN = {
  v: 1 as const,
  tipo: 'orden' as const,
  id: 'o-1',
  grupoId: 'mesa',
  origen: 'inst-maestro',
  accion: 'abrir' as const,
  simbolo: 'XAUUSD',
  lado: 'compra' as const,
  tipoOrden: 'mercado' as const,
  precio: 4000,
  loteReferencia: 0.5,
  sl: 3990,
  tp: 4100,
};

describe('el tamaño que manda cada cuenta', () => {
  it('riesgo_pct reparte el % del saldo por la distancia al stop loss', () => {
    // 1% de 1000 = 10 USD arriesgados; a 100 USD por punto con el stop a 10
    // puntos, eso da 0.01 lote.
    expect(
      calcularLote(
        { modo: 'riesgo_pct', valor: 1 },
        { loteReferencia: 0.5, precio: 4000, sl: 3990, saldo: 1_000, paso: 0.01, minimo: 0.01, valorPuntoPorLote: 100 },
      ),
    ).toBe(0.01);
  });

  it('riesgo_pct sin stop loss manda el mínimo en vez de quedarse sin medida', () => {
    expect(
      calcularLote(
        { modo: 'riesgo_pct', valor: 1 },
        { loteReferencia: 0.5, precio: 4000, sl: null, saldo: 1_000, paso: 0.01, minimo: 0.02, valorPuntoPorLote: 100 },
      ),
    ).toBe(0.02);
  });

  it('riesgo_pct nunca redondea hacia arriba', () => {
    // 1% de 1000 = 10 USD; con distancia 15 a 10 USD por punto toca 0.0667
    // lote. Con paso 0.1 eso baja a 0, y entonces manda el mínimo: subirlo a
    // 0.1 sería arriesgar de más por culpa del redondeo.
    expect(
      calcularLote(
        { modo: 'riesgo_pct', valor: 1 },
        { loteReferencia: 0.5, precio: 4000, sl: 3985, saldo: 1_000, paso: 0.1, minimo: 0.01, valorPuntoPorLote: 10 },
      ),
    ).toBe(0.01);
  });

  it('divisor reparte el lote del que mandó', () => {
    expect(
      calcularLote(
        { modo: 'divisor', valor: 2 },
        { loteReferencia: 0.5, precio: 4000, sl: 3990, saldo: 1_000, paso: 0.01, minimo: 0.01, valorPuntoPorLote: 100 },
      ),
    ).toBe(0.25);
  });

  it('lote_fijo ignora el lote del maestro', () => {
    expect(
      calcularLote(
        { modo: 'lote_fijo', valor: 0.3 },
        { loteReferencia: 9, precio: 4000, sl: 3990, saldo: 1_000, paso: 0.01, minimo: 0.01, valorPuntoPorLote: 100 },
      ),
    ).toBe(0.3);
  });
});

describe('el seguidor', () => {
  it('abre con el tamaño que le toca a esta cuenta', async () => {
    const fetchImpl = fetchFalso();

    const resultado = await seguidor({}, fetchImpl).instancia.ejecutar(ORDEN);

    expect(resultado).toMatchObject({ tipo: 'resultado', ok: true, positionId: '55' });
    expect(fetchImpl.cuerpos[0].ruta).toContain('/order');
    expect(fetchImpl.cuerpos[0].cuerpo).toMatchObject({
      simbolo: 'XAUUSD',
      lado: 'compra',
      cantidad: 0.01,
      stopLoss: 3990,
      confirmacionUsuario: true,
    });
  });

  it('el mismo id no se ejecuta dos veces', async () => {
    const fetchImpl = fetchFalso();
    const { instancia } = seguidor({}, fetchImpl);

    await instancia.ejecutar(ORDEN);
    const segunda = await instancia.ejecutar(ORDEN);

    expect(fetchImpl.cuerpos).toHaveLength(1);
    expect(segunda.ok).toBe(false);
    expect(segunda.detalle).toContain('ya se ejecutó');
  });

  it('cerrar manda a /close con la posición', async () => {
    const fetchImpl = fetchFalso();

    const resultado = await seguidor({}, fetchImpl).instancia.ejecutar({ ...ORDEN, accion: 'cerrar', positionId: '77' });

    expect(fetchImpl.cuerpos[0].ruta).toContain('/close');
    expect(fetchImpl.cuerpos[0].cuerpo).toMatchObject({ positionId: '77' });
    expect(resultado.ok).toBe(true);
  });

  it('mover_sl manda el sl y el tp a /modify', async () => {
    const fetchImpl = fetchFalso();

    await seguidor({}, fetchImpl).instancia.ejecutar({
      ...ORDEN,
      accion: 'mover_sl',
      positionId: '77',
      movimiento: { sl: 3995, tp: 4120 },
    });

    expect(fetchImpl.cuerpos[0].ruta).toContain('/modify');
    expect(fetchImpl.cuerpos[0].cuerpo).toMatchObject({ sl: 3995, tp: 4120 });
  });

  it('mover sólo el sl no le saca el tp a la posición', async () => {
    const fetchImpl = fetchFalso();

    await seguidor({}, fetchImpl).instancia.ejecutar({
      ...ORDEN,
      accion: 'mover_sl',
      positionId: '77',
      movimiento: { sl: 3995 },
    });

    expect(fetchImpl.cuerpos[0].cuerpo).toMatchObject({ sl: 3995 });
    expect(fetchImpl.cuerpos[0].cuerpo).not.toHaveProperty('tp');
  });

  it('si la estrategia de esta cuenta no deja la orden, no la manda', async () => {
    const fetchImpl = fetchFalso();
    const verificarOrden = vi.fn(async () => ['Lote 0.5 mayor que el máximo de la estrategia (0.2).']);

    const resultado = await seguidor({ verificarOrden }, fetchImpl).instancia.ejecutar(ORDEN);

    expect(resultado.ok).toBe(false);
    expect(resultado.detalle).toMatch(/máximo de la estrategia/);
    expect(fetchImpl.cuerpos).toHaveLength(0);
    expect(verificarOrden).toHaveBeenCalledWith(expect.objectContaining({ simbolo: 'XAUUSD', stopLoss: 3990 }));
  });

  it('un error del puente se devuelve como fallo, con el mensaje tal cual', async () => {
    const fetchImpl = fetchFalso(409, { error: 'MT5 no está abierto en esta máquina.' });

    const resultado = await seguidor({}, fetchImpl).instancia.ejecutar(ORDEN);

    expect(resultado.ok).toBe(false);
    expect(resultado.detalle).toBe('MT5 no está abierto en esta máquina.');
  });

  it('una cuenta sin regla cargada no manda nada y lo dice', async () => {
    const fetchImpl = fetchFalso();

    const resultado = await seguidor({ reglas: {} }, fetchImpl).instancia.ejecutar(ORDEN);

    expect(fetchImpl.cuerpos).toHaveLength(0);
    expect(resultado.ok).toBe(false);
  });
});

describe('sin SL y TP no se replica (20/12/2026)', () => {
  it('una operación del maestro sin stop o sin objetivo no sale', async () => {
    for (const orden of [{ ...ORDEN, id: 'sin-sl', sl: undefined }, { ...ORDEN, id: 'sin-tp', tp: undefined }]) {
      const fetchImpl = fetchFalso();
      const resultado = await seguidor({}, fetchImpl).instancia.ejecutar(orden);
      expect(resultado).toMatchObject({ ok: false });
      expect(JSON.stringify(resultado)).toMatch(/sin stop loss o take profit/);
      expect(fetchImpl.cuerpos).toEqual([]);
    }
  });
});
