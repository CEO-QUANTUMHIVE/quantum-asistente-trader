/**
 * El guardián de la cuenta: corre en el proceso principal, no en el modelo.
 *
 * Cada pocos segundos mira la cuenta abierta en MT5 contra los límites de la
 * estrategia activa (pérdida diaria y drawdown, los valores de la estrategia,
 * nada fijo). Si alguno se tocó, cierra todas las posiciones abiertas, frena
 * los bots y congela la cuenta: hasta el día siguiente del bróker por pérdida
 * diaria, y sin vencimiento por drawdown. Mientras esté congelada, ninguna
 * orden sale por la app (lo mira `servicio.ts`), y si un bot o una mano abre
 * algo igual, se vuelve a cerrar en la siguiente pasada.
 *
 * Ninguna herramienta del modelo lo apaga ni descongela: no hay herramienta
 * para eso. Pedido de Sergio, 19/12/2026: que opere solo, con los límites de
 * la estrategia de cada trader.
 */

import type { MemoriaTrader } from './memoria.js';
import type { Mt5Local } from './mt5-local.js';
import { configuracionDeEstrategia, motivoParaFrenar, type AlmacenLimites } from './limites-estrategia.js';

/** TRADE_RETCODE_DONE: el bróker ejecutó el pedido. Cualquier otro código, no. */
const RETCODE_HECHO = 10009;

export interface DependenciasGuardian {
  almacen: AlmacenLimites;
  memoria: Pick<MemoriaTrader, 'estrategia'>;
  puente: Pick<Mt5Local, 'disponible' | 'riesgo' | 'cerrarPosicion'>;
  /** Frena todos los bots del terminal. */
  detenerBots?: () => Promise<void>;
  /**
   * Posiciones abiertas sin SL o sin TP en el bróker (un EA propio o una mano
   * que abrió sin protección). Se avisa una vez por ticket; no se cierran solas.
   */
  sinProteccion?: (evento: { cuenta: string; posiciones: Array<{ ticket: number; simbolo: string; falta: string }> }) => void;
  /** Para la bitácora de eventos y el log. */
  avisar?: (evento: { cuenta: string; motivo: string; cerradas: number; fallidas: string[] }) => void;
  intervaloMs?: number;
}

export interface Revision {
  estado: 'sin_estrategia' | 'sin_limites' | 'sin_mt5' | 'en_regla' | 'frenada';
  motivo?: string;
  cerradas?: number;
  fallidas?: string[];
}

export class GuardianCuenta {
  private temporizador: ReturnType<typeof setInterval> | null = null;
  private revisando = false;
  private readonly avisadasSinProteccion = new Set<number>();
  private readonly deps: DependenciasGuardian;

  constructor(deps: DependenciasGuardian) {
    this.deps = deps;
  }

  iniciar(): void {
    if (this.temporizador) return;
    this.temporizador = setInterval(() => {
      void this.revisar().catch((error) => {
        console.error('[guardian-cuenta]', error instanceof Error ? error.message : error);
      });
    }, this.deps.intervaloMs ?? 15_000);
  }

  detener(): void {
    if (this.temporizador) clearInterval(this.temporizador);
    this.temporizador = null;
  }

  async revisar(): Promise<Revision> {
    if (this.revisando) return { estado: 'en_regla' };
    this.revisando = true;
    try {
      return await this.revisarUnaVez();
    } finally {
      this.revisando = false;
    }
  }

  private revisarProteccion(datos: { cuenta: string; posiciones: Array<{ ticket: number; simbolo?: string; sl?: number; tp?: number }> }): void {
    if (!this.deps.sinProteccion) return;
    const nuevas = datos.posiciones
      .filter((p) => (p.sl === 0 || p.tp === 0) && !this.avisadasSinProteccion.has(p.ticket))
      .map((p) => ({
        ticket: p.ticket,
        simbolo: p.simbolo ?? '',
        falta: p.sl === 0 && p.tp === 0 ? 'stop loss y take profit' : p.sl === 0 ? 'stop loss' : 'take profit',
      }));
    for (const p of nuevas) this.avisadasSinProteccion.add(p.ticket);
    if (nuevas.length > 0) this.deps.sinProteccion({ cuenta: datos.cuenta, posiciones: nuevas });
  }

  private async revisarUnaVez(): Promise<Revision> {
    const { almacen, memoria, puente } = this.deps;
    const nombre = await almacen.estrategiaActiva();
    if (!nombre) return { estado: 'sin_estrategia' };
    const entrada = await memoria.estrategia(nombre);
    const limites = configuracionDeEstrategia(entrada?.datos).limites;
    if (limites.perdidaDiariaMaxPct === undefined && limites.drawdownMaxPct === undefined) {
      return { estado: 'sin_limites' };
    }
    if (!(await puente.disponible())) return { estado: 'sin_mt5' };

    const datos = await puente.riesgo('');
    this.revisarProteccion(datos);
    const referencia = await almacen.referencia(datos.cuenta, datos.balance);
    const yaCongelada = await almacen.congelada(datos.cuenta, datos.diaServidor);
    const nuevo = yaCongelada ? null : motivoParaFrenar(limites, datos, referencia);
    if (!yaCongelada && !nuevo) return { estado: 'en_regla' };

    const motivo = yaCongelada ?? nuevo!.motivo;
    if (nuevo) await almacen.congelar(datos.cuenta, datos.diaServidor, nuevo.motivo, nuevo.permanente);
    // Primero los bots, para que no vuelvan a abrir mientras se cierra.
    if (nuevo && this.deps.detenerBots) {
      await this.deps.detenerBots().catch(() => {});
    }
    let cerradas = 0;
    const fallidas: string[] = [];
    for (const posicion of datos.posiciones) {
      try {
        const respuesta = await puente.cerrarPosicion({ positionId: String(posicion.ticket), confirmacionUsuario: true });
        // El puente contesta aunque el bróker rechace el cierre (mercado cerrado,
        // Algo Trading apagado): sólo el código dice si la posición se cerró.
        const resultado = (respuesta as { resultado?: { retcode?: unknown; comment?: unknown } } | null)?.resultado;
        if (resultado?.retcode === RETCODE_HECHO) cerradas += 1;
        else fallidas.push(`${posicion.ticket}: el bróker no la cerró (${String(resultado?.retcode ?? 'sin código')} ${String(resultado?.comment ?? '')})`.trim());
      } catch (error) {
        fallidas.push(`${posicion.ticket}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (nuevo || cerradas > 0 || fallidas.length > 0) {
      this.deps.avisar?.({ cuenta: datos.cuenta, motivo, cerradas, fallidas });
    }
    return { estado: 'frenada', motivo, cerradas, fallidas };
  }
}
