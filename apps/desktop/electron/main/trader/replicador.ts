/**
 * El seguidor: la máquina que no decide nada y ejecuta lo que otra mandó.
 *
 * La decisión sigue siendo humana y sigue siendo de un solo lugar. Acá sólo
 * se traduce esa decisión al tamaño que corresponde en *esta* cuenta y se
 * manda al puente local de este terminal.
 *
 * Las tres reglas de tamaño, en orden:
 *
 * - `riesgo_pct`: el % del saldo de esta cuenta, repartido por la distancia al
 *   stop loss. Cada cuenta arriesga lo mismo en plata aunque tengan saldos
 *   distintos.
 * - `lote_fijo`: el lote puesto en esta cuenta, sin mirar nada más.
 * - `divisor`: el lote del que mandó, repartido. Mantiene la proporción entre
 *   las cuentas, que es lo que sirve cuando una es el doble que otra.
 */

import type { ReglaTamano } from '../../canales.js';
import type { MensajeReplicacion } from './replicacion.js';

export type { ReglaTamano };

export type Orden = Extract<MensajeReplicacion, { tipo: 'orden' }>;
export type Resultado = Extract<MensajeReplicacion, { tipo: 'resultado' }>;

export type DatosSimbolo = {
  /** Cuánto vale un lote completo por punto: es lo que convierte distancia en plata. */
  valorPuntoPorLote: number;
  paso: number;
  minimo: number;
};

export type ContextoTamano = {
  loteReferencia: number;
  precio: number;
  sl?: number | null;
  saldo: number;
  paso: number;
  minimo: number;
  valorPuntoPorLote: number;
};

/**
 * Cuántos lotes mandan en esta cuenta.
 *
 * Nunca se redondea hacia arriba: si por el paso del símbolo queda en el
 * medio, la diferencia se pierde hacia abajo. Arriesgar de más por redondear
 * es peor que arriesgar de menos.
 */
export function calcularLote(regla: ReglaTamano, x: ContextoTamano): number {
  let lote: number;
  if (regla.modo === 'lote_fijo') {
    lote = regla.valor;
  } else if (regla.modo === 'divisor') {
    lote = x.loteReferencia / Math.max(regla.valor, 1);
  } else {
    const distancia = x.sl ? Math.abs(x.precio - x.sl) : 0;
    // Sin stop loss no hay distancia, y sin distancia no hay riesgo que
    // calcular. Se manda el mínimo antes que dejar el riesgo sin medida.
    lote =
      distancia > 0 && x.valorPuntoPorLote > 0
        ? (x.saldo * (regla.valor / 100)) / (distancia * x.valorPuntoPorLote)
        : x.minimo;
  }
  return redondearAlPaso(lote, x.paso, x.minimo);
}

function redondearAlPaso(lote: number, paso: number, minimo: number): number {
  if (!Number.isFinite(lote) || lote <= 0) return minimo;
  const pasoSeguro = paso > 0 ? paso : 0.01;
  const abajo = Math.floor(lote / pasoSeguro) * pasoSeguro;
  // Los redondeos binarios dejan restos (0.30000000000000004); cuatro
  // decimales alcanzan para cualquier símbolo que exista.
  return Math.max(Number(abajo.toFixed(4)), minimo);
}

export type DependenciasSeguidor = {
  /** La raíz del puente local de este terminal. */
  puente: string;
  clave: string;
  instanciaId: string;
  /** De quién es la cuenta abierta en este terminal: ahí se mira la regla. */
  claveCuenta: string;
  /** La regla de tamaño de cada cuenta, por `instanciaId:login`. */
  reglas: Record<string, ReglaTamano>;
  /** Lo que este terminal informa sobre un símbolo. */
  datosSimbolo?: (simbolo: string) => Promise<DatosSimbolo>;
  /** El saldo de la cuenta que está abierta en este terminal. */
  saldoCuenta?: () => Promise<number>;
  /**
   * Mide la orden contra la estrategia activa y el guardián de esta máquina.
   * Devuelve los motivos por los que no puede salir (vacío si puede).
   */
  verificarOrden?: (orden: {
    simbolo: string;
    lado: 'compra' | 'venta';
    cantidad: number;
    precio?: number;
    stopLoss?: number;
    takeProfit?: number;
  }) => Promise<string[]>;
  fetchImpl?: typeof fetch;
};

const HISTORIAL_MAXIMO = 200;

/**
 * Ejecuta lo que el maestro mandó y devuelve lo que pasó, con la misma cara
 * sea un éxito o un error: el maestro arma el "4 de 5" con estas respuestas.
 */
export class Seguidor {
  private readonly ordenes: string[] = [];
  private readonly historial = new Set<string>();

  constructor(private readonly dependencias: DependenciasSeguidor) {}

  /**
   * Conviene que el seguidor sólo atienda cuando tiene con qué medir.
   * Una cuenta sin regla cargada no debería estar en ningún grupo.
   */
  puedeEjecutar(): boolean {
    return Boolean(this.dependencias.reglas[this.dependencias.claveCuenta]);
  }

  /**
   * La cuenta abierta puede cambiar de un día para el otro. La de-duplicación
   * de órdenes se queda en pie: sólo cambia de dónde sale la regla.
   */
  actualizar(claveCuenta: string, reglas: Record<string, ReglaTamano>): void {
    this.dependencias.claveCuenta = claveCuenta;
    this.dependencias.reglas = reglas;
  }

  async ejecutar(orden: Orden): Promise<Resultado> {
    const fallo = (detalle: string): Resultado => ({
      v: 1,
      tipo: 'resultado',
      id: orden.id,
      instanciaId: this.dependencias.instanciaId,
      ok: false,
      detalle,
    });

    if (this.historial.has(orden.id)) {
      // El hub puede reenviar si una máquina se reconecta. Ejecutar dos veces
      // una orden es abrir posición donde no iba ninguna.
      return fallo('Esta orden ya se ejecutó en esta máquina.');
    }

    try {
      const cuerpo = await this.armarCuerpo(orden);
      const respuesta = await this.pedir(this.rutaDe(orden.accion), cuerpo);
      this.apuntar(orden.id);
      return {
        v: 1,
        tipo: 'resultado',
        id: orden.id,
        instanciaId: this.dependencias.instanciaId,
        ok: true,
        detalle: respuesta.detalle ?? 'enviada',
        ...(respuesta.positionId ? { positionId: String(respuesta.positionId) } : {}),
      };
    } catch (error) {
      return fallo(error instanceof Error ? error.message : String(error));
    }
  }

  private rutaDe(accion: Orden['accion']): string {
    if (accion === 'cerrar') return '/close';
    if (accion === 'mover_sl') return '/modify';
    return '/order';
  }

  private async armarCuerpo(orden: Orden): Promise<Record<string, unknown>> {
    // Toda operación sale con la confirmación del usuario puesta: lo que la
    // autoriza es el clic del maestro, confirmado una sola vez allá.
    const base: Record<string, unknown> = { confirmacionUsuario: true };

    if (orden.accion === 'cerrar') {
      if (!orden.positionId) throw new Error('La orden vino sin la posición a cerrar.');
      return { ...base, positionId: orden.positionId };
    }

    if (orden.accion === 'mover_sl') {
      if (!orden.positionId) throw new Error('La orden vino sin la posición a mover.');
      // Sólo lo que vino: el puente toma un sl o tp vacío como "sacar el
      // stop", y mandar null sacaba el stop que no se pidió tocar.
      const sl = orden.movimiento?.sl;
      const tp = orden.movimiento?.tp;
      if (sl == null && tp == null) throw new Error('La orden vino sin stop ni objetivo a mover.');
      return {
        ...base,
        positionId: orden.positionId,
        simbolo: orden.simbolo,
        ...(sl != null ? { sl } : {}),
        ...(tp != null ? { tp } : {}),
      };
    }

    if (!orden.simbolo || !orden.lado) {
      throw new Error('La orden vino sin símbolo ni lado.');
    }
    // Cada terminal tiene una sola cuenta abierta: la regla que importa es la
    // de esa. Una cuenta sin regla no opera: quedarse quieta es lo único
    // aceptable.
    const regla = this.dependencias.reglas[this.dependencias.claveCuenta];
    if (!regla) throw new Error('Esta cuenta no tiene regla de tamaño cargada.');
    const lote = await this.tamanoPara(orden, regla);
    if (lote <= 0) throw new Error('Esta cuenta no tiene regla de tamaño cargada.');
    // Nada se replica sin SL y TP puestos en el bróker (20/12/2026).
    if (!orden.sl || !orden.tp) {
      throw new Error('La operación del maestro vino sin stop loss o take profit: no se replica sin los dos puestos en el bróker.');
    }
    if (this.dependencias.verificarOrden) {
      const motivos = await this.dependencias.verificarOrden({
        simbolo: orden.simbolo,
        lado: orden.lado,
        cantidad: lote,
        ...(orden.tipoOrden && orden.tipoOrden !== 'mercado' && orden.precio ? { precio: orden.precio } : {}),
        ...(orden.sl ? { stopLoss: orden.sl } : {}),
        ...(orden.tp ? { takeProfit: orden.tp } : {}),
      });
      if (motivos.length > 0) throw new Error(`La estrategia de esta cuenta no la deja: ${motivos.join(' ')}`);
    }
    return {
      ...base,
      simbolo: orden.simbolo,
      lado: orden.lado,
      tipo: orden.tipoOrden ?? 'mercado',
      precio: orden.precio ?? 0,
      cantidad: lote,
      stopLoss: orden.sl ?? undefined,
      takeProfit: orden.tp ?? undefined,
    };
  }

  /** El maestro dice la operación; el tamaño lo decide la cuenta de acá. */
  private async tamanoPara(orden: Orden, regla: ReglaTamano): Promise<number> {
    const simbolo = orden.simbolo as string;
    const datos = this.dependencias.datosSimbolo
      ? await this.dependencias.datosSimbolo(simbolo)
      : { valorPuntoPorLote: 0, paso: 0.01, minimo: 0.01 };
    const saldo = this.dependencias.saldoCuenta ? await this.dependencias.saldoCuenta() : 0;
    return calcularLote(regla, {
      loteReferencia: orden.loteReferencia ?? 0,
      precio: orden.precio ?? 0,
      sl: orden.sl ?? null,
      saldo,
      paso: datos.paso,
      minimo: datos.minimo,
      valorPuntoPorLote: datos.valorPuntoPorLote,
    });
  }

  private async pedir(ruta: string, cuerpo: Record<string, unknown>): Promise<{
    detalle?: string;
    positionId?: number | string;
  }> {
    const fetchImpl = this.dependencias.fetchImpl ?? fetch;
    const respuesta = await fetchImpl(`${this.dependencias.puente.replace(/\/$/, '')}${ruta}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.dependencias.clave}`,
      },
      body: JSON.stringify(cuerpo),
      signal: AbortSignal.timeout(15_000),
    });
    const datos = (await respuesta.json().catch(() => ({}))) as {
      error?: string;
      resultado?: { order?: number; deal?: number };
    };
    if (!respuesta.ok) {
      throw new Error(datos.error ?? `El puente contestó ${respuesta.status}.`);
    }
    return {
      detalle: datos.error,
      positionId: datos.resultado?.deal ?? datos.resultado?.order,
    };
  }

  private apuntar(id: string): void {
    this.historial.add(id);
    this.ordenes.push(id);
    while (this.ordenes.length > HISTORIAL_MAXIMO) {
      const viejo = this.ordenes.shift();
      if (viejo) this.historial.delete(viejo);
    }
  }
}
