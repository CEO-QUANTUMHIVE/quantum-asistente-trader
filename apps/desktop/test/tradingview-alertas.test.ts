import { describe, expect, it, vi } from 'vitest';
import {
  crearAlerta,
  eliminarAlertas,
  listarAlertas,
} from '../electron/main/trader/capacidades/alertas.js';

interface PeticionXhr {
  metodo: string;
  url: string;
  async: boolean;
  cuerpo: string;
  cabeceras: Record<string, string>;
  withCredentials: boolean;
}

interface RespuestaApi {
  s: string;
  r?: unknown;
  errmsg?: string;
}

function entornoCdp(opciones: {
  simbolo?: string;
  respuestasXhr?: RespuestaApi[];
  respuestasLista?: RespuestaApi[];
}) {
  const peticiones: PeticionXhr[] = [];
  const respuestasXhr = [...(opciones.respuestasXhr ?? [])];
  const respuestasLista = [...(opciones.respuestasLista ?? [])];
  const window = {
    TradingViewApi: {
      _activeChartWidgetWV: {
        value: () => ({
          _chartWidget: {
            model: () => ({
              mainSeries: () => ({ proSymbol: () => opciones.simbolo ?? 'NASDAQ:AAPL' }),
            }),
          },
        }),
      },
    },
  };

  class XMLHttpRequestFalso {
    status = 200;
    responseText = '';
    withCredentials = false;
    private metodo = '';
    private url = '';
    private asincrono = true;
    private cabeceras: Record<string, string> = {};

    open(metodo: string, url: string, asincrono: boolean) {
      this.metodo = metodo;
      this.url = url;
      this.asincrono = asincrono;
    }

    setRequestHeader(nombre: string, valor: string) {
      this.cabeceras[nombre] = valor;
    }

    send(cuerpo: string) {
      peticiones.push({
        metodo: this.metodo,
        url: this.url,
        async: this.asincrono,
        cuerpo,
        cabeceras: { ...this.cabeceras },
        withCredentials: this.withCredentials,
      });
      this.responseText = JSON.stringify(respuestasXhr.shift() ?? { s: 'error', errmsg: 'sin respuesta falsa' });
    }
  }

  const fetchFalso = vi.fn(async () => ({
    json: async () => respuestasLista.shift() ?? { s: 'error', errmsg: 'sin respuesta falsa' },
  }));

  const evaluar = vi.fn(async (expresion: string) =>
    new Function('window', 'XMLHttpRequest', 'fetch', `return (${expresion});`)(
      window,
      XMLHttpRequestFalso,
      fetchFalso
    ) as Promise<unknown> | unknown
  );

  return { evaluar, peticiones, fetchFalso };
}

describe('alertas TradingView por CDP', () => {
  it('crea con el payload upstream y sólo confirma después de releer la alerta', async () => {
    const entorno = entornoCdp({
      respuestasXhr: [{ s: 'ok', r: { alert_id: 42 } }],
      respuestasLista: [{
        s: 'ok',
        r: [{
          alert_id: 42,
          symbol: '={"symbol":"NASDAQ:AAPL"}',
          message: 'AAPL por encima de 200',
          active: true,
        }],
      }],
    });

    const respuesta = await crearAlerta(entorno.evaluar, 'mayor que', 200, '');

    expect(respuesta).toMatchObject({
      success: true,
      verificado: true,
      source: 'internal_api',
      alert_id: 42,
      condition: 'greater',
      message: 'AAPL por encima de 200',
    });
    expect(entorno.evaluar).toHaveBeenCalledTimes(2);
    expect(entorno.evaluar.mock.calls[1]?.[1]).toBe(true);
    expect(entorno.peticiones).toHaveLength(1);
    expect(entorno.peticiones[0]).toMatchObject({
      metodo: 'POST',
      url: 'https://pricealerts.tradingview.com/create_alert',
      async: false,
      withCredentials: true,
      cabeceras: { 'Content-Type': 'text/plain;charset=UTF-8' },
    });
    const cuerpo = JSON.parse(entorno.peticiones[0]!.cuerpo);
    expect(cuerpo.payload.conditions[0]).toEqual({
      type: 'greater',
      frequency: 'on_first_fire',
      series: [{ type: 'barset' }, { type: 'value', value: 200 }],
      resolution: '1',
    });
    expect(cuerpo.payload.symbol).toBe('={"symbol":"NASDAQ:AAPL"}');
  });

  it('no afirma éxito si TradingView acepta crear pero la alerta no aparece al releer', async () => {
    const entorno = entornoCdp({
      respuestasXhr: [{ s: 'ok', r: { alert_id: 42 } }],
      respuestasLista: [{ s: 'ok', r: [] }],
    });

    await expect(crearAlerta(entorno.evaluar, 'crossing', 200, 'Cruce')).resolves.toMatchObject({
      success: false,
      verificado: false,
      alert_id: 42,
      error: expect.stringMatching(/no apareció/i),
    });
  });

  it('rechaza un precio no finito antes de ejecutar CDP', async () => {
    const evaluar = vi.fn();
    await expect(crearAlerta(evaluar, 'crossing', Number.NaN, 'Cruce')).rejects.toThrow(/finito/i);
    expect(evaluar).not.toHaveBeenCalled();
  });

  it('lista y normaliza la respuesta estructurada de TradingView', async () => {
    const entorno = entornoCdp({
      respuestasLista: [{
        s: 'ok',
        r: [{
          alert_id: 'alerta-1',
          symbol: '={"symbol":"BINANCE:BTCUSDT"}',
          type: 'price',
          message: 'BTC cruza',
          active: true,
          condition: { type: 'cross' },
          resolution: '15',
          create_time: 10,
          last_fire_time: 11,
          expiration: 12,
        }],
      }],
    });

    await expect(listarAlertas(entorno.evaluar)).resolves.toEqual({
      success: true,
      alert_count: 1,
      source: 'internal_api',
      alerts: [{
        alert_id: 'alerta-1',
        symbol: 'BINANCE:BTCUSDT',
        type: 'price',
        message: 'BTC cruza',
        active: true,
        condition: { type: 'cross' },
        resolution: '15',
        created: 10,
        last_fired: 11,
        expiration: 12,
      }],
    });
    expect(entorno.fetchFalso).toHaveBeenCalledWith(
      'https://pricealerts.tradingview.com/list_alerts',
      { credentials: 'include' }
    );
  });

  it('borra ids con el payload upstream y confirma que ya no existen', async () => {
    const entorno = entornoCdp({
      respuestasXhr: [{ s: 'ok' }],
      respuestasLista: [{
        s: 'ok',
        r: [{ alert_id: 99, symbol: '={"symbol":"NYSE:IBM"}' }],
      }],
    });

    const respuesta = await eliminarAlertas(entorno.evaluar, { alert_ids: [41, 42, 42] });

    expect(respuesta).toEqual({
      success: true,
      verificado: true,
      source: 'internal_api',
      deleted_count: 2,
      alert_ids: [41, 42],
    });
    expect(JSON.parse(entorno.peticiones[0]!.cuerpo)).toEqual({
      payload: { alert_ids: [41, 42] },
    });
    expect(entorno.peticiones[0]?.url).toBe('https://pricealerts.tradingview.com/delete_alerts');
  });

  it('no afirma éxito de borrado si una alerta sigue presente', async () => {
    const entorno = entornoCdp({
      respuestasXhr: [{ s: 'ok' }],
      respuestasLista: [{
        s: 'ok',
        r: [{ alert_id: 42, symbol: '={"symbol":"NASDAQ:AAPL"}' }],
      }],
    });

    await expect(eliminarAlertas(entorno.evaluar, { alert_id: 42 })).resolves.toMatchObject({
      success: false,
      verificado: false,
      alert_ids_restantes: [42],
      error: expect.stringMatching(/siguen presentes/i),
    });
  });

  it('resuelve delete_all desde una lectura previa y verifica con una segunda lectura', async () => {
    const entorno = entornoCdp({
      respuestasXhr: [{ s: 'ok' }],
      respuestasLista: [
        {
          s: 'ok',
          r: [
            { alert_id: 7, symbol: '={"symbol":"NASDAQ:AAPL"}' },
            { alert_id: 8, symbol: '={"symbol":"NASDAQ:MSFT"}' },
          ],
        },
        { s: 'ok', r: [] },
      ],
    });

    await expect(eliminarAlertas(entorno.evaluar, { delete_all: true })).resolves.toMatchObject({
      success: true,
      verificado: true,
      deleted_count: 2,
      alert_ids: [7, 8],
    });
    expect(entorno.evaluar).toHaveBeenCalledTimes(3);
  });

  it('rechaza borrar sin ids y sin delete_all sin tocar TradingView', async () => {
    const evaluar = vi.fn();
    await expect(eliminarAlertas(evaluar)).resolves.toMatchObject({
      success: false,
      verificado: false,
      error: expect.stringMatching(/alert_id/i),
    });
    expect(evaluar).not.toHaveBeenCalled();
  });
});
