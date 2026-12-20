import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Avisos, leerConfigAvisos } from '../electron/main/trader/avisos.js';

function falsoFetch(respuestas: Array<{ ok: boolean; status: number }> = []) {
  const pedidos: Array<{ url: string; init: { method: string; headers: Record<string, string>; body: string } }> = [];
  const fn = async (url: string, init: { method: string; headers: Record<string, string>; body: string }) => {
    pedidos.push({ url, init });
    const r = respuestas.shift() ?? { ok: true, status: 200 };
    return { ...r, text: async () => 'detalle' };
  };
  return { fn, pedidos };
}

const TELEGRAM = { QH_TELEGRAM_TOKEN: '123:abc', QH_TELEGRAM_CHAT_ID: '999' };
const WHATSAPP = {
  QH_TWILIO_SID: 'AC1', QH_TWILIO_TOKEN: 'tok', QH_WHATSAPP_DESDE: 'whatsapp:+14155238886', QH_WHATSAPP_PARA: 'whatsapp:+5491100000000',
};

describe('config de avisos', () => {
  it('sin nada no hay canales', () => {
    expect(leerConfigAvisos({}).canales).toEqual([]);
  });

  it('un canal a medio completar queda afuera', () => {
    expect(leerConfigAvisos({ QH_TELEGRAM_TOKEN: 'x' }).canales).toEqual([]);
    expect(leerConfigAvisos({ ...TELEGRAM, QH_TWILIO_SID: 'AC1' }).canales).toEqual(['telegram']);
  });

  it('el archivo sirve y las variables lo pisan; QH_AVISOS_CANALES elige', () => {
    const dir = mkdtempSync(join(tmpdir(), 'avisos-'));
    const archivo = join(dir, 'avisos.json');
    writeFileSync(archivo, JSON.stringify({ ...TELEGRAM, ...WHATSAPP }));
    expect(leerConfigAvisos({}, archivo).canales).toEqual(['telegram', 'whatsapp']);
    expect(leerConfigAvisos({ QH_AVISOS_CANALES: 'whatsapp' }, archivo).canales).toEqual(['whatsapp']);
    expect(leerConfigAvisos({ QH_TELEGRAM_CHAT_ID: '111' }, archivo).telegram?.chatId).toBe('111');
  });
});

describe('enviar', () => {
  it('telegram: sendMessage con el chat y el texto', async () => {
    const f = falsoFetch();
    const avisos = new Avisos(leerConfigAvisos(TELEGRAM), f.fn);
    expect(await avisos.enviar('Guardián', 'Cuenta frenada')).toEqual({ telegram: 'ok' });
    expect(f.pedidos[0]!.url).toBe('https://api.telegram.org/bot123:abc/sendMessage');
    expect(JSON.parse(f.pedidos[0]!.init.body)).toMatchObject({ chat_id: '999', text: 'Guardián\nCuenta frenada' });
  });

  it('whatsapp por Twilio: con plantilla usa ContentSid, sin ella Body', async () => {
    const f = falsoFetch();
    await new Avisos(leerConfigAvisos({ ...WHATSAPP, QH_WHATSAPP_PLANTILLA: 'HX1' }), f.fn).enviar('A', 'b');
    const cuerpo = new URLSearchParams(f.pedidos[0]!.init.body);
    expect(f.pedidos[0]!.url).toBe('https://api.twilio.com/2010-04-01/Accounts/AC1/Messages.json');
    expect(cuerpo.get('ContentSid')).toBe('HX1');
    expect(JSON.parse(cuerpo.get('ContentVariables')!)).toEqual({ 1: 'A\nb' });
    expect(f.pedidos[0]!.init.headers['Authorization']).toBe(`Basic ${Buffer.from('AC1:tok').toString('base64')}`);
    const g = falsoFetch();
    await new Avisos(leerConfigAvisos(WHATSAPP), g.fn).enviar('A', 'b');
    expect(new URLSearchParams(g.pedidos[0]!.init.body).get('Body')).toBe('A\nb');
  });

  it('un canal que falla no frena al otro ni tira error', async () => {
    const f = falsoFetch([{ ok: false, status: 401 }, { ok: true, status: 201 }]);
    const r = await new Avisos(leerConfigAvisos({ ...TELEGRAM, ...WHATSAPP }), f.fn).enviar('A', 'b');
    expect(r.telegram).toMatch(/HTTP 401/);
    expect(r.whatsapp).toBe('ok');
  });

  it('no repite el mismo aviso antes de 10 minutos', async () => {
    let ahora = 0;
    const f = falsoFetch();
    const avisos = new Avisos(leerConfigAvisos(TELEGRAM), f.fn, () => ahora);
    await avisos.enviar('A', 'b');
    await avisos.enviar('A', 'b');
    expect(f.pedidos).toHaveLength(1);
    ahora = 11 * 60_000;
    await avisos.enviar('A', 'b');
    expect(f.pedidos).toHaveLength(2);
  });
});
