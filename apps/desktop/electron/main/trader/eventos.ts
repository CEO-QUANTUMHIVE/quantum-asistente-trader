/**
 * Instrumentación mínima de eventos del trader (Bloque 1, item 9) — sólo
 * registra, no analiza nada todavía. El motor de autosabotaje (Bloque 7)
 * necesita historial real para detectar patrones ("después de dos pérdidas
 * el usuario aumenta el tamaño"); si no se registra desde ahora, no hay
 * forma de reconstruirlo seis meses después.
 *
 * Sólo una parte de estos tipos tiene un punto de disparo real hoy
 * (ACTIVO_CAMBIADO, TIMEFRAME_CAMBIADO, OPERACION_ABIERTA). El resto
 * corresponde a funcionalidad de bloques posteriores (mover stop/TP, tabs,
 * plan de trading, estado emocional, cierre de operaciones) que todavía no
 * existe — se declaran igual para que el formato de guardado no cambie el
 * día que esa funcionalidad se agregue.
 */
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { nombreSeguro } from './memoria.js';

export const TIPOS_EVENTO_TRADER = [
  'OPERACION_ABIERTA',
  'OPERACION_CERRADA',
  'STOP_MOVIDO',
  'TP_MOVIDO',
  'LOTAJE_CAMBIADO',
  'REENTRADA',
  'ACTIVO_CAMBIADO',
  'TIMEFRAME_CAMBIADO',
  'PESTANA_CAMBIADA',
  'REGLA_VIOLADA',
  'EMOCION_REPORTADA',
  'PERDIDA',
  'GANANCIA',
  'GUARDIAN_FRENO',
] as const;
export type TipoEventoTrader = (typeof TIPOS_EVENTO_TRADER)[number];

export interface EventoTrader {
  tipo: TipoEventoTrader;
  datos: Record<string, unknown>;
  cuando: string;
}

export class EventosTrader {
  private readonly archivo: string;

  constructor(directorio: string, usuario: string) {
    this.archivo = join(directorio, `${nombreSeguro(usuario)}.jsonl`);
  }

  /**
   * Registro append-only: un evento por línea, nunca reescribe lo anterior.
   * Uso esperado en el resto del código: fire-and-forget
   * (`void eventos?.registrar(...).catch(() => {})`) — un fallo acá nunca
   * debe frenar ni hacer fallar la accion real que lo dispara.
   */
  async registrar(tipo: TipoEventoTrader, datos: Record<string, unknown> = {}): Promise<void> {
    const evento: EventoTrader = { tipo, datos, cuando: new Date().toISOString() };
    await mkdir(dirname(this.archivo), { recursive: true });
    await appendFile(this.archivo, `${JSON.stringify(evento)}\n`, 'utf8');
  }

  /** Sólo para diagnóstico/tests: no hay análisis todavía (eso es Bloque 7). */
  async leerTodos(): Promise<EventoTrader[]> {
    try {
      const contenido = await readFile(this.archivo, 'utf8');
      return contenido
        .split('\n')
        .map((linea) => linea.trim())
        .filter(Boolean)
        .map((linea) => JSON.parse(linea) as EventoTrader);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  }
}
