/**
 * Instalar la versión nueva solo cuando no hay nada en juego.
 *
 * Pedido de Sergio (20/12/2026): las dos PC se instalan y se actualizan a la
 * vez cada vez que cambia el código, pero nunca mientras haya posiciones
 * abiertas. Las dos PC siguen el mismo feed de GitHub (quantum-trader-descargas)
 * y buscan cada 30 minutos, así que quedan en la misma versión sin hablar
 * entre ellas: no hace falta abrir nada en la red local.
 *
 * Con la versión ya bajada, mira cada minuto: si MT5 dice 0 posiciones
 * abiertas y la app no está en medio de algo (una prueba de bot, una orden
 * preparada), instala y reabre la app. Si no se puede saber cuántas
 * posiciones hay, espera: no saber es no.
 *
 * Cerrar la app no cierra MetaTrader: los bots siguen y sus SL/TP están en el
 * bróker. Se apaga con QH_ACTUALIZAR_SOLO=0.
 */

export interface DependenciasActualizacion {
  /** Posiciones abiertas en MT5, o null si no se puede saber. */
  posicionesAbiertas: () => Promise<number | null>;
  /** Un motivo si la app está en medio de algo; null si está libre. */
  ocupada: () => Promise<string | null>;
  instalar: () => void;
  registrar?: (texto: string) => void;
  esperar?: (ms: number) => Promise<void>;
  cadaMs?: number;
}

export type Decision = { instalar: true } | { instalar: false; motivo: string };

export async function decidir(deps: Pick<DependenciasActualizacion, 'posicionesAbiertas' | 'ocupada'>): Promise<Decision> {
  let abiertas: number | null;
  try {
    abiertas = await deps.posicionesAbiertas();
  } catch {
    abiertas = null;
  }
  if (abiertas === null) return { instalar: false, motivo: 'no se puede saber si hay posiciones abiertas' };
  if (abiertas > 0) return { instalar: false, motivo: `hay ${abiertas} posiciones abiertas` };
  const ocupada = await deps.ocupada().catch(() => 'no se pudo revisar si la app está ocupada');
  if (ocupada) return { instalar: false, motivo: ocupada };
  return { instalar: true };
}

export class ActualizacionSegura {
  private esperando = false;

  constructor(private readonly deps: DependenciasActualizacion) {}

  /** Llamar cuando la versión nueva ya está bajada. Vuelve cuando instala. */
  async cuandoSePueda(version: string): Promise<void> {
    if (this.esperando) return;
    this.esperando = true;
    const esperar = this.deps.esperar ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    let ultimoMotivo = '';
    try {
      for (;;) {
        const d = await decidir(this.deps);
        if (d.instalar) {
          this.deps.registrar?.(`instalo la ${version}: no hay posiciones abiertas`);
          this.deps.instalar();
          return;
        }
        if (d.motivo !== ultimoMotivo) {
          this.deps.registrar?.(`la ${version} espera: ${d.motivo}`);
          ultimoMotivo = d.motivo;
        }
        await esperar(this.deps.cadaMs ?? 60_000);
      }
    } finally {
      this.esperando = false;
    }
  }
}

export function actualizarSolo(env: NodeJS.ProcessEnv): boolean {
  return (env['QH_ACTUALIZAR_SOLO'] ?? '1').trim() !== '0';
}
