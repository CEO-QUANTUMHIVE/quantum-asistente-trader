import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, writeSync } from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { entornoDelMotor, MotorLocal, nombreDeAgente, usuarioDelEquipo } from './motor-local.js';

function carpeta(): string {
  return mkdtempSync(join(os.tmpdir(), 'motor-local-'));
}

type Guion = { escribe?: string; sale?: number };

/** Procesos de mentira: cada llamada sigue el guion del programa que se pidió. */
function procesosFalsos(guiones: Record<string, Guion>) {
  const lanzados: { args: string[]; proceso: EventEmitter & { exitCode: number | null } }[] = [];
  const iniciar = (_archivo: string, args: string[], opciones: { salida: number }) => {
    const clave = args.includes('sync') ? 'uv' : args.includes('motor_de_voz.api') ? 'api' : 'agente';
    const guion = guiones[clave] ?? {};
    const proceso = Object.assign(new EventEmitter(), { exitCode: null as number | null });
    lanzados.push({ args, proceso });
    if (guion.escribe) writeSync(opciones.salida, `${guion.escribe}\n`);
    if (guion.sale !== undefined) {
      setTimeout(() => {
        proceso.exitCode = guion.sale!;
        proceso.emit('exit', guion.sale);
      }, 0);
    }
    return proceso as unknown as ChildProcess;
  };
  return { iniciar, lanzados };
}

const responde = (ok: boolean) => (async () => ({ ok })) as unknown as typeof fetch;

describe('usuarioDelEquipo', () => {
  it('usa QH_USUARIO si está, si no el usuario de Windows', () => {
    expect(usuarioDelEquipo({ QH_USUARIO: ' nico ' }, () => 'sergio')).toBe('nico');
    expect(usuarioDelEquipo({}, () => 'sergio')).toBe('sergio');
  });
});

describe('nombreDeAgente', () => {
  it('es propio de la PC y no cambia entre arranques', () => {
    const datos = carpeta();
    const primero = nombreDeAgente(datos);
    expect(primero).toMatch(/^quantum-trader-[a-z0-9]{8}$/);
    expect(nombreDeAgente(datos)).toBe(primero);
    expect(nombreDeAgente(carpeta())).not.toBe(primero);
  });
});

describe('entornoDelMotor', () => {
  it('fija puertos, host local y agente, y saca el Python ajeno', () => {
    const env = entornoDelMotor('C:/motor', 'C:/datos', 'quantum-trader-ab12cd34', {
      PATH: 'x',
      PYTHONHOME: 'C:/Python27',
    });
    expect(env['API_HOST']).toBe('127.0.0.1');
    expect(env['API_PUERTO']).toBe('18082');
    expect(env['AGENTE_HTTP_PORT']).toBe('18081');
    expect(env['LIVEKIT_AGENT_NAME']).toBe('quantum-trader-ab12cd34');
    expect(env['AGENTE_PROMPT_ARCHIVO']).toBe(join('C:/motor', 'quantum-trader-prompt.md'));
    expect(env['PYTHONHOME']).toBeUndefined();
    expect(env['PATH']).toBe('x');
  });
});

describe('MotorLocal', () => {
  const opciones = (iniciar: ReturnType<typeof procesosFalsos>['iniciar'], ok: boolean) => ({
    directorio: carpeta(),
    uv: 'uv.exe',
    datos: carpeta(),
    iniciarProceso: iniciar,
    fetchImpl: responde(ok),
    // Cede el turno a los temporizadores: así llegan las caídas simuladas.
    esperar: () => new Promise<void>((r) => setTimeout(r, 0)),
  });

  it('instala, lanza API y agente, y queda listo cuando los dos responden', async () => {
    const { iniciar, lanzados } = procesosFalsos({ uv: { sale: 0 } });
    const motor = new MotorLocal(opciones(iniciar, true));
    await motor.iniciar();
    expect(motor.estadoActual()).toEqual({ fase: 'listo' });
    expect(lanzados.map((l) => l.args.join(' '))).toEqual([
      expect.stringContaining('sync --frozen --no-dev'),
      '-m motor_de_voz.api',
      '-m motor_de_voz.agente start',
    ]);
  });

  it('si la instalación falla, el error trae el motivo que dejó uv', async () => {
    const { iniciar } = procesosFalsos({ uv: { escribe: 'error: no hay conexión a internet', sale: 2 } });
    const motor = new MotorLocal(opciones(iniciar, false));
    await motor.iniciar();
    const estado = motor.estadoActual();
    expect(estado.fase).toBe('error');
    expect(estado.fase === 'error' && estado.motivo).toContain('no hay conexión a internet');
  });

  it('si el agente se cae al arrancar, el motivo es el del agente', async () => {
    const { iniciar } = procesosFalsos({
      uv: { sale: 0 },
      agente: { escribe: "ModuleNotFoundError: No module named 'psycopg'", sale: 1 },
    });
    const motor = new MotorLocal(opciones(iniciar, false));
    await motor.iniciar();
    const estado = motor.estadoActual();
    expect(estado.fase).toBe('error');
    expect(estado.fase === 'error' && estado.motivo).toMatch(/agente se cerró.*psycopg/);
  });

  it('si se cayó, reiniciarSiCayo lo vuelve a levantar', async () => {
    let intentos = 0;
    const { iniciar: base } = procesosFalsos({ uv: { sale: 0 } });
    const iniciar: typeof base = (archivo, args, opciones) => {
      const esAgente = args.includes('motor_de_voz.agente');
      if (esAgente && intentos++ === 0) {
        return procesosFalsos({ agente: { escribe: 'se corto la luz', sale: 1 } }).iniciar(archivo, args, opciones);
      }
      return base(archivo, args, opciones);
    };
    let sano = false;
    const motor = new MotorLocal({
      ...opciones(iniciar, true),
      fetchImpl: (async () => ({ ok: sano })) as unknown as typeof fetch,
    });
    await motor.iniciar();
    expect(motor.estadoActual().fase).toBe('error');

    sano = true;
    motor.reiniciarSiCayo();
    expect(await motor.esperarListo(60_000)).toEqual({ fase: 'listo' });
  });

  it('esperarListo devuelve apenas queda listo, sin agotar el plazo', async () => {
    const { iniciar } = procesosFalsos({ uv: { sale: 0 } });
    const motor = new MotorLocal(opciones(iniciar, true));
    const espera = motor.esperarListo(60_000);
    void motor.iniciar();
    expect(await espera).toEqual({ fase: 'listo' });
  });
});
