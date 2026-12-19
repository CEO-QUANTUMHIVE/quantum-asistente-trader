/**
 * El cerebro de la sección Multi-cuentas.
 *
 * Junta tres cosas que ya existen por separado: el pasillo (`HubReplicacion`),
 * el que ejecuta (`Seguidor`) y la cara del servidor (`/api/replicacion`).
 *
 * Un solo lugar para responder "¿qué hay?" y "ejecutá en el grupo". El
 * proceso principal sólo lo llama desde los canales IPC; no sabe nada del
 * pasillo.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import type {
  EstadoReplicacion,
  GrupoReplicacion,
  InstanciaReplicacion,
  OrdenReplicacion,
  ReglaTamano,
  ResultadoReplicacion,
} from '../../canales.js';
import { Seguidor, type DependenciasSeguidor } from './replicador.js';
import { HubReplicacion, type CuentaInstancia } from './replicacion.js';

/** Cuánto se espera a que contesten las máquinas antes de dar el número por bueno. */
const ESPERA_RESULTADOS_MS = 20_000;

export type OrdenPanel = OrdenReplicacion;

/** Lo que el puente local sabe de su terminal. */
type SaludPuente = {
  cuentas: string[];
  cuentaActiva?: string;
  servidor?: string;
  moneda?: string;
  demo: boolean;
  conectado: boolean;
};

export type OpcionesPanel = {
  motorUrl: string;
  claveProducto: string;
  usuario: string;
  nombre: string;
  instanciaId: string;
  puenteUrl: string;
  puenteClave: string;
  rutaReglas: string;
  /** Límites de la estrategia activa y guardián de esta máquina. */
  verificarOrden?: DependenciasSeguidor['verificarOrden'];
  fetchImpl?: typeof fetch;
  retrasar?: (ms: number) => Promise<void>;
};

export class PanelReplicacion {
  private readonly hub: HubReplicacion;
  private readonly seguidor: Seguidor;
  private readonly reglas: Record<string, ReglaTamano>;
  private grupos: GrupoReplicacion[] = [];
  private conectado = false;
  private contador = 0;
  /** La salud del puente, traída una vez y usada mientras dure vigente. */
  private salud: SaludPuente = { cuentas: [], demo: true, conectado: false };
  private autorizadas: string[] = [];

  constructor(private readonly opciones: OpcionesPanel) {
    this.reglas = this.leerReglas();
    this.seguidor = new Seguidor({
      puente: opciones.puenteUrl,
      clave: opciones.puenteClave,
      instanciaId: opciones.instanciaId,
      claveCuenta: '',
      reglas: this.reglas,
      fetchImpl: opciones.fetchImpl,
      // Sin datos del símbolo no se puede convertir la distancia al stop en
      // plata. Un riesgo mal medido es peor que no medirlo: por eso el valor
      // por defecto es 0, lo que deja a `riesgo_pct` en el lote mínimo.
      datosSimbolo: async () => ({ valorPuntoPorLote: 0, paso: 0.01, minimo: 0.01 }),
      saldoCuenta: async () => 0,
      ...(opciones.verificarOrden ? { verificarOrden: opciones.verificarOrden } : {}),
    });
    this.hub = new HubReplicacion({
      url: opciones.motorUrl,
      claveProducto: opciones.claveProducto,
      usuario: opciones.usuario,
      nombre: opciones.nombre,
      instanciaId: opciones.instanciaId,
      cuentas: [],
      retrasar: opciones.retrasar,
    });
    this.hub.on('estados', (estado) => {
      this.conectado = Boolean((estado as { online?: boolean }).online);
    });
    this.hub.on('orden', (mensaje) => void this.atenderOrden(mensaje as OrdenPanel));
    // Sin este oyente, un 'error' de un EventEmitter se lanza como excepción:
    // con el motor apagado (ECONNREFUSED), Electron abría un cuadro modal que
    // congelaba el proceso principal entero, motor de voz incluido. Se anota
    // sólo cuando cambia el motivo, porque el hub reintenta solo cada tanto.
    this.hub.on('error', (error) => {
      const motivo = error instanceof Error ? `${error.name}: ${error.message || (error as { code?: string }).code}` : String(error);
      if (motivo === this.ultimoError) return;
      this.ultimoError = motivo;
      console.warn('[replicacion] sin conexión con el motor:', motivo);
    });
  }

  /** El último motivo por el que el hub no pudo conectar, para no repetirlo en el log. */
  private ultimoError = '';

  arrancar(): void {
    if (!this.opciones.motorUrl) return;
    this.hub.conectar();
    void this.refrescar();
  }

  detener(): void {
    this.hub.desconectar();
  }

  /**
   * Trae todo lo que el panel muestra: la salud del puente (cuentas reales),
   * las autorizaciones que ya hay, y los grupos que quedaron armados.
   */
  async refrescar(): Promise<void> {
    await this.refrescarSalud();
    this.hub.cambiarCuentas(this.cuentas());
    await this.refrescarAutorizaciones();
    await this.refrescarGrupos();
  }

  async estado(): Promise<EstadoReplicacion> {
    await this.refrescar();
    const remotas = await this.instanciasRemotas();
    return {
      motorConfigurado: Boolean(this.opciones.motorUrl),
      conectado: this.conectado,
      instanciaId: this.opciones.instanciaId,
      nombre: this.opciones.nombre,
      instancias: [
        { instanciaId: this.opciones.instanciaId, nombre: this.opciones.nombre, online: true, cuentas: this.cuentas() },
        ...remotas.filter((i) => i.instanciaId !== this.opciones.instanciaId),
      ],
      grupos: this.grupos,
      reglas: { ...this.reglas },
      autorizadasLive: [...this.autorizadas],
    };
  }

  async guardarGrupo(grupo: Partial<GrupoReplicacion> & { nombre: string }): Promise<GrupoReplicacion> {
    const guardado = await this.pedir<GrupoReplicacion>('/api/replicacion/grupos', {
      method: 'POST',
      body: JSON.stringify(grupo),
    });
    await this.refrescarGrupos();
    return guardado;
  }

  async borrarGrupo(grupoId: string): Promise<void> {
    await this.pedir<unknown>(`/api/replicacion/grupos/${encodeURIComponent(grupoId)}`, {
      method: 'DELETE',
    });
    await this.refrescarGrupos();
  }

  /** Guarda la regla de tamaño de una cuenta. Queda en este equipo. */
  guardarRegla(clave: string, regla: ReglaTamano | null): void {
    if (regla) this.reglas[clave] = regla;
    else delete this.reglas[clave];
    this.escribirReglas();
    this.seguidor.actualizar(this.salud.cuentaActiva ?? '', this.reglas);
  }

  async autorizarLive(login: string): Promise<{ autorizada: boolean; motivo?: string }> {
    try {
      const respuesta = await this.pedirPuente<{ autorizada?: boolean }>('/autorizar', {
        login,
        confirmacionUsuario: true,
      });
      const ok = Boolean(respuesta.autorizada);
      if (ok) this.autorizadas.push(login);
      return { autorizada: ok };
    } catch (error) {
      return { autorizada: false, motivo: error instanceof Error ? error.message : String(error) };
    }
  }

  /**
   * El botón: manda la orden al grupo y espera cuánto tardan en contestar.
   *
   * Lo que no conteste en el tiempo queda como no respondió. Nunca se queda
   * esperando para siempre: un "5 de 5" sin tiempo no significa nada.
   */
  async ejecutar(orden: OrdenPanel): Promise<ResultadoReplicacion[]> {
    this.seguidor.actualizar(this.salud.cuentaActiva ?? '', this.reglas);
    const grupo = this.grupos.find((g) => g.grupoId === orden.grupoId);
    const miembros = grupo?.miembros ?? [];
    const propias = miembros.filter((m) => m.instanciaId === this.opciones.instanciaId);
    const remotas = miembros.filter((m) => m.instanciaId !== this.opciones.instanciaId);

    const resultados: ResultadoReplicacion[] = [];

    // La cuenta de acá es una cuenta más del grupo: ejecuta igual que las demás.
    if (propias.length > 0) {
      const propio = await this.seguidor.ejecutar(orden);
      resultados.push({ instanciaId: this.opciones.instanciaId, ok: propio.ok, detalle: propio.detalle });
    }
    if (remotas.length === 0) return resultados;

    return await new Promise<ResultadoReplicacion[]>((resolver) => {
      let reloj: ReturnType<typeof setTimeout> | undefined;
      const alLlegar = (mensaje: unknown): void => {
        const r = mensaje as { id?: string; instanciaId?: string; ok?: boolean; detalle?: string };
        if (r.id !== orden.id || !r.instanciaId) return;
        if (resultados.some((x) => x.instanciaId === r.instanciaId)) return;
        resultados.push({ instanciaId: r.instanciaId, ok: Boolean(r.ok), detalle: r.detalle ?? '' });
        if (resultados.length >= remotas.length) terminar();
      };
      const terminar = (): void => {
        if (reloj) clearTimeout(reloj);
        this.hub.off('resultado', alLlegar);
        for (const miembro of remotas) {
          if (!resultados.some((r) => r.instanciaId === miembro.instanciaId)) {
            resultados.push({ instanciaId: miembro.instanciaId, ok: false, detalle: 'No contestó a tiempo.' });
          }
        }
        resolver(resultados);
      };
      this.hub.on('resultado', alLlegar);
      this.hub.publicar(orden);
      reloj = setTimeout(terminar, ESPERA_RESULTADOS_MS);
    });
  }

  /** Para armar ids de orden que no se repitan entre reinicios. */
  siguienteId(): string {
    this.contador += 1;
    return `orden-${Date.now()}-${this.contador}`;
  }

  /** El nombre de esta máquina en el pasillo: quién firmó la orden. */
  instancia(): string {
    return this.opciones.instanciaId;
  }

  private async atenderOrden(orden: OrdenPanel): Promise<void> {
    // El hub ya filtra por organización y por grupo; esto es la segunda puerta.
    const resultado = await this.seguidor.ejecutar(orden);
    this.hub.publicar(resultado);
  }

  private cuentas(): CuentaInstancia[] {
    const servidor = this.salud.servidor ?? '';
    const demo = this.salud.demo;
    return this.salud.cuentas.map((login) => ({
      login,
      servidor,
      demo,
      // Sin un nombre del bróker que traiga el terminal, la cuenta se muestra
      // por su número: nunca se inventa un apodo.
      nombre: login,
    }));
  }

  private async refrescarSalud(): Promise<void> {
    try {
      const salud = await this.pedirPuente<SaludPuente>('/health', {}, 'GET');
      this.salud = {
        cuentas: Array.isArray(salud.cuentas) ? salud.cuentas.map(String) : [],
        cuentaActiva: salud.cuentaActiva === undefined ? undefined : String(salud.cuentaActiva),
        servidor: salud.servidor,
        moneda: salud.moneda,
        demo: Boolean(salud.demo),
        conectado: Boolean(salud.conectado),
      };
    } catch {
      // Puente caído o MT5 cerrado: el panel lo muestra como desconectado.
      this.salud = { cuentas: [], demo: true, conectado: false };
    }
  }

  private async refrescarAutorizaciones(): Promise<void> {
    try {
      const datos = await this.pedirPuente<{ cuentas?: Array<{ login?: string }> }>(
        '/autorizaciones',
        {},
        'GET',
      );
      this.autorizadas = (datos.cuentas ?? []).map((c) => String(c.login ?? ''));
    } catch {
      // Sin puente no hay qué autorizar; el panel lo muestra vacío.
      this.autorizadas = [];
    }
  }

  private async refrescarGrupos(): Promise<void> {
    const datos = await this.pedirGrupos();
    this.grupos = datos.grupos;
  }

  private async instanciasRemotas(): Promise<InstanciaReplicacion[]> {
    const datos = await this.pedirGrupos();
    return datos.instancias;
  }

  private async pedirGrupos(): Promise<{ instancias: InstanciaReplicacion[]; grupos: GrupoReplicacion[] }> {
    if (!this.opciones.motorUrl) return { instancias: [], grupos: this.grupos };
    try {
      const datos = await this.pedir<{ instancias?: InstanciaReplicacion[]; grupos?: GrupoReplicacion[] }>(
        '/api/replicacion/grupos',
        { method: 'GET' },
      );
      return { instancias: datos.instancias ?? [], grupos: datos.grupos ?? [] };
    } catch {
      // El motor apagado no es un error de la app: se ve como "nadie conectado".
      return { instancias: [], grupos: this.grupos };
    }
  }

  private async pedir<T>(ruta: string, init: RequestInit): Promise<T> {
    const respuesta = await (this.opciones.fetchImpl ?? fetch)(
      `${this.opciones.motorUrl.replace(/\/$/, '')}${ruta}`,
      {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          'X-Clave-Producto': this.opciones.claveProducto,
        },
      },
    );
    if (!respuesta.ok) throw new Error(`El motor contestó ${respuesta.status}.`);
    return (await respuesta.json()) as T;
  }

  private async pedirPuente<T>(ruta: string, cuerpo: Record<string, unknown>, metodo = 'POST'): Promise<T> {
    const respuesta = await (this.opciones.fetchImpl ?? fetch)(
      `${this.opciones.puenteUrl.replace(/\/$/, '')}${ruta}`,
      {
        method: metodo,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.opciones.puenteClave}`,
        },
        ...(metodo === 'GET' ? {} : { body: JSON.stringify(cuerpo) }),
        signal: AbortSignal.timeout(10_000),
      },
    );
    const datos = (await respuesta.json().catch(() => ({}))) as T & { error?: string };
    if (!respuesta.ok) throw new Error(datos.error ?? `El puente contestó ${respuesta.status}.`);
    return datos;
  }

  private leerReglas(): Record<string, ReglaTamano> {
    try {
      const datos = JSON.parse(readFileSync(this.opciones.rutaReglas, 'utf-8')) as Record<string, ReglaTamano>;
      return datos && typeof datos === 'object' ? datos : {};
    } catch {
      return {};
    }
  }

  private escribirReglas(): void {
    try {
      mkdirSync(dirname(this.opciones.rutaReglas), { recursive: true });
      writeFileSync(this.opciones.rutaReglas, JSON.stringify(this.reglas, null, 2), 'utf-8');
    } catch {
      // Sin dónde escribir, la regla vive hasta el próximo reinicio.
    }
  }
}
