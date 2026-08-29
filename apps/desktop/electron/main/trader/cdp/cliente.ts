import WebSocket from 'ws';
import { ObjetivoCdp, RespuestaCdp } from './tipos.js';

export class ClienteCdp {
  private socket: WebSocket | null = null;
  private secuencia = 0;
  private readonly pendientes = new Map<number, { resolver: (valor: unknown) => void; rechazar: (error: Error) => void }>();

  constructor(
    private readonly nombre: string,
    private readonly buscadorObjetivo: (objetivos: ObjetivoCdp[]) => ObjetivoCdp | null,
    private readonly fetchImpl: typeof fetch = fetch
  ) {}

  async disponible(): Promise<boolean> {
    try {
      return Boolean(await this.objetivo());
    } catch {
      return false;
    }
  }

  async objetivo(): Promise<ObjetivoCdp | null> {
    const respuesta = await this.fetchImpl('http://127.0.0.1:9222/json/list', {
      signal: AbortSignal.timeout(1500),
    });
    if (!respuesta.ok) return null;
    const objetivos = (await respuesta.json()) as ObjetivoCdp[];
    return this.buscadorObjetivo(objetivos);
  }

  async conectar(): Promise<WebSocket> {
    if (this.socket?.readyState === WebSocket.OPEN) return this.socket;
    const objetivo = await this.objetivo();
    if (!objetivo?.webSocketDebuggerUrl) throw new Error(`TradingView Desktop no expuso el objetivo: ${this.nombre}`);
    
    const socket = new WebSocket(objetivo.webSocketDebuggerUrl);
    await new Promise<void>((resolver, rechazar) => {
      const tiempo = setTimeout(() => rechazar(new Error('TradingView tardó demasiado en responder.')), 3500);
      socket.once('open', () => { clearTimeout(tiempo); resolver(); });
      socket.once('error', (error) => { clearTimeout(tiempo); rechazar(error); });
    });
    
    socket.on('message', (datos) => this.alMensaje(String(datos)));
    socket.on('close', () => { if (this.socket === socket) this.socket = null; });
    this.socket = socket;
    await this.enviar('Runtime.enable', {});
    return socket;
  }

  async enviar(method: string, params: Record<string, unknown>): Promise<unknown> {
    const socket = await this.conectar();
    const id = ++this.secuencia;
    const promesa = new Promise<unknown>((resolver, rechazar) => {
      this.pendientes.set(id, { resolver, rechazar });
      setTimeout(() => {
        if (this.pendientes.delete(id)) rechazar(new Error(`TradingView no respondió a ${method}.`));
      }, 5000);
    });
    socket.send(JSON.stringify({ id, method, params }));
    return promesa;
  }

  private alMensaje(texto: string): void {
    const mensaje = JSON.parse(texto) as RespuestaCdp;
    if (mensaje.id === undefined) return;
    const pendiente = this.pendientes.get(mensaje.id);
    if (!pendiente) return;
    this.pendientes.delete(mensaje.id);
    if (mensaje.error) pendiente.rechazar(new Error(mensaje.error.message ?? 'Error CDP'));
    else pendiente.resolver(mensaje.result);
  }

  cerrar(): void {
    this.socket?.close();
    this.socket = null;
  }
}
