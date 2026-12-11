/**
 * El motor de voz que trae el instalador, corriendo en esta PC.
 *
 * Cada PC tiene su propio agente: lo instala la primera vez (`uv sync` baja
 * Python y las librerías exactas del lock, unos 430 MB) y lo levanta junto
 * con la app. La API de tokens escucha sólo en 127.0.0.1.
 *
 * El agente se anota en LiveKit con un nombre propio de esta PC. Con un
 * nombre compartido, LiveKit le pasa la sala de una PC al agente de otra.
 */

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';

export const PUERTO_API = 18082;
export const PUERTO_AGENTE = 18081;
const ESPERA_ARRANQUE_MS = 90_000;

export type EstadoMotor =
  | { fase: 'apagado' }
  | { fase: 'instalando' }
  | { fase: 'arrancando' }
  | { fase: 'listo' }
  | { fase: 'error'; motivo: string };

type IniciarProceso = (
  archivo: string,
  args: string[],
  opciones: { cwd: string; env: NodeJS.ProcessEnv; salida: number },
) => ChildProcess;

export type OpcionesMotorLocal = {
  /** Carpeta con pyproject.toml, uv.lock, src/ y .env. */
  directorio: string;
  uv: string;
  /** Donde quedan Python, las librerías y los logs. Fuera de la instalación. */
  datos: string;
  iniciarProceso?: IniciarProceso;
  fetchImpl?: typeof fetch;
  esperar?: (ms: number) => Promise<void>;
};

/** Con quién habla el agente: la llave de su memoria en la base. */
export function usuarioDelEquipo(
  env: NodeJS.ProcessEnv = process.env,
  usuarioWindows: () => string = () => os.userInfo().username,
): string {
  return env['QH_USUARIO']?.trim() || usuarioWindows().trim() || 'usuario';
}

/** El nombre con que el agente de esta PC se anota en LiveKit. Estable entre arranques. */
export function nombreDeAgente(datos: string): string {
  const archivo = join(datos, 'id-agente');
  let id = existsSync(archivo) ? readFileSync(archivo, 'utf8').trim() : '';
  if (!/^[a-z0-9]{8}$/.test(id)) {
    id = randomUUID().replace(/-/g, '').slice(0, 8);
    mkdirSync(datos, { recursive: true });
    writeFileSync(archivo, id, 'utf8');
  }
  return `quantum-trader-${id}`;
}

export function entornoDelMotor(
  directorio: string,
  datos: string,
  agente: string,
  base: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...base,
    UV_PROJECT_ENVIRONMENT: join(datos, 'venv'),
    UV_PYTHON_INSTALL_DIR: join(datos, 'python'),
    UV_CACHE_DIR: join(datos, 'cache'),
    // La versión con la que se probó el lock. Sólo Python bajado por uv: uno
    // del sistema puede faltarle algo y fallar de formas difíciles de ver.
    UV_PYTHON: '3.14',
    UV_PYTHON_PREFERENCE: 'only-managed',
    UV_NO_CONFIG: '1',
    API_PUERTO: String(PUERTO_API),
    API_HOST: '127.0.0.1',
    AGENTE_HTTP_PORT: String(PUERTO_AGENTE),
    LIVEKIT_AGENT_NAME: agente,
    AGENTE_PROMPT_ARCHIVO: join(directorio, 'quantum-trader-prompt.md'),
    QH_REPLICACION_DATOS: datos,
    PYTHONUTF8: '1',
    PYTHONUNBUFFERED: '1',
  };
  delete env['PYTHONHOME'];
  delete env['PYTHONPATH'];
  delete env['VIRTUAL_ENV'];
  return env;
}

function ultimaLinea(archivo: string): string {
  try {
    const lineas = readFileSync(archivo, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    return lineas.at(-1)?.slice(0, 300) ?? '';
  } catch {
    return '';
  }
}

const iniciarProcesoReal: IniciarProceso = (archivo, args, { cwd, env, salida }) =>
  spawn(archivo, args, { cwd, env, windowsHide: true, stdio: ['ignore', salida, salida] });

export class MotorLocal {
  readonly url = `http://127.0.0.1:${PUERTO_API}`;
  private estado: EstadoMotor = { fase: 'apagado' };
  private procesos: ChildProcess[] = [];
  private arranque: Promise<void> | null = null;
  private deteniendo = false;
  private readonly oyentes = new Set<() => void>();
  private readonly iniciarProceso: IniciarProceso;
  private readonly fetchImpl: typeof fetch;
  private readonly esperar: (ms: number) => Promise<void>;
  private readonly logs: string;

  constructor(private readonly opciones: OpcionesMotorLocal) {
    this.iniciarProceso = opciones.iniciarProceso ?? iniciarProcesoReal;
    this.fetchImpl = opciones.fetchImpl ?? fetch;
    this.esperar = opciones.esperar ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.logs = join(opciones.datos, 'logs');
  }

  estadoActual(): EstadoMotor {
    return this.estado;
  }

  iniciar(): Promise<void> {
    this.arranque ??= this.arrancar().catch((error: unknown) => {
      this.cambiar({ fase: 'error', motivo: error instanceof Error ? error.message : String(error) });
      this.detenerProcesos();
    });
    return this.arranque;
  }

  /** Espera a que el motor quede listo o falle, hasta `ms`. Devuelve cómo quedó. */
  async esperarListo(ms: number): Promise<EstadoMotor> {
    const final = () => this.estado.fase === 'listo' || this.estado.fase === 'error';
    if (final()) return this.estado;
    await new Promise<void>((resolver) => {
      const oyente = () => {
        if (final()) terminar();
      };
      const plazo = setTimeout(() => terminar(), ms);
      const terminar = () => {
        clearTimeout(plazo);
        this.oyentes.delete(oyente);
        resolver();
      };
      this.oyentes.add(oyente);
    });
    return this.estado;
  }

  /**
   * Si el motor se cayó (o la instalación falló sin internet), lo arranca de
   * nuevo. Se llama al tocar el orbe: sin esto, una caída dejaba el asistente
   * mudo hasta reabrir la app. Ya instalado, vuelve en ~11 s.
   */
  reiniciarSiCayo(): void {
    if (this.estado.fase !== 'error' || this.deteniendo) return;
    this.arranque = null;
    void this.iniciar();
  }

  detener(): void {
    this.deteniendo = true;
    this.detenerProcesos();
  }

  private cambiar(estado: EstadoMotor): void {
    this.estado = estado;
    this.anotar(estado.fase === 'error' ? `error: ${estado.motivo}` : estado.fase);
    for (const oyente of [...this.oyentes]) oyente();
  }

  /**
   * La app instalada no tiene consola: sin este archivo, lo que le pasó al
   * motor sólo existe en memoria y nadie lo puede leer.
   */
  private anotar(mensaje: string): void {
    try {
      mkdirSync(this.logs, { recursive: true });
      appendFileSync(join(this.logs, 'motor.log'), `${new Date().toISOString()} ${mensaje}\n`, 'utf8');
    } catch (error) {
      console.error('[motor-local] no pude escribir motor.log', error);
    }
  }

  private async arrancar(): Promise<void> {
    const { directorio, uv, datos } = this.opciones;
    mkdirSync(this.logs, { recursive: true });
    const env = entornoDelMotor(directorio, datos, nombreDeAgente(datos));

    // Cada arranque: la primera vez instala todo; después verifica en ~2 s y
    // repara si alguien borró algo.
    this.cambiar({ fase: 'instalando' });
    const logInstalacion = join(this.logs, 'instalacion.log');
    const codigo = await this.correrHastaElFinal(
      uv,
      ['sync', '--frozen', '--no-dev', '--project', directorio],
      env,
      logInstalacion,
    );
    if (codigo !== 0) {
      throw new Error(
        `La instalación del motor falló (código ${codigo}): ${ultimaLinea(logInstalacion) || 'sin detalle'}. Log: ${logInstalacion}`,
      );
    }

    this.cambiar({ fase: 'arrancando' });
    const python = join(datos, 'venv', 'Scripts', 'python.exe');
    this.lanzar('API de tokens', python, ['-m', 'motor_de_voz.api'], env, join(this.logs, 'api.log'));
    this.lanzar('agente', python, ['-m', 'motor_de_voz.agente', 'start'], env, join(this.logs, 'agente.log'));

    const limite = Date.now() + ESPERA_ARRANQUE_MS;
    while (Date.now() < limite) {
      if (this.estado.fase === 'error') return;
      if ((await this.responde(`${this.url}/api/salud`)) && (await this.responde(`http://127.0.0.1:${PUERTO_AGENTE}/`))) {
        this.cambiar({ fase: 'listo' });
        return;
      }
      await this.esperar(500);
    }
    throw new Error(`El motor no respondió en ${ESPERA_ARRANQUE_MS / 1000} s. Logs: ${this.logs}`);
  }

  private async responde(url: string): Promise<boolean> {
    try {
      const respuesta = await this.fetchImpl(url, { signal: AbortSignal.timeout(2_000) });
      return respuesta.ok;
    } catch {
      return false;
    }
  }

  /** Abre el log para el proceso y devuelve el descriptor y cómo cerrarlo una sola vez. */
  private abrirLog(archivo: string): { fd: number; cerrar: () => void } {
    const fd = openSync(archivo, 'a');
    writeFileSync(fd, `\n===== ${new Date().toISOString()} =====\n`);
    let abierto = true;
    return {
      fd,
      cerrar: () => {
        if (abierto) closeSync(fd);
        abierto = false;
      },
    };
  }

  private correrHastaElFinal(archivo: string, args: string[], env: NodeJS.ProcessEnv, log: string): Promise<number> {
    const salida = this.abrirLog(log);
    return new Promise((resolver, rechazar) => {
      const proceso = this.iniciarProceso(archivo, args, { cwd: this.opciones.directorio, env, salida: salida.fd });
      this.anotar(`${args[0]} iniciado (pid ${proceso.pid ?? '?'})`);
      this.procesos.push(proceso);
      proceso.once('error', (error) => {
        salida.cerrar();
        rechazar(new Error(`No se pudo ejecutar ${archivo}: ${error.message}`));
      });
      proceso.once('exit', (codigo, senal) => {
        this.anotar(`${args[0]} terminó (código ${codigo ?? '?'}${senal ? `, señal ${senal}` : ''})`);
        salida.cerrar();
        this.procesos = this.procesos.filter((p) => p !== proceso);
        resolver(codigo ?? -1);
      });
    });
  }

  private lanzar(nombre: string, archivo: string, args: string[], env: NodeJS.ProcessEnv, log: string): void {
    const salida = this.abrirLog(log);
    const proceso = this.iniciarProceso(archivo, args, { cwd: this.opciones.directorio, env, salida: salida.fd });
    this.anotar(`${nombre} lanzado (pid ${proceso.pid ?? '?'})`);
    this.procesos.push(proceso);
    const caido = (detalle: string) => {
      salida.cerrar();
      // Al caerse uno se apaga el otro: esa segunda caída no tiene que tapar
      // el motivo de la primera, que es el que sirve para diagnosticar.
      if (this.deteniendo || this.estado.fase === 'error') return;
      this.cambiar({
        fase: 'error',
        motivo: `El ${nombre} se cerró (${detalle}): ${ultimaLinea(log) || 'sin detalle'}. Log: ${log}`,
      });
      this.detenerProcesos();
    };
    proceso.once('error', (error) => caido(error.message));
    proceso.once('exit', (codigo) => caido(`código ${codigo ?? '?'}`));
  }

  private detenerProcesos(): void {
    const vivos = this.procesos;
    this.procesos = [];
    for (const proceso of vivos) {
      if (!proceso.pid || proceso.exitCode !== null) continue;
      // /T: el agente y uv pueden tener hijos; sin esto quedan huérfanos
      // ocupando los puertos y el próximo arranque no puede enlazar.
      spawnSync('taskkill', ['/PID', String(proceso.pid), '/T', '/F'], { windowsHide: true });
    }
  }
}
