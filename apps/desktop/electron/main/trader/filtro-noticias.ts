/**
 * Filtro de noticias económicas de alto impacto (pedido de Sergio, 20/12/2026).
 *
 * Dos lados, el mismo criterio:
 * - **Los bots (EAs generados)** miran el calendario propio de MT5 con
 *   `CalendarValueHistory` y no abren operaciones nuevas dentro de la ventana.
 *   La app sólo les deja la configuración en `Common/Files/QuantumTrader/noticias.cfg`
 *   (ver `textoConfigEa`). Si la app está cerrada, el EA sigue con la última.
 * - **La app** lee el calendario (MT5 por su MCP; si no contesta, una fuente
 *   web gratuita y sin claves) para que el asistente diga qué noticias vienen,
 *   por qué un bot está en pausa, y para frenar las órdenes del asistente.
 *
 * Los sintéticos de Deriv no dependen de noticias: el filtro los ignora siempre.
 * Apagado por defecto: lo prende la persona.
 */

import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { esSintetico } from './sinteticos.js';

export type Importancia = 'alta' | 'media' | 'baja';

export interface ConfigNoticias {
  activo: boolean;
  minutosAntes: number;
  minutosDespues: number;
  /** Cerrar las posiciones abiertas del bot al entrar en la ventana. */
  cerrarAbiertas: boolean;
  /** Importancia mínima que pausa: alta (por defecto) o media (alta y media). */
  importancia: 'alta' | 'media';
  /** Monedas de las que depende un símbolo, por nombre sin sufijo del bróker. */
  monedasPorSimbolo: Record<string, string[]>;
  /** Frenar también las órdenes que prepara el asistente. */
  bloquearOrdenesDelAsistente: boolean;
}

export const CONFIG_POR_DEFECTO: ConfigNoticias = {
  activo: false,
  minutosAntes: 15,
  minutosDespues: 15,
  cerrarAbiertas: false,
  importancia: 'alta',
  monedasPorSimbolo: {
    US30: ['USD'],
    DJ30: ['USD'],
    US100: ['USD'],
    NAS100: ['USD'],
    USTEC: ['USD'],
    US500: ['USD'],
    SPX500: ['USD'],
    US2000: ['USD'],
    DE40: ['EUR'],
    GER40: ['EUR'],
    EU50: ['EUR'],
    UK100: ['GBP'],
    JP225: ['JPY'],
  },
  bloquearOrdenesDelAsistente: true,
};

export interface Noticia {
  /** Momento en UTC, milisegundos. */
  momento: number;
  moneda: string;
  titulo: string;
  importancia: Importancia;
  fuente: 'mt5' | 'web';
}

export interface EstadoSimbolo {
  simbolo: string;
  pausa: boolean;
  motivo: string;
  monedas: string[];
  noticia?: Noticia;
  /** Hasta cuándo dura la pausa (UTC ms). */
  hasta?: number;
  cerrarAbiertas?: boolean;
}

const MINUTO = 60_000;
const NIVEL: Record<Importancia, number> = { baja: 1, media: 2, alta: 3 };

function entero(valor: unknown, nombre: string, min: number, max: number): number {
  const n = Number(valor);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`${nombre} tiene que ser un número entero entre ${min} y ${max}.`);
  }
  return n;
}

/** Nombre sin sufijo del bróker y en mayúsculas: "US30.cash" → "US30". */
export function raizSimbolo(simbolo: string): string {
  return String(simbolo ?? '').trim().toUpperCase().split(/[.#_!-]/)[0] ?? '';
}

/** Monedas de las que depende un símbolo, o [] si no se sabe. */
export function monedasDeSimbolo(simbolo: string, config: ConfigNoticias): string[] {
  const raiz = raizSimbolo(simbolo);
  const propias = Object.entries(config.monedasPorSimbolo).find(([k]) => raizSimbolo(k) === raiz);
  if (propias) return propias[1].map((m) => m.toUpperCase());
  // Pares de divisas y metales: EURUSD, XAUUSD.
  if (/^[A-Z]{6}$/.test(raiz)) return [raiz.slice(0, 3), raiz.slice(3)];
  return [];
}

export function normalizarConfig(entrada: unknown): ConfigNoticias {
  const c = (entrada ?? {}) as Partial<ConfigNoticias>;
  const monedas: Record<string, string[]> = { ...CONFIG_POR_DEFECTO.monedasPorSimbolo };
  for (const [k, v] of Object.entries(c.monedasPorSimbolo ?? {})) {
    const lista = (Array.isArray(v) ? v : String(v).split(','))
      .map((m) => String(m).trim().toUpperCase())
      .filter((m) => /^[A-Z]{3}$/.test(m));
    if (raizSimbolo(k)) monedas[raizSimbolo(k)] = lista;
  }
  return {
    activo: c.activo === true,
    minutosAntes: c.minutosAntes === undefined ? CONFIG_POR_DEFECTO.minutosAntes : entero(c.minutosAntes, 'minutos_antes', 0, 240),
    minutosDespues:
      c.minutosDespues === undefined ? CONFIG_POR_DEFECTO.minutosDespues : entero(c.minutosDespues, 'minutos_despues', 0, 240),
    cerrarAbiertas: c.cerrarAbiertas === true,
    importancia: c.importancia === 'media' ? 'media' : 'alta',
    monedasPorSimbolo: monedas,
    bloquearOrdenesDelAsistente: c.bloquearOrdenesDelAsistente !== false,
  };
}

/**
 * Lo que lee el EA (`NoticiaEnCurso` en `bots/mql5.py`): clave=valor por línea.
 * importancia va como el número de MT5 (CALENDAR_IMPORTANCE_HIGH = 3).
 */
export function textoConfigEa(config: ConfigNoticias): string {
  const lineas = [
    '# Lo escribe Quantum Trader. Filtro de noticias de los bots.',
    `activo=${config.activo ? 1 : 0}`,
    `antes=${config.minutosAntes}`,
    `despues=${config.minutosDespues}`,
    `cerrar=${config.cerrarAbiertas ? 1 : 0}`,
    `importancia=${NIVEL[config.importancia]}`,
  ];
  for (const [simbolo, monedas] of Object.entries(config.monedasPorSimbolo)) {
    lineas.push(`monedas.${simbolo}=${monedas.join(',')}`);
  }
  return lineas.join('\n') + '\n';
}

function cuenta(noticia: Noticia, config: ConfigNoticias): boolean {
  return NIVEL[noticia.importancia] >= NIVEL[config.importancia];
}

export function estadoDeSimbolo(simbolo: string, noticias: Noticia[], config: ConfigNoticias, ahora: number): EstadoSimbolo {
  const nombre = String(simbolo ?? '').trim();
  if (esSintetico(nombre)) {
    return { simbolo: nombre, pausa: false, monedas: [], motivo: 'Es un sintético de Deriv: las noticias no lo afectan.' };
  }
  const monedas = monedasDeSimbolo(nombre, config);
  if (!config.activo) return { simbolo: nombre, pausa: false, monedas, motivo: 'El filtro de noticias está apagado.' };
  if (monedas.length === 0) {
    return {
      simbolo: nombre,
      pausa: false,
      monedas,
      motivo: `No sé de qué moneda depende ${nombre}. El bot usa las monedas que da el bróker; para fijarlas, configurá monedas para ese símbolo.`,
    };
  }
  const enCurso = noticias
    .filter((n) => monedas.includes(n.moneda) && cuenta(n, config))
    .filter((n) => ahora >= n.momento - config.minutosAntes * MINUTO && ahora <= n.momento + config.minutosDespues * MINUTO)
    .sort((a, b) => a.momento - b.momento);
  if (enCurso.length === 0) return { simbolo: nombre, pausa: false, monedas, motivo: 'Sin noticias de alto impacto en la ventana.' };
  const noticia = enCurso[0]!;
  const hasta = Math.max(...enCurso.map((n) => n.momento + config.minutosDespues * MINUTO));
  return {
    simbolo: nombre,
    pausa: true,
    monedas,
    noticia,
    hasta,
    cerrarAbiertas: config.cerrarAbiertas,
    motivo:
      `Pausa por noticia: ${noticia.titulo} (${noticia.moneda}) a las ${new Date(noticia.momento).toISOString()}. ` +
      `No se abren operaciones nuevas hasta ${new Date(hasta).toISOString()}` +
      (config.cerrarAbiertas ? '; las abiertas se cierran.' : '; las abiertas siguen.'),
  };
}

// ---------------------------------------------------------------------------
// Fuentes
// ---------------------------------------------------------------------------

/** Calendario semanal gratuito, sin claves (Forex Factory). Pide no consultar seguido: se guarda una hora. */
export const URL_CALENDARIO_WEB = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';

export function leerCalendarioWeb(json: unknown): Noticia[] {
  if (!Array.isArray(json)) throw new Error('el calendario web no devolvió una lista');
  const salida: Noticia[] = [];
  for (const item of json as Array<Record<string, unknown>>) {
    const impacto = String(item['impact'] ?? '').toLowerCase();
    const importancia: Importancia | null = impacto === 'high' ? 'alta' : impacto === 'medium' ? 'media' : impacto === 'low' ? 'baja' : null;
    const momento = Date.parse(String(item['date'] ?? ''));
    const moneda = String(item['country'] ?? '').toUpperCase();
    if (!importancia || !Number.isFinite(momento) || !/^[A-Z]{3}$/.test(moneda)) continue;
    salida.push({ momento, moneda, titulo: String(item['title'] ?? 'Noticia'), importancia, fuente: 'web' });
  }
  return salida;
}

function lista(bruto: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(bruto)) return bruto as Array<Record<string, unknown>>;
  if (bruto && typeof bruto === 'object') {
    for (const v of Object.values(bruto as Record<string, unknown>)) if (Array.isArray(v)) return v as Array<Record<string, unknown>>;
  }
  return [];
}

function importanciaMt5(valor: unknown): Importancia | null {
  const t = String(valor ?? '').toLowerCase();
  if (t === '3' || t.includes('high')) return 'alta';
  if (t === '2' || t.includes('moderate') || t.includes('medium')) return 'media';
  if (t === '1' || t.includes('low')) return 'baja';
  return null;
}

/**
 * Momento UTC de un valor del calendario de MT5. Un texto con zona se toma tal
 * cual; un número (segundos) o un texto sin zona es hora del servidor, y se
 * corrige con `desfaseServidorMs` (servidor menos UTC).
 */
function momentoMt5(valor: unknown, desfaseServidorMs: number): number {
  if (typeof valor === 'number') return valor * 1000 - desfaseServidorMs;
  const texto = String(valor ?? '').trim();
  if (/^\d+$/.test(texto)) return Number(texto) * 1000 - desfaseServidorMs;
  if (/(z|[+-]\d\d:?\d\d)$/i.test(texto)) return Date.parse(texto);
  const sinZona = Date.parse(texto.replace(' ', 'T').replace(/\./g, '-') + 'Z');
  return Number.isFinite(sinZona) ? sinZona - desfaseServidorMs : NaN;
}

/** Une los eventos (nombre e importancia) con sus valores (hora) de una moneda. */
export function leerCalendarioMt5(eventos: unknown, valores: unknown, moneda: string, desfaseServidorMs: number): Noticia[] {
  const porId = new Map<string, { titulo: string; importancia: Importancia | null }>();
  for (const e of lista(eventos)) {
    const id = String(e['id'] ?? e['event_id'] ?? '');
    if (id) porId.set(id, { titulo: String(e['name'] ?? e['event_name'] ?? 'Noticia'), importancia: importanciaMt5(e['importance']) });
  }
  const salida: Noticia[] = [];
  for (const v of lista(valores)) {
    const evento = porId.get(String(v['event_id'] ?? v['id'] ?? ''));
    const importancia = importanciaMt5(v['importance']) ?? evento?.importancia ?? null;
    const momento = momentoMt5(v['time'] ?? v['datetime'] ?? v['date'], desfaseServidorMs);
    if (!importancia || !Number.isFinite(momento)) continue;
    salida.push({
      momento,
      moneda: String(v['currency'] ?? moneda).toUpperCase(),
      titulo: String(v['event_name'] ?? v['name'] ?? evento?.titulo ?? 'Noticia'),
      importancia,
      fuente: 'mt5',
    });
  }
  return salida;
}

// ---------------------------------------------------------------------------
// Servicio
// ---------------------------------------------------------------------------

export interface DependenciasFiltroNoticias {
  /** Archivo de configuración de la app (JSON). */
  rutaConfig: string;
  /** `Common/Files/QuantumTrader/noticias.cfg` de MT5. */
  rutaConfigEa: string;
  mt5?: { disponible(): Promise<boolean>; llamar(herramienta: string, argumentos?: Record<string, unknown>): Promise<unknown> } | null;
  fetchImpl?: typeof fetch;
  ahora?: () => number;
}

const VIGENCIA_MT5_MS = 15 * MINUTO;
const VIGENCIA_WEB_MS = 60 * MINUTO;

export class FiltroNoticias {
  private config: ConfigNoticias | null = null;
  private cache: { noticias: Noticia[]; leido: number; fuente: 'mt5' | 'web' } | null = null;
  private ultimoError = '';

  constructor(private readonly deps: DependenciasFiltroNoticias) {}

  private ahora(): number {
    return this.deps.ahora?.() ?? Date.now();
  }

  async leerConfig(): Promise<ConfigNoticias> {
    if (this.config) return this.config;
    try {
      this.config = normalizarConfig(JSON.parse(await readFile(this.deps.rutaConfig, 'utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.error('[filtro-noticias] configuración ilegible, uso la de fábrica:', (error as Error).message);
      }
      this.config = normalizarConfig({});
    }
    return this.config;
  }

  /** Deja la configuración donde la lee el EA. Se llama al abrir la app y al configurar. */
  async publicarEnMt5(): Promise<void> {
    const config = await this.leerConfig();
    await mkdir(dirname(this.deps.rutaConfigEa), { recursive: true });
    await writeFile(this.deps.rutaConfigEa, textoConfigEa(config), 'utf8');
  }

  async configurar(cambios: Partial<ConfigNoticias>): Promise<ConfigNoticias> {
    const actual = await this.leerConfig();
    const nueva = normalizarConfig({
      ...actual,
      ...cambios,
      monedasPorSimbolo: { ...actual.monedasPorSimbolo, ...(cambios.monedasPorSimbolo ?? {}) },
    });
    await mkdir(dirname(this.deps.rutaConfig), { recursive: true });
    await writeFile(this.deps.rutaConfig, JSON.stringify(nueva, null, 2), 'utf8');
    this.config = nueva;
    await this.publicarEnMt5();
    return nueva;
  }

  private async desdeMt5(monedas: string[]): Promise<Noticia[]> {
    const mt5 = this.deps.mt5;
    if (!mt5 || !(await mt5.disponible())) throw new Error('MT5 no responde por su MCP');
    const hora = (await mt5.llamar('get_time_information', {})) as Record<string, unknown>;
    const utc = Date.parse(String(hora?.['utc_time'] ?? ''));
    const servidor = Date.parse(String(hora?.['trade_server_last_known_time'] ?? '').replace(/(z|[+-]\d\d:?\d\d)$/i, '') + 'Z');
    const desfase = Number.isFinite(utc) && Number.isFinite(servidor) ? Math.round((servidor - utc) / (15 * MINUTO)) * 15 * MINUTO : 0;
    const desde = new Date(this.ahora() - 6 * 60 * MINUTO).toISOString();
    const hasta = new Date(this.ahora() + 7 * 24 * 60 * MINUTO).toISOString();
    const salida: Noticia[] = [];
    for (const moneda of monedas) {
      const eventos = await mt5.llamar('economic_calendar_list_events_by_currency', { currency: moneda });
      const valores = await mt5.llamar('economic_calendar_list_values', { currency: moneda, datetime_from: desde, datetime_to: hasta });
      salida.push(...leerCalendarioMt5(eventos, valores, moneda, desfase));
    }
    if (salida.length === 0) throw new Error('el calendario de MT5 vino vacío o en un formato que no entiendo');
    return salida;
  }

  private async desdeWeb(): Promise<Noticia[]> {
    const respuesta = await (this.deps.fetchImpl ?? fetch)(URL_CALENDARIO_WEB, { signal: AbortSignal.timeout(10_000) });
    if (!respuesta.ok) throw new Error(`el calendario web respondió ${respuesta.status}`);
    return leerCalendarioWeb(await respuesta.json());
  }

  /** Calendario de la semana: MT5 primero, la web si MT5 no contesta, lo último bueno si fallan los dos. */
  async noticias(): Promise<{ noticias: Noticia[]; fuente: 'mt5' | 'web'; leido: number; aviso?: string }> {
    const ahora = this.ahora();
    if (this.cache && ahora - this.cache.leido < (this.cache.fuente === 'mt5' ? VIGENCIA_MT5_MS : VIGENCIA_WEB_MS)) {
      return { ...this.cache };
    }
    const config = await this.leerConfig();
    const monedas = [...new Set(Object.values(config.monedasPorSimbolo).flat())];
    const errores: string[] = [];
    try {
      this.cache = { noticias: await this.desdeMt5(monedas), leido: ahora, fuente: 'mt5' };
      return { ...this.cache };
    } catch (error) {
      errores.push(`MT5: ${(error as Error).message}`);
    }
    try {
      this.cache = { noticias: await this.desdeWeb(), leido: ahora, fuente: 'web' };
      return { ...this.cache, aviso: `Calendario de la web porque ${errores[0]}.` };
    } catch (error) {
      errores.push(`web: ${(error as Error).message}`);
    }
    this.ultimoError = errores.join('; ');
    if (this.cache) {
      return { ...this.cache, aviso: `No pude actualizar el calendario (${this.ultimoError}). Uso el leído a las ${new Date(this.cache.leido).toISOString()}.` };
    }
    throw new Error(`No pude leer el calendario económico (${this.ultimoError}).`);
  }

  async proximas(args: { horas?: unknown; simbolo?: unknown } = {}) {
    const config = await this.leerConfig();
    const horas = args.horas === undefined || args.horas === null ? 24 : entero(args.horas, 'horas', 1, 168);
    const simbolo = String(args.simbolo ?? '').trim();
    if (simbolo && esSintetico(simbolo)) {
      return { simbolo, noticias: [], motivo: 'Es un sintético de Deriv: las noticias no lo afectan.' };
    }
    const monedas = simbolo ? monedasDeSimbolo(simbolo, config) : null;
    const { noticias, fuente, leido, aviso } = await this.noticias();
    const ahora = this.ahora();
    const lista = noticias
      .filter((n) => cuenta(n, config) && n.momento >= ahora - config.minutosDespues * MINUTO && n.momento <= ahora + horas * 60 * MINUTO)
      .filter((n) => !monedas || monedas.length === 0 || monedas.includes(n.moneda))
      .sort((a, b) => a.momento - b.momento)
      .slice(0, 40)
      .map((n) => ({ hora_utc: new Date(n.momento).toISOString(), moneda: n.moneda, noticia: n.titulo, importancia: n.importancia }));
    return { filtroActivo: config.activo, importanciaMinima: config.importancia, fuente, leido: new Date(leido).toISOString(), ...(aviso ? { aviso } : {}), noticias: lista };
  }

  /**
   * Lo que dicen los propios bots: cada EA en pausa deja `<nombre>.noticias.txt`
   * al lado de su latido. Sólo cuentan los escritos hace menos de 2 minutos.
   */
  async pausasDeBots(): Promise<Array<{ bot: string; simbolo: string; motivo: string; cierraAbiertas: boolean }>> {
    const carpeta = dirname(this.deps.rutaConfigEa);
    let archivos: string[];
    try {
      archivos = (await readdir(carpeta)).filter((a) => a.endsWith('.noticias.txt'));
    } catch {
      return [];
    }
    const salida = [];
    for (const archivo of archivos) {
      const ruta = join(carpeta, archivo);
      try {
        if (this.ahora() - (await stat(ruta)).mtimeMs > 2 * MINUTO) continue;
        const pares = Object.fromEntries(
          (await readFile(ruta, 'utf8')).split(/\r?\n/).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
        );
        if (pares['pausa'] !== 'si') continue;
        salida.push({
          bot: archivo.replace(/\.noticias\.txt$/, ''),
          simbolo: pares['simbolo'] ?? '',
          motivo: pares['motivo'] ?? '',
          cierraAbiertas: pares['cerrar'] === 'si',
        });
      } catch {
        // Un archivo a medio escribir se lee en la próxima.
      }
    }
    return salida;
  }

  async estado(simbolo: string): Promise<EstadoSimbolo & { fuente?: string; aviso?: string; bots?: unknown[] }> {
    const config = await this.leerConfig();
    const bots = (await this.pausasDeBots()).filter((b) => !simbolo || raizSimbolo(b.simbolo) === raizSimbolo(simbolo));
    const extra = bots.length ? { bots } : {};
    if (!config.activo || esSintetico(simbolo)) return { ...estadoDeSimbolo(simbolo, [], config, this.ahora()), ...extra };
    const { noticias, fuente, aviso } = await this.noticias();
    return { ...estadoDeSimbolo(simbolo, noticias, config, this.ahora()), fuente, ...(aviso ? { aviso } : {}), ...extra };
  }

  /** null si se puede operar; si no, el motivo. Si no hay calendario, no frena (lo dice el log). */
  async bloqueoDeOrden(simbolo: string): Promise<string | null> {
    const config = await this.leerConfig();
    if (!config.activo || !config.bloquearOrdenesDelAsistente || esSintetico(simbolo)) return null;
    try {
      const estado = await this.estado(simbolo);
      return estado.pausa ? estado.motivo : null;
    } catch (error) {
      console.error('[filtro-noticias] sin calendario para frenar la orden:', (error as Error).message);
      return null;
    }
  }

  /** Lo que pide la herramienta `trader_noticias`. */
  async herramienta(args: Record<string, unknown>): Promise<unknown> {
    const accion = String(args['accion'] ?? 'proximas');
    if (accion === 'proximas') return this.proximas({ horas: args['horas'], simbolo: args['simbolo'] });
    if (accion === 'estado') {
      const simbolo = String(args['simbolo'] ?? '').trim();
      if (!simbolo) {
        const config = await this.leerConfig();
        return { filtroActivo: config.activo, botsEnPausa: await this.pausasDeBots() };
      }
      return this.estado(simbolo);
    }
    if (accion === 'configurar') {
      const cambios: Partial<ConfigNoticias> = {};
      if (args['activo'] !== undefined && args['activo'] !== null) cambios.activo = args['activo'] === true || args['activo'] === 'true';
      if (args['minutos_antes'] !== undefined && args['minutos_antes'] !== null) cambios.minutosAntes = Number(args['minutos_antes']);
      if (args['minutos_despues'] !== undefined && args['minutos_despues'] !== null) cambios.minutosDespues = Number(args['minutos_despues']);
      if (args['cerrar_abiertas'] !== undefined && args['cerrar_abiertas'] !== null) {
        cambios.cerrarAbiertas = args['cerrar_abiertas'] === true || args['cerrar_abiertas'] === 'true';
      }
      if (args['importancia'] === 'alta' || args['importancia'] === 'media') cambios.importancia = args['importancia'];
      if (args['bloquear_ordenes_asistente'] !== undefined && args['bloquear_ordenes_asistente'] !== null) {
        cambios.bloquearOrdenesDelAsistente = args['bloquear_ordenes_asistente'] === true || args['bloquear_ordenes_asistente'] === 'true';
      }
      const simbolo = String(args['simbolo'] ?? '').trim();
      const monedas = String(args['monedas'] ?? '').trim();
      if (simbolo && monedas) {
        if (esSintetico(simbolo)) throw new Error('Los sintéticos de Deriv no dependen de noticias: no llevan monedas.');
        cambios.monedasPorSimbolo = { [raizSimbolo(simbolo)]: monedas.split(',') };
      }
      const config = await this.configurar(cambios);
      return { ok: true, config, nota: 'Los bots la toman en menos de un minuto; los sintéticos de Deriv no se pausan nunca.' };
    }
    throw new Error("accion debe ser 'proximas', 'estado' o 'configurar'.");
  }
}
