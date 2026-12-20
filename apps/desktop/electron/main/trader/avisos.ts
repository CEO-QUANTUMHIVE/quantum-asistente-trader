/**
 * Avisos al celular cuando el guardián frena la cuenta o algo falla.
 *
 * Pedido de Sergio (20/12/2026): "Telegram o WhatsApp, puede ser WhatsApp".
 * Telegram anda primero (gratis, un bot propio). WhatsApp queda listo por
 * Twilio para prender cuando haya cuenta y plantilla aprobada: los mensajes
 * que inicia una empresa fuera de la ventana de 24 h van con plantilla.
 *
 * Las claves NO van en el chat ni en el repo. Se leen de variables de entorno
 * o de %LOCALAPPDATA%\QuantumTrader\avisos.json (las variables pisan al archivo):
 *
 *   QH_AVISOS_CANALES       telegram,whatsapp   (los que estén completos)
 *   QH_TELEGRAM_TOKEN       token de @BotFather
 *   QH_TELEGRAM_CHAT_ID     el chat al que escribe el bot
 *   QH_TWILIO_SID / QH_TWILIO_TOKEN
 *   QH_WHATSAPP_DESDE       whatsapp:+14155238886 (el número de Twilio)
 *   QH_WHATSAPP_PARA        whatsapp:+549...
 *   QH_WHATSAPP_PLANTILLA   ContentSid de la plantilla aprobada (opcional; sin ella
 *                           solo llega dentro de las 24 h de un mensaje de Sergio)
 *
 * Un aviso que falla no rompe nada: queda en el log. El mismo texto no se
 * repite antes de 10 minutos, para no inundar el celular si algo falla en bucle.
 */

import { readFileSync } from 'node:fs';

export type Canal = 'telegram' | 'whatsapp';

export interface ConfigAvisos {
  canales: Canal[];
  telegram?: { token: string; chatId: string };
  whatsapp?: { sid: string; token: string; desde: string; para: string; plantilla?: string };
}

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{
  ok: boolean;
  status: number;
  text: () => Promise<string>;
}>;

const REPETIDO_MS = 10 * 60_000;
const MAXIMO_TEXTO = 1500;

function texto(valor: unknown): string {
  return typeof valor === 'string' ? valor.trim() : '';
}

/** Arma la config con lo que haya; un canal a medio completar queda afuera. */
export function leerConfigAvisos(env: NodeJS.ProcessEnv, archivo?: string): ConfigAvisos {
  let datos: Record<string, unknown> = {};
  if (archivo) {
    try {
      const leido = JSON.parse(readFileSync(archivo, 'utf8'));
      if (leido && typeof leido === 'object') datos = leido as Record<string, unknown>;
    } catch {
      // sin archivo o ilegible: solo variables de entorno
    }
  }
  const valor = (clave: string): string => texto(env[clave]) || texto(datos[clave]);
  const pedidos = valor('QH_AVISOS_CANALES')
    .split(',')
    .map((c) => c.trim().toLowerCase())
    .filter((c): c is Canal => c === 'telegram' || c === 'whatsapp');
  const config: ConfigAvisos = { canales: [] };
  const telegram = { token: valor('QH_TELEGRAM_TOKEN'), chatId: valor('QH_TELEGRAM_CHAT_ID') };
  if (telegram.token && telegram.chatId) config.telegram = telegram;
  const whatsapp = {
    sid: valor('QH_TWILIO_SID'),
    token: valor('QH_TWILIO_TOKEN'),
    desde: valor('QH_WHATSAPP_DESDE'),
    para: valor('QH_WHATSAPP_PARA'),
    plantilla: valor('QH_WHATSAPP_PLANTILLA') || undefined,
  };
  if (whatsapp.sid && whatsapp.token && whatsapp.desde && whatsapp.para) config.whatsapp = whatsapp;
  const elegidos = pedidos.length ? pedidos : (['telegram', 'whatsapp'] as Canal[]);
  config.canales = elegidos.filter((c) => (c === 'telegram' ? !!config.telegram : !!config.whatsapp));
  return config;
}

export class Avisos {
  private readonly ultimos = new Map<string, number>();

  constructor(
    private readonly config: ConfigAvisos,
    private readonly hacerFetch: Fetch = fetch as unknown as Fetch,
    private readonly ahora: () => number = Date.now,
  ) {}

  get activo(): boolean {
    return this.config.canales.length > 0;
  }

  /** Manda por todos los canales configurados. Devuelve qué canal anduvo y cuál no. */
  async enviar(titulo: string, cuerpo: string): Promise<Record<Canal, string>> {
    const resultado = {} as Record<Canal, string>;
    if (!this.activo) return resultado;
    const mensaje = `${titulo}\n${cuerpo}`.slice(0, MAXIMO_TEXTO);
    const momento = this.ahora();
    const antes = this.ultimos.get(mensaje);
    if (antes !== undefined && momento - antes < REPETIDO_MS) return resultado;
    this.ultimos.set(mensaje, momento);
    for (const canal of this.config.canales) {
      try {
        resultado[canal] = canal === 'telegram' ? await this.telegram(mensaje) : await this.whatsapp(mensaje);
      } catch (error) {
        resultado[canal] = `error: ${error instanceof Error ? error.message : String(error)}`;
      }
      if (resultado[canal] !== 'ok') console.warn(`[avisos] ${canal}: ${resultado[canal]}`);
    }
    return resultado;
  }

  private async telegram(mensaje: string): Promise<string> {
    const t = this.config.telegram!;
    const r = await this.hacerFetch(`https://api.telegram.org/bot${t.token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: t.chatId, text: mensaje, disable_web_page_preview: true }),
    });
    return r.ok ? 'ok' : `HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`;
  }

  private async whatsapp(mensaje: string): Promise<string> {
    const w = this.config.whatsapp!;
    const campos = new URLSearchParams({ From: w.desde, To: w.para });
    if (w.plantilla) {
      campos.set('ContentSid', w.plantilla);
      campos.set('ContentVariables', JSON.stringify({ 1: mensaje }));
    } else {
      campos.set('Body', mensaje);
    }
    const r = await this.hacerFetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(w.sid)}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${w.sid}:${w.token}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: campos.toString(),
    });
    return r.ok ? 'ok' : `HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`;
  }
}
