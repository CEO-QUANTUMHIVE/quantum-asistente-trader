import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';

type EstadoMt5 = {
  cuentas: string[];
  cuentaActiva?: string;
  servidor?: string;
  moneda?: string;
  demo?: boolean;
  conectado?: boolean;
  operacionPermitida?: boolean;
};

type DependenciasMt5 = {
  ejecutable: string;
  fetchImpl?: typeof fetch;
  iniciarProceso?: (archivo: string, args: string[]) => ChildProcess;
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

  async iniciar(rutaTerminal?: string): Promise<EstadoMt5> {
    const actual = await this.estadoSeguro();
    if (actual) return actual;
    if (!existsSync(this.deps.ejecutable)) {
      throw new Error('El componente local de MT5 no está incluido en esta compilación.');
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
    for (let intento = 0; intento < 10; intento += 1) {
      await new Promise((resolver) => setTimeout(resolver, 1000));
      const estado = await this.estadoSeguro();
      if (estado) return estado;
      if (this.proceso.exitCode !== null) {
        throw new Error(`El puente local falló al iniciarse: ${stderr || 'sin detalle'}`);
      }
    }
    const motivo = this.ultimoErrorSalud ?? stderr.trim();
    throw new Error(
      motivo
        ? `El puente local no pudo enlazarse con el terminal MT5 abierto: ${motivo}`
        : 'El puente local no pudo enlazarse con el terminal MT5 abierto.',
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

  async enviarOrdenDemo(datos: Record<string, unknown>): Promise<unknown> {
    return this.pedir('/order', datos);
  }

  cerrar(): void {
    this.proceso?.kill();
    this.proceso = null;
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
