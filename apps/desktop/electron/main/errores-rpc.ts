/**
 * Antes, `ejecutarUna()` devolvia `{error: mensaje}` para cualquier falla:
 * un timeout de RPC y un error de aplicacion eran indistinguibles para el
 * modelo. RPC_TIMEOUT y RPC_ERROR se generan del lado Python
 * (herramientas_escritorio.py, fallo de transporte antes de llegar aca o al
 * no volver la respuesta a tiempo); los otros cuatro se generan aca.
 */
export type TipoErrorHerramienta =
  | 'RPC_TIMEOUT'
  | 'RPC_ERROR'
  | 'ELECTRON_ERROR'
  | 'TRADINGVIEW_ERROR'
  | 'MT5_ERROR'
  | 'VALIDATION_ERROR';

export interface ErrorHerramientaJson {
  ok: false;
  tipo: TipoErrorHerramienta;
  tool: string;
  trace_id: string;
  mensaje: string;
}

/** Argumentos invalidos: formato, campo faltante, valor fuera de rango. */
export class ErrorValidacion extends Error {}

/** Fallo en TradingView (Desktop, Web o el MCP externo) o en no estar conectado. */
export class ErrorTradingView extends Error {}

/** Fallo en el puente local de MetaTrader 5. */
export class ErrorMt5 extends Error {}

export function tipoDeError(error: unknown): TipoErrorHerramienta {
  if (error instanceof ErrorValidacion) return 'VALIDATION_ERROR';
  if (error instanceof ErrorTradingView) return 'TRADINGVIEW_ERROR';
  if (error instanceof ErrorMt5) return 'MT5_ERROR';
  return 'ELECTRON_ERROR';
}

export function mensajeDeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Envuelve una promesa: si rechaza con un error "plano", lo reclasifica al tipo dado. */
export async function como<T>(
  promesa: Promise<T>,
  Tipo: new (mensaje: string) => ErrorTradingView | ErrorMt5,
): Promise<T> {
  try {
    return await promesa;
  } catch (error) {
    if (error instanceof ErrorValidacion || error instanceof ErrorTradingView || error instanceof ErrorMt5) {
      throw error;
    }
    throw new Tipo(mensajeDeError(error));
  }
}
