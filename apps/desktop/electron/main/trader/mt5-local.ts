import { execFile, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { tmpdir } from 'node:os';
import { limpiarMeiViejas } from './limpiar-mei.js';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import { promisify } from 'node:util';

const ejecutarArchivo = promisify(execFile);

/**
 * Cuánto esperamos a que el puente frío enlace con el terminal MT5.
 * Medido en vivo el 2026-10-01: 4,4 s con MT5 abierto y más de 15 s con MT5
 * cerrado (el puente tiene que lanzar el terminal y, si hace falta, pasar la
 * auto-actualización). La ventana vieja de 10 intentos (10 s) se rendía antes
 * de tiempo y mostraba rojo mientras el puente iba a levantar.
 */
const TIEMPO_MAXIMO_ESPERA_MS = 45_000;

/**
 * Saca del puerto al puente huérfano de una corrida anterior. Su token ya no
 * es el nuestro (responde 401) y, mientras siga escuchando, el proceso nuevo
 * no puede enlazar: sin esto, un intento fallido dejaba la conexión muerta
 * hasta reiniciar la compu.
 */
async function liberarPuertoPorDefecto(puerto: number): Promise<void> {
  if (process.platform !== 'win32' || !Number.isInteger(puerto)) return;
  await ejecutarArchivo('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-Command',
    `(Get-NetTCPConnection -LocalPort ${puerto} -State Listen -ErrorAction SilentlyContinue`
      + ' | Select-Object -ExpandProperty OwningProcess -Unique'
      + ' | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue })',
  ], { timeout: 8_000, windowsHide: true });
  await new Promise((resolver) => setTimeout(resolver, 400));
}

/** Lo que devuelve el puente en `/riesgo`. "Hoy" es el día del servidor del bróker. */
export interface RiesgoMt5 {
  cuenta: string;
  demo: boolean;
  balance: number;
  equity: number;
  resultadoCerradoHoy: number;
  operacionesHoy: number;
  posicionesAbiertas: number;
  posiciones: Array<{
    ticket: number; simbolo: string; magico: number; volumen: number; flotante: number; sl?: number; tp?: number;
    /** Desde el puente de la 0.7.2 (supervisor de riesgo). */
    precioApertura?: number; lado?: 'compra' | 'venta';
  }>;
  moneda?: string;
  horaServidor: number;
  /** AAAA-MM-DD del servidor del bróker. */
  diaServidor: string;
  /** null si se pidió sin símbolo (el guardián mira la cuenta entera). */
  simbolo: SimboloMt5 | null;
  bid: number | null;
  ask: number | null;
}

export type EstadoMt5 = {
  cuentas: string[];
  cuentaActiva?: string;
  servidor?: string;
  moneda?: string;
  demo?: boolean;
  conectado?: boolean;
  operacionPermitida?: boolean;
};

/** Las reglas del símbolo en el bróker conectado. Distancias en puntos. */
export interface ResultadoBot {
  /** Operaciones cerradas, con comisión y swap. */
  neta: number;
  operaciones: number;
  ganadoras: number;
  drawdown: number;
  abiertas: number;
  flotante: number;
  /** Sólo si se pidió `detalle`: cada operación cerrada, en orden, como [posición, neto]. */
  detalle?: Array<[number, number]>;
}

export type SimboloMt5 = {
  simbolo: string;
  punto: number;
  digitos: number;
  loteMinimo: number;
  loteMaximo: number;
  lotePaso: number;
  distanciaMinima: number;
  spread: number;
  /** Cuánto vale un punto con 1 lote, en la moneda de la cuenta. */
  valorPunto: number;
};

type DependenciasMt5 = {
  ejecutable: string;
  fetchImpl?: typeof fetch;
  iniciarProceso?: (archivo: string, args: string[]) => ChildProcess;
  /** Inyectable para tests: en producción libera el puerto por PowerShell. */
  liberarPuerto?: (puerto: number) => Promise<void>;
  puerto?: number;
  token?: string;
  rutaTerminal?: string;
};

/** Inicia y consume el acompañante local de MT5. Nunca recibe claves del broker. */
export class Mt5Local {
  private readonly fetchImpl: typeof fetch;
  private readonly puerto: number;
  private readonly token: string;
  private proceso: ChildProcess | null = null;
  private ultimoErrorSalud: string | null = null;

  constructor(private readonly deps: DependenciasMt5) {
    this.fetchImpl = deps.fetchImpl ?? fetch;
    this.puerto = deps.puerto ?? 18765;
    this.token = deps.token ?? randomUUID();
  }

  get url(): string {
    return `http://127.0.0.1:${this.puerto}`;
  }

  /**
   * La clave con la que este terminal le habla al acompañante local.
   *
   * La necesita el panel multi-cuentas, que pregunta por las cuentas y por
   * las autorizaciones sin pasar por acá. Sólo de lectura desde fuera: el
   * setter no existe.
   */
  get clave(): string {
    return this.token;
  }

  async iniciar(rutaTerminal?: string): Promise<EstadoMt5> {
    const actual = await this.estadoSeguro();
    if (actual) return actual;
    if (!existsSync(this.deps.ejecutable)) {
      throw new Error('El componente local de MT5 no está incluido en esta compilación.');
    }
    // Algo respondió en el puerto y no fuimos nosotros: un huérfano de una
    // corrida anterior. Sin liberarlo, el proceso nuevo no puede enlazar.
    try {
      await (this.deps.liberarPuerto ?? liberarPuertoPorDefecto)(this.puerto);
    } catch {
      // Si no se pudo liberar, el intento posterior mostrará el motivo real.
    }
    // Las copias que dejó el puente al cerrarse a la fuerza llenan el disco.
    if (!this.deps.iniciarProceso) {
      const limpias = await limpiarMeiViejas(tmpdir());
      if (limpias.borradas > 0) {
        console.log(`[mt5-local] borré ${limpias.borradas} carpetas _MEI viejas del puente (${Math.round(limpias.bytes / 1e6)} MB)`);
      }
    }
    const iniciar = this.deps.iniciarProceso ?? ((archivo: string, args: string[]) =>
      spawn(archivo, args, { windowsHide: true, stdio: 'pipe' }));
    const args = ['--port', String(this.puerto), '--token', this.token];
    const ruta = rutaTerminal ?? this.deps.rutaTerminal;
    if (ruta) {
      args.push('--path', ruta);
    }
    this.ultimoErrorSalud = null;
    this.proceso = iniciar(this.deps.ejecutable, args);
    let stderr = '';
    if (this.proceso.stderr) {
      this.proceso.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
    }
    const limite = Date.now() + TIEMPO_MAXIMO_ESPERA_MS;
    while (Date.now() < limite) {
      await new Promise((resolver) => setTimeout(resolver, 1000));
      const estado = await this.estadoSeguro();
      if (estado) return estado;
      if (this.proceso.exitCode !== null) {
        const detalle = stderr.trim() || 'sin detalle';
        this.cerrar();
        throw new Error(`El puente local falló al iniciarse: ${detalle}`);
      }
    }
    const motivo = this.ultimoErrorSalud ?? stderr.trim();
    // Un fallo nunca deja el proceso vivo: sería un huérfano que toma el
    // puerto y traba el siguiente intento.
    this.cerrar();
    throw new Error(
      motivo
        ? `El puente local no pudo enlazarse con el terminal MT5 abierto: ${motivo}`
        : `El puente local no pudo enlazarse con el terminal MT5 abierto (esperé ${TIEMPO_MAXIMO_ESPERA_MS / 1000} s).`,
    );
  }

  async disponible(): Promise<boolean> {
    return Boolean(await this.estadoSeguro());
  }

  async estado(): Promise<EstadoMt5> {
    return this.pedir<EstadoMt5>('/health');
  }

  async prepararOrden(datos: Record<string, unknown>): Promise<unknown> {
    return this.pedir('/preview', datos);
  }

  async simbolo(nombre: string): Promise<SimboloMt5> {
    return this.pedir<SimboloMt5>('/simbolo', { simbolo: nombre });
  }

  /** Comisión + swap + cargos por posición, negativos cuando cuestan. */
  async costos(desde: string, hasta: string): Promise<Record<string, number>> {
    return (await this.pedir<{ costos: Record<string, number> }>('/costos', { desde, hasta })).costos;
  }

  /** Lo que hizo cada bot (por número mágico) en la cuenta abierta. */
  async resultados(magicos: number[], detalle = false): Promise<{ cuenta: string; resultados: Record<string, ResultadoBot> }> {
    return this.pedir('/resultados', { magicos, ...(detalle ? { detalle: true } : {}) });
  }

  /**
   * Manda la orden a la cuenta abierta en el terminal, demo o real. El puente
   * exige `confirmacionUsuario` y, en una real, que la cuenta esté autorizada
   * desde el panel. Se llamaba `enviarOrdenDemo`, y no era sólo demo.
   */
  async enviarOrden(datos: Record<string, unknown>): Promise<unknown> {
    return this.pedir('/order', datos);
  }

  /** Saldo, equity, resultado y operaciones del día, y precio y valor del punto del símbolo. */
  async riesgo(simbolo: string): Promise<RiesgoMt5> {
    return this.pedir<RiesgoMt5>('/riesgo', { simbolo });
  }

  /** Cierra una posición entera o una parte (`cantidad` en lotes). */
  async cerrarPosicion(datos: Record<string, unknown>): Promise<unknown> {
    return this.pedir('/close', datos);
  }

  /** Mueve el stop loss y/o el take profit de una posición abierta. */
  async modificarPosicion(datos: Record<string, unknown>): Promise<unknown> {
    return this.pedir('/modify', datos);
  }

  cerrar(): void {
    const proceso = this.proceso;
    this.proceso = null;
    if (!proceso || proceso.exitCode !== null) return;
    if (process.platform === 'win32' && proceso.pid) {
      // El .exe de PyInstaller es un lanzador con el puente de verdad como hijo:
      // kill() mata sólo al lanzador y deja el puente vivo, con el puerto tomado
      // y su .exe trabado para el próximo instalador. Se busca al hijo por
      // nombre y NO con `taskkill /T`: el terminal MT5 que levanta el puente
      // también cuelga de ese árbol, y cerrar la app no puede cerrarlo.
      spawnSync('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-Command',
        `Get-CimInstance Win32_Process -Filter "ParentProcessId=${proceso.pid} AND Name='${basename(this.deps.ejecutable)}'"`
          + ' | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }',
      ], { windowsHide: true, timeout: 8_000 });
    }
    proceso.kill();
  }

  private async estadoSeguro(): Promise<EstadoMt5 | null> {
    try {
      return await this.estado();
    } catch (error) {
      this.ultimoErrorSalud = error instanceof Error ? error.message : String(error);
      return null;
    }
  }

  private async pedir<T = unknown>(ruta: string, datos?: Record<string, unknown>): Promise<T> {
    const respuesta = await this.fetchImpl(`${this.url}${ruta}`, {
      method: datos ? 'POST' : 'GET',
      headers: {
        Authorization: `Bearer ${this.token}`,
        ...(datos ? { 'Content-Type': 'application/json' } : {}),
      },
      body: datos ? JSON.stringify(datos) : undefined,
      signal: AbortSignal.timeout(ruta === '/health' ? 7000 : 12000),
    });
    const cuerpo = await respuesta.json() as T & { error?: string };
    if (!respuesta.ok) throw new Error(cuerpo.error ?? `MT5 respondió ${respuesta.status}.`);
    return cuerpo;
  }
}
