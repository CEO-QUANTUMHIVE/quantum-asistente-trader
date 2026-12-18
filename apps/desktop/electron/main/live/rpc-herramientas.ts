/**
 * El metodo RPC por el que el agente de voz le pide herramientas a la app.
 *
 * El agente (`herramientas_escritorio.py`) le hace `perform_rpc` al PRIMER
 * participante que entra a la sala. Si ese participante no registro este
 * metodo, LiveKit contesta `Method not supported at destination` (codigo
 * 1400) para TODAS las herramientas, y el modelo no tiene forma de saber por
 * que. El renderer (`src/orbe/sesion-remota.ts`) siempre lo registro; la
 * sesion del proceso main (`SesionLive`) no, y es la que usan `fotografiar`,
 * el canal IPC `conectar`, "probar voz" y `scripts/probar-sesion-motor-voz.ts`.
 *
 * Con esto ningun cliente de la app entra a una sala sin contestar el metodo:
 * o ejecuta la herramienta, o devuelve un error tipado que dice que cliente
 * era y por que no puede.
 */

export const METODO_HERRAMIENTAS = 'quantum.desktop.tool';

export type EjecutarHerramienta = (
  nombre: string,
  args: Record<string, unknown>,
) => Promise<string>;

type Pedido = { nombre?: unknown; args?: unknown; trace_id?: unknown };

function errorTipado(
  tipo: 'ELECTRON_ERROR' | 'VALIDATION_ERROR',
  tool: string,
  traceId: string,
  mensaje: string,
): string {
  return JSON.stringify({ ok: false, tipo, tool, trace_id: traceId, mensaje });
}

/**
 * Contesta un pedido de herramienta que llego por RPC.
 *
 * `cliente` aparece en el mensaje de error: cuando algo sale mal, el log del
 * worker dice que cliente de la app recibio el pedido.
 */
export async function atenderPedidoHerramienta(
  payload: string,
  ejecutar: EjecutarHerramienta | undefined,
  cliente: string,
): Promise<string> {
  let pedido: Pedido;
  try {
    pedido = JSON.parse(payload) as Pedido;
  } catch (error) {
    const motivo = error instanceof Error ? error.message : String(error);
    return errorTipado('VALIDATION_ERROR', '', '', `Pedido de herramienta invalido: ${motivo}`);
  }
  const traceId = typeof pedido?.trace_id === 'string' ? pedido.trace_id : '';
  const nombre = typeof pedido?.nombre === 'string' ? pedido.nombre : '';
  if (!nombre.trim()) {
    return errorTipado('VALIDATION_ERROR', '', traceId, 'Falta el nombre de la herramienta.');
  }
  if (!ejecutar) {
    return errorTipado(
      'ELECTRON_ERROR',
      nombre,
      traceId,
      `El cliente "${cliente}" de la app esta en la sala pero no ejecuta herramientas.`,
    );
  }
  const args =
    pedido.args !== null && typeof pedido.args === 'object' && !Array.isArray(pedido.args)
      ? { ...(pedido.args as Record<string, unknown>) }
      : {};
  // Igual que sesion-remota.ts: trace_id viaja como un campo mas de args.
  if (traceId) args['_trace_id'] = traceId;
  try {
    return await ejecutar(nombre, args);
  } catch (error) {
    const motivo = error instanceof Error ? error.message : String(error);
    return errorTipado('ELECTRON_ERROR', nombre, traceId, motivo);
  }
}
