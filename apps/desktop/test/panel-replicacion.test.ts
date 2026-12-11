import { describe, expect, it, vi } from 'vitest';
import { PanelReplicacion } from '../electron/main/trader/panel-replicacion.js';

describe('PanelReplicacion', () => {
  it('un error del hub (motor apagado) no se lanza como excepción', () => {
    // Sin oyente de 'error', EventEmitter lo lanzaba: en Electron eso abría un
    // cuadro modal que congelaba el proceso principal entero.
    const avisos = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const panel = new PanelReplicacion({
      motorUrl: 'http://127.0.0.1:1',
      claveProducto: 'clave',
      usuario: 'u',
      nombre: 'n',
      instanciaId: 'i',
      puenteUrl: 'http://127.0.0.1:2',
      puenteClave: 'p',
      rutaReglas: 'no-existe.json',
    });
    const hub = (panel as unknown as { hub: NodeJS.EventEmitter }).hub;
    const rechazo = Object.assign(new AggregateError([], ''), { code: 'ECONNREFUSED' });

    expect(() => hub.emit('error', rechazo)).not.toThrow();
    expect(() => hub.emit('error', rechazo)).not.toThrow();
    // El mismo motivo una sola vez: el hub reintenta solo y llenaría el log.
    expect(avisos).toHaveBeenCalledTimes(1);
    expect(String(avisos.mock.calls[0])).toContain('ECONNREFUSED');
    avisos.mockRestore();
  });
});
