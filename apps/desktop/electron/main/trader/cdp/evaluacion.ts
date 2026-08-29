import { ClienteCdp } from './cliente.js';
import { RespuestaCdp } from './tipos.js';

export async function evaluarEnCliente(cliente: ClienteCdp, expression: string, awaitPromise = false): Promise<unknown> {
  const respuesta = await cliente.enviar('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
  const resultado = respuesta as RespuestaCdp['result'];
  if (resultado?.exceptionDetails) {
    throw new Error(resultado.exceptionDetails.exception?.description ?? resultado.exceptionDetails.text ?? 'TradingView rechazó la acción.');
  }
  return resultado?.result?.value;
}
