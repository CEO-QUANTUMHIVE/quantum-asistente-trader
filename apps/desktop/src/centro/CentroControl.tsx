import { useCallback, useEffect, useState } from 'react';
import { PestanaBots } from './PestanaBots.js';

type Pestana =
  | 'resumen'
  | 'memoria'
  | 'operaciones'
  | 'reglas'
  | 'conocimiento'
  | 'eventos'
  | 'bitacora'
  | 'bots'
  | 'multi';

/**
 * Lo que el pasillo multi-cuentas cuenta sobre este equipo y los demás.
 *
 * Estos tipos viven acá y no se importan de `electron/`: el panel es una
 * ventana más, y arrastrar el archivo de canales arrastraría todo lo que hay
 * del otro lado del puente.
 */
type ReglaTamano =
  | { modo: 'riesgo_pct'; valor: number }
  | { modo: 'lote_fijo'; valor: number }
  | { modo: 'divisor'; valor: number };

type CuentaReplicacion = {
  login: string;
  servidor: string;
  demo: boolean;
  nombre: string;
};

type InstanciaReplicacion = {
  instanciaId: string;
  nombre: string;
  online: boolean;
  cuentas: CuentaReplicacion[];
};

type GrupoReplicacion = {
  grupoId: string;
  nombre: string;
  miembros: Array<{ instanciaId: string; login: string }>;
};

type EstadoReplicacion = {
  motorConfigurado: boolean;
  conectado: boolean;
  instanciaId: string;
  nombre: string;
  instancias: InstanciaReplicacion[];
  grupos: GrupoReplicacion[];
  reglas: Record<string, ReglaTamano>;
  autorizadasLive: string[];
  motivo?: string;
};

type ResultadoReplicacion = {
  instanciaId: string;
  ok: boolean;
  detalle: string;
};

interface EntradaMemoria {
  id: string;
  categoria: string;
  contenido: string;
  etiquetas: string[];
  creadaEn: string;
}

interface DiaBitacora {
  fecha: string;
  profit: number;
  operaciones: number;
  ganadoras: number;
  perdedoras: number;
  nota?: string;
  psicologia?: string;
  errores?: string[];
  planRespetado?: boolean;
}

interface ErrorRecurrente {
  error: string;
  dias: number;
  fechas: string[];
}

interface DiaMalo {
  fecha: string;
  profit: number;
  operaciones: number;
  nota?: string;
  psicologia?: string;
  errores?: string[];
}

interface ResumenBitacora {
  desde: string;
  hasta: string;
  operaciones: number;
  profit: number;
  operacionesSinComisiones?: number;
  ganadoras: number;
  perdedoras: number;
  rachaGanadora: number;
  rachaPerdedora: number;
  mejorDia: string | null;
  peorDia: string | null;
  dias: DiaBitacora[];
  erroresRecurrentes: ErrorRecurrente[];
  diasMalos: DiaMalo[];
  /** Saldo contra el que se calcula el % de cada día. */
  balance?: number;
  moneda?: string;
  /** true = MT5 no contestó ahora: estos números salen del diario guardado. */
  desactualizado?: boolean;
  momentoLectura?: string;
  motivoLectura?: string;
}

interface OperacionBitacora {
  positionId: string;
  simbolo: string;
  lado: string;
  volumen: number;
  profit: number;
  cerradaEn: string;
  motivoCierre?: string;
  anotacion?: { nota: string; emocion?: string; setup?: string; reglasVioladas?: string[] };
}

interface DetalleDia {
  fecha: string;
  profit: number;
  operaciones: number;
  ganadoras: number;
  perdedoras: number;
  nota?: string;
  psicologia?: string;
  errores?: string[];
  planRespetado?: boolean;
  operacionesDetalle: OperacionBitacora[];
  /** Saldo contra el que va el % de este día. */
  balance?: number;
  moneda?: string;
  /** true = MT5 no contestó: esto salió del diario guardado. */
  desactualizado?: boolean;
  momentoLectura?: string;
  motivoLectura?: string;
}

interface RespuestaBitacora {
  error?: string;
}

interface EventoTrader {
  tipo: string;
  datos: Record<string, unknown>;
  cuando: string;
}

interface EstadoConexiones {
  vm: string;
  tradingViewDesktop: { estado: string; titulo: string; detalle: string };
  mt5: { estado: string; titulo: string; detalle: string; cuentas: string[] };
}

const TEMAS_CONOCIMIENTO = [
  'psicologia', 'disciplina', 'gestion_riesgo', 'estructura_mercado',
  'accion_precio', 'indicadores', 'sesiones', 'errores_comunes',
  'multi_temporalidad', 'volumen', 'glosario',
];

export function CentroControl() {
  const [pestana, setPestana] = useState<Pestana>('resumen');
  const [memoria, setMemoria] = useState<EntradaMemoria[]>([]);
  const [eventos, setEventos] = useState<EventoTrader[]>([]);
  const [conexiones, setConexiones] = useState<EstadoConexiones | null>(null);
  const [replicacion, setReplicacion] = useState<EstadoReplicacion | null>(null);
  const [bitacora, setBitacora] = useState<ResumenBitacora | null>(null);
  const [errorBitacora, setErrorBitacora] = useState<string | null>(null);
  const [mes, setMes] = useState<{ anio: number; mes: number }>(() => {
    const hoy = new Date();
    return { anio: hoy.getFullYear(), mes: hoy.getMonth() };
  });
  const [diaAbierto, setDiaAbierto] = useState<string | null>(null);
  const [detalle, setDetalle] = useState<{ cargando: boolean; error?: string; datos?: DetalleDia }>({
    cargando: false,
  });

  const cargarDatos = useCallback(async () => {
    try {
      const [mem, ev, est, bit, rep] = await Promise.all([
        window.qh.centroMemoria(100),
        window.qh.centroEventos(),
        window.qh.centroEstado(),
        window.qh.centroBitacora({ accion: 'resumen', dias: 365 }),
        window.qh.replicacionEstado().catch(() => null),
      ]);
      setMemoria(mem.entradas);
      setEventos(ev.eventos);
      setConexiones(est.conexiones as EstadoConexiones | null);
      setReplicacion(rep as EstadoReplicacion | null);
      if (bit && typeof bit === 'object' && 'error' in bit) {
        // MT5 caído o sin parear: se muestra y ya. Un mes en blanco se leería
        // igual que "no operaste", que es justamente lo que hay que evitar.
        setBitacora(null);
        setErrorBitacora(String((bit as RespuestaBitacora).error));
      } else {
        setBitacora(bit as unknown as ResumenBitacora);
        setErrorBitacora(null);
      }
    } catch {
      // ignore
    }
  }, []);

  const abrirDia = useCallback(async (fecha: string) => {
    setDiaAbierto(fecha);
    setDetalle({ cargando: true });
    try {
      const res = await window.qh.centroBitacora({ accion: 'dia', fecha });
      if (res && typeof res === 'object' && 'error' in res) {
        setDetalle({ cargando: false, error: String((res as RespuestaBitacora).error) });
      } else {
        setDetalle({ cargando: false, datos: res as unknown as DetalleDia });
      }
    } catch (error) {
      setDetalle({ cargando: false, error: error instanceof Error ? error.message : String(error) });
    }
  }, []);

  useEffect(() => { cargarDatos(); }, [cargarDatos]);

  /**
   * Después de anotar desde el panel hay que refrescar las dos cosas a la vez:
   * el día abierto (ahí apareció el error nuevo) y el resumen (ahí se cuentan
   * los errores recurrentes). Si sólo se refrescara una, el panel diría algo
   * distinto de lo que está guardado.
   */
  const recargarTrasAnotar = useCallback(async () => {
    await cargarDatos();
    if (diaAbierto) await abrirDia(diaAbierto);
  }, [cargarDatos, abrirDia, diaAbierto]);

  const pestanas: { id: Pestana; label: string }[] = [
    { id: 'resumen', label: 'Resumen' },
    { id: 'memoria', label: 'Memoria' },
    { id: 'operaciones', label: 'Operaciones' },
    { id: 'reglas', label: 'Reglas' },
    { id: 'conocimiento', label: 'Conocimiento' },
    { id: 'eventos', label: 'Eventos' },
    { id: 'bitacora', label: 'Bitácora' },
    { id: 'bots', label: 'Trading algorítmico' },
    { id: 'multi', label: 'Multi-cuentas' },
  ];

  return (
    <div className="centro">
      <header className="centro-header">
        <h1>Quantum Trader — Centro de Control</h1>
        <button className="centro-refresh" onClick={cargarDatos}>↻ Actualizar</button>
      </header>

      <nav className="centro-tabs">
        {pestanas.map((p) => (
          <button
            key={p.id}
            className={`centro-tab ${pestana === p.id ? 'activa' : ''}`}
            onClick={() => setPestana(p.id)}
          >
            {p.label}
          </button>
        ))}
      </nav>

      <main className="centro-contenido">
        {pestana === 'resumen' && <PestanaResumen conexiones={conexiones} memoria={memoria} eventos={eventos} />}
        {pestana === 'memoria' && <PestanaMemoria entradas={memoria} />}
        {pestana === 'operaciones' && <PestanaOperaciones entradas={memoria} />}
        {pestana === 'reglas' && <PestanaReglas entradas={memoria} />}
        {pestana === 'conocimiento' && <PestanaConocimiento />}
        {pestana === 'eventos' && <PestanaEventos eventos={eventos} />}
        {pestana === 'bitacora' && (
          <PestanaBitacora
            resumen={bitacora}
            error={errorBitacora}
            mes={mes}
            setMes={setMes}
            diaAbierto={diaAbierto}
            detalle={detalle}
            onAbrirDia={abrirDia}
            memoria={memoria}
            recargarTrasAnotar={recargarTrasAnotar}
          />
        )}
        {pestana === 'bots' && <PestanaBots />}
        {pestana === 'multi' && (
          <PestanaMulti estado={replicacion} onRecargar={() => void cargarDatos()} />
        )}
      </main>
    </div>
  );
}

function PestanaMulti({ estado, onRecargar }: {
  estado: EstadoReplicacion | null;
  onRecargar: () => void;
}) {
  const [grupoSel, setGrupoSel] = useState('');
  const [accion, setAccion] = useState<'abrir' | 'cerrar' | 'mover_sl'>('abrir');
  const [simbolo, setSimbolo] = useState('EURUSD');
  const [lado, setLado] = useState<'compra' | 'venta'>('compra');
  const [lote, setLote] = useState('0.10');
  const [sl, setSl] = useState('');
  const [tp, setTp] = useState('');
  const [posicion, setPosicion] = useState('');
  const [corriendo, setCorriendo] = useState(false);
  const [resultados, setResultados] = useState<ResultadoReplicacion[]>([]);
  const [aviso, setAviso] = useState<string | null>(null);
  const [nombreGrupo, setNombreGrupo] = useState('');
  const [elegidas, setElegidas] = useState<string[]>([]);

  if (!estado) return <div className="centro-vacio">Cargando el pasillo…</div>;

  if (!estado.motorConfigurado) {
    return (
      <div className="centro-card">
        <h3>Multi-cuentas</h3>
        <p className="centro-vacio">
          Esta instalación no tiene el pasillo configurado, así que no hay otras
          máquinas con las que hablar. La sección existe pero no manda nada a
          ningún lado: no hay ningún grupo conectado.
        </p>
        {estado.motivo && <p className="centro-err">{estado.motivo}</p>}
      </div>
    );
  }

  const cuentasPlanas = estado.instancias.flatMap((instancia) => {
    // Un id en la celda de "Máquina" no dice nada: si la máquina no mandó
    // nombre (cliente viejo), se muestra su id antes que una celda vacía.
    const conNombre = { ...instancia, nombre: instancia.nombre || instancia.instanciaId };
    return conNombre.cuentas.map((cuenta) => ({ instancia: conNombre, cuenta }));
  });
  const online = estado.instancias.filter((i) => i.online);

  const claveDe = (instanciaId: string, login: string) => `${instanciaId}:${login}`;

  const alternarElegida = (clave: string) =>
    setElegidas((prev) => (prev.includes(clave) ? prev.filter((c) => c !== clave) : [...prev, clave]));

  const crearGrupo = async () => {
    const nombre = nombreGrupo.trim();
    if (!nombre) { setAviso('Poné un nombre al grupo.'); return; }
    if (elegidas.length < 2) { setAviso('Un grupo necesita al menos dos cuentas.'); return; }
    const miembros = elegidas.map((clave) => {
      const [instanciaId, login] = clave.split(':');
      return { instanciaId: instanciaId ?? '', login: login ?? '' };
    });
    const guardado = await window.qh.replicacionGuardarGrupo({ nombre, miembros });
    if (!guardado) { setAviso('El motor no guardó el grupo. Mirá que esté conectado.'); return; }
    setNombreGrupo('');
    setElegidas([]);
    setAviso(null);
    onRecargar();
  };

  const ejecutar = async () => {
    const grupo = estado.grupos.find((g) => g.grupoId === grupoSel);
    if (!grupo) { setAviso('Elegí un grupo.'); return; }
    setAviso(null);
    setCorriendo(true);
    setResultados([]);
    const numero = (t: string) => (t.trim() ? Number(t) : undefined);
    try {
      const res = await window.qh.replicacionEjecutar({
        v: 1,
        tipo: 'orden',
        id: `panel-${Date.now()}`,
        grupoId: grupo.grupoId,
        origen: estado.instanciaId,
        accion,
        simbolo: simbolo.trim().toUpperCase(),
        lado,
        tipoOrden: 'mercado',
        loteReferencia: numero(lote),
        sl: numero(sl) ?? null,
        tp: numero(tp) ?? null,
        positionId: posicion.trim() || undefined,
        movimiento: { sl: numero(sl) ?? null, tp: numero(tp) ?? null },
      });
      setResultados(res);
    } catch (error) {
      setAviso(error instanceof Error ? error.message : String(error));
    } finally {
      setCorriendo(false);
    }
  };

  const necesitaPosicion = accion !== 'abrir';

  return (
    <div className="centro-multi">
      {!estado.conectado && (
        <div className="centro-card">
          <p className="centro-aviso-lectura">
            No estoy conectado al pasillo. Las demás máquinas no van a ver este
            equipo hasta que la conexión vuelva.
            {estado.motivo ? ` (${estado.motivo})` : ''}
          </p>
        </div>
      )}

      <div className="centro-card">
        <h3>Máquinas conectadas</h3>
        {cuentasPlanas.length === 0 ? (
          <p className="centro-vacio">Ninguna cuenta a la vista todavía.</p>
        ) : (
          <table className="centro-tabla">
            <thead>
              <tr>
                <th>Máquina</th>
                <th>Cuenta</th>
                <th>Estado</th>
                <th>Regla de tamaño</th>
                <th>Dinero real</th>
              </tr>
            </thead>
            <tbody>
              {cuentasPlanas.map(({ instancia, cuenta }) => {
                const clave = claveDe(instancia.instanciaId, cuenta.login);
                const propia = instancia.instanciaId === estado.instanciaId;
                const autorizada = estado.autorizadasLive.includes(cuenta.login);
                return (
                  <tr key={clave}>
                    <td>
                      <span className={`centro-dot ${instancia.online ? 'centro-ok' : 'centro-err'}`} />
                      {instancia.nombre}
                    </td>
                    <td>
                      {cuenta.login}
                      <span className="centro-badge">{cuenta.servidor || '—'}</span>
                      {cuenta.demo && <span className="centro-badge">demo</span>}
                    </td>
                    <td>{instancia.online ? 'en línea' : 'desconectada'}</td>
                    <td>
                      {propia ? (
                        <EditorRegla
                          regla={estado.reglas[clave]}
                          onGuardar={(regla) => {
                            void window.qh.replicacionGuardarRegla(clave, regla).then(onRecargar);
                          }}
                        />
                      ) : (
                        <ReglaResumen regla={estado.reglas[clave]} />
                      )}
                    </td>
                    <td>
                      {cuenta.demo ? (
                        '—'
                      ) : autorizada ? (
                        <span className="centro-ok">autorizada</span>
                      ) : (
                        <button
                          className="centro-refresh"
                          onClick={() => void window.qh.replicacionAutorizarLive(cuenta.login).then((r) => {
                            setAviso(r.autorizada ? null : (r.motivo ?? 'No se pudo autorizar.'));
                            onRecargar();
                          })}
                        >
                          Autorizar
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <p className="centro-fecha">
          Sólo se puede autorizar una cuenta de este equipo: la de otra máquina
          la autoriza quien está sentado ahí.
        </p>
      </div>

      <div className="centro-grid">
        <div className="centro-card">
          <h3>Grupos</h3>
          {estado.grupos.length === 0 ? (
            <p className="centro-vacio">Todavía no hay grupos armados.</p>
          ) : (
            <ul className="centro-lista">
              {estado.grupos.map((g) => (
                <li key={g.grupoId} className="centro-entrada">
                  <div className="centro-entrada-header">
                    <strong>{g.nombre}</strong>
                    <button
                      className="centro-refresh"
                      onClick={() => void window.qh.replicacionBorrarGrupo(g.grupoId).then(onRecargar)}
                    >
                      Borrar
                    </button>
                  </div>
                  <span className="centro-entrada-texto">
                    {g.miembros.length} cuenta{g.miembros.length === 1 ? '' : 's'}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="centro-card">
          <h3>Grupo nuevo</h3>
          {online.length === 0 && (
            <p className="centro-vacio">Ninguna máquina en línea para armar el grupo.</p>
          )}
          <input
            className="centro-filtro"
            placeholder="Nombre del grupo"
            value={nombreGrupo}
            onChange={(e) => setNombreGrupo(e.target.value)}
          />
          <ul className="centro-lista">
            {cuentasPlanas
              .filter(({ instancia }) => instancia.online)
              .map(({ instancia, cuenta }) => {
                const clave = claveDe(instancia.instanciaId, cuenta.login);
                return (
                  <li key={clave} className="centro-entrada">
                    <label>
                      <input
                        type="checkbox"
                        checked={elegidas.includes(clave)}
                        onChange={() => alternarElegida(clave)}
                      />{' '}
                      {instancia.nombre} — {cuenta.login}
                      {cuenta.demo ? ' (demo)' : ''}
                    </label>
                  </li>
                );
              })}
          </ul>
          <button className="centro-refresh" onClick={() => void crearGrupo()}>Crear grupo</button>
        </div>
      </div>

      <div className="centro-card">
        <h3>Ejecutar en el grupo</h3>
        <div className="centro-filtros">
          <select
            className="centro-filtro"
            value={grupoSel}
            onChange={(e) => setGrupoSel(e.target.value)}
          >
            <option value="">Elegí un grupo…</option>
            {estado.grupos.map((g) => (
              <option key={g.grupoId} value={g.grupoId}>
                {g.nombre} ({g.miembros.length})
              </option>
            ))}
          </select>
          <select
            className="centro-filtro"
            value={accion}
            onChange={(e) => setAccion(e.target.value as 'abrir' | 'cerrar' | 'mover_sl')}
          >
            <option value="abrir">Abrir</option>
            <option value="cerrar">Cerrar</option>
            <option value="mover_sl">Mover SL / TP</option>
          </select>
        </div>

        <div className="centro-filtros">
          <input className="centro-filtro" value={simbolo} onChange={(e) => setSimbolo(e.target.value)} placeholder="Símbolo" />
          <select className="centro-filtro" value={lado} onChange={(e) => setLado(e.target.value as 'compra' | 'venta')}>
            <option value="compra">Compra</option>
            <option value="venta">Venta</option>
          </select>
          <input className="centro-filtro" value={lote} onChange={(e) => setLote(e.target.value)} placeholder="Lote de referencia" />
          <input className="centro-filtro" value={sl} onChange={(e) => setSl(e.target.value)} placeholder="SL" />
          <input className="centro-filtro" value={tp} onChange={(e) => setTp(e.target.value)} placeholder="TP" />
          <input
            className="centro-filtro"
            value={posicion}
            onChange={(e) => setPosicion(e.target.value)}
            placeholder={necesitaPosicion ? 'Nº de posición (obligatorio)' : 'Nº de posición'}
          />
        </div>

        <button className="centro-refresh" disabled={corriendo} onClick={() => void ejecutar()}>
          {corriendo ? 'Ejecutando…' : 'Ejecutar en el grupo'}
        </button>

        {aviso && <p className="centro-err">{aviso}</p>}

        {resultados.length > 0 && (
          <p className="centro-estado-linea">
            <span className={`centro-dot ${resultados.every((r) => r.ok) ? 'centro-ok' : 'centro-warn'}`} />
            {resultados.filter((r) => r.ok).length}/{resultados.length} contestaron bien
          </p>
        )}
        <ul className="centro-lista">
          {resultados.map((r) => (
            <li key={r.instanciaId} className="centro-entrada">
              <span className="centro-entrada-texto">
                <span className={r.ok ? 'centro-ok' : 'centro-err'}>{r.ok ? '✓' : '✗'}</span>{' '}
                {r.instanciaId}: {r.detalle || (r.ok ? 'hecho' : 'falló')}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function ReglaResumen({ regla }: { regla?: ReglaTamano }) {
  if (!regla) return <span className="centro-err">sin regla</span>;
  const texto =
    regla.modo === 'riesgo_pct'
      ? `${regla.valor}% del riesgo`
      : regla.modo === 'lote_fijo'
        ? `lote fijo ${regla.valor}`
        : `dividir entre ${regla.valor}`;
  return <span>{texto}</span>;
}

function EditorRegla({ regla, onGuardar }: {
  regla?: ReglaTamano;
  onGuardar: (regla: ReglaTamano | null) => void;
}) {
  const [modo, setModo] = useState<ReglaTamano['modo']>(regla?.modo ?? 'riesgo_pct');
  const [valor, setValor] = useState(regla ? String(regla.valor) : '');
  const numero = Number(valor.replace(',', '.'));
  const valido = Number.isFinite(numero) && numero > 0;

  return (
    <span className="centro-multi-regla">
      <select
        className="centro-filtro"
        value={modo}
        onChange={(e) => setModo(e.target.value as ReglaTamano['modo'])}
      >
        <option value="riesgo_pct">% de riesgo</option>
        <option value="lote_fijo">Lote fijo</option>
        <option value="divisor">Dividir el lote</option>
      </select>
      <input
        className="centro-filtro"
        value={valor}
        onChange={(e) => setValor(e.target.value)}
        placeholder="valor"
      />
      <button
        className="centro-refresh"
        disabled={!valido}
        onClick={() => onGuardar({ modo, valor: numero })}
      >
        Guardar
      </button>
      {regla && (
        <button className="centro-refresh" onClick={() => onGuardar(null)}>Quitar</button>
      )}
    </span>
  );
}

/**
 * El perfil del trader de esta instalación. Cambiarlo es de la persona, no del
 * asistente: con el perfil cambian la estrategia activa y sus límites.
 */
function TarjetaPerfil() {
  const [perfil, setPerfil] = useState<{ enUso: string; guardado: string | null; estrategiaActiva: string | null } | null>(null);
  const [nombre, setNombre] = useState('');
  const [mensaje, setMensaje] = useState('');

  useEffect(() => {
    void window.qh.centroPerfil().then(setPerfil).catch(() => setPerfil(null));
  }, []);

  const guardar = async () => {
    const r = await window.qh.centroPerfilGuardar(nombre);
    setMensaje(r.mensaje);
    if (r.ok) setPerfil(await window.qh.centroPerfil());
  };

  return (
    <div className="centro-card">
      <h3>Perfil del trader</h3>
      <p>En uso: <strong>{perfil?.enUso || '—'}</strong></p>
      <p>Estrategia activa: {perfil?.estrategiaActiva ?? 'ninguna (las órdenes salen sin límites)'}</p>
      {perfil?.guardado && perfil.guardado !== perfil.enUso && (
        <p>Guardado {perfil.guardado}: se aplica al reiniciar la app.</p>
      )}
      <input
        value={nombre}
        onChange={(e) => setNombre(e.target.value)}
        placeholder="Nombre del trader"
        maxLength={40}
      />
      <button type="button" disabled={nombre.trim().length < 2} onClick={() => void guardar()}>
        Guardar perfil
      </button>
      {mensaje && <p>{mensaje}</p>}
    </div>
  );
}

function PestanaResumen({ conexiones, memoria, eventos }: {
  conexiones: EstadoConexiones | null;
  memoria: EntradaMemoria[];
  eventos: EventoTrader[];
}) {
  const operaciones = memoria.filter((e) => e.categoria === 'operacion');
  const reglas = memoria.filter((e) => e.categoria === 'regla');
  const lecciones = memoria.filter((e) => e.categoria === 'leccion');

  return (
    <div className="centro-grid">
      <div className="centro-card">
        <h3>Conexiones</h3>
        <div className="centro-estado">
          <EstadoLinea label="TradingView" estado={conexiones?.tradingViewDesktop?.estado ?? 'desconectado'} detalle={conexiones?.tradingViewDesktop?.titulo ?? ''} />
          <EstadoLinea label="MT5" estado={conexiones?.mt5?.estado ?? 'desconectado'} detalle={conexiones?.mt5?.titulo ?? ''} />
        </div>
      </div>

      <TarjetaPerfil />

      <div className="centro-card">
        <h3>Estadísticas</h3>
        <div className="centro-stats">
          <div><span className="centro-stat-num">{operaciones.length}</span> operaciones</div>
          <div><span className="centro-stat-num">{reglas.length}</span> reglas</div>
          <div><span className="centro-stat-num">{lecciones.length}</span> lecciones</div>
          <div><span className="centro-stat-num">{eventos.length}</span> eventos</div>
        </div>
      </div>

      <div className="centro-card centro-card-wide">
        <h3>Últimas operaciones</h3>
        {operaciones.length === 0 ? (
          <p className="centro-vacio">No hay operaciones registradas todavía.</p>
        ) : (
          <table className="centro-tabla">
            <thead><tr><th>Fecha</th><th>Contenido</th></tr></thead>
            <tbody>
              {operaciones.slice(-5).reverse().map((op) => (
                <tr key={op.id}>
                  <td>{new Date(op.creadaEn).toLocaleString('es-AR')}</td>
                  <td>{op.contenido}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="centro-card centro-card-wide">
        <h3>Últimos eventos</h3>
        {eventos.length === 0 ? (
          <p className="centro-vacio">No hay eventos registrados todavía.</p>
        ) : (
          <table className="centro-tabla">
            <thead><tr><th>Fecha</th><th>Tipo</th><th>Datos</th></tr></thead>
            <tbody>
              {eventos.slice(-5).reverse().map((ev, i) => (
                <tr key={i}>
                  <td>{new Date(ev.cuando).toLocaleString('es-AR')}</td>
                  <td><span className="centro-badge">{ev.tipo}</span></td>
                  <td className="centro-datos">{JSON.stringify(ev.datos).slice(0, 120)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function PestanaMemoria({ entradas }: { entradas: EntradaMemoria[] }) {
  const categorias = ['estrategia', 'preferencia', 'leccion', 'diario', 'perfil', 'operacion', 'regla', 'estadistica'];
  const [filtro, setFiltro] = useState<string>('todas');

  const filtradas = filtro === 'todas' ? entradas : entradas.filter((e) => e.categoria === filtro);

  return (
    <div>
      <div className="centro-filtros">
        <button className={`centro-filtro ${filtro === 'todas' ? 'activo' : ''}`} onClick={() => setFiltro('todas')}>Todas ({entradas.length})</button>
        {categorias.map((cat) => {
          const count = entradas.filter((e) => e.categoria === cat).length;
          if (count === 0) return null;
          return (
            <button key={cat} className={`centro-filtro ${filtro === cat ? 'activo' : ''}`} onClick={() => setFiltro(cat)}>
              {cat} ({count})
            </button>
          );
        })}
      </div>
      {filtradas.length === 0 ? (
        <p className="centro-vacio">No hay entradas{filtro !== 'todas' ? ` en "${filtro}"` : ''}.</p>
      ) : (
        <div className="centro-lista">
          {filtradas.slice().reverse().map((e) => (
            <div key={e.id} className="centro-entrada">
              <div className="centro-entrada-header">
                <span className="centro-badge">{e.categoria}</span>
                <span className="centro-fecha">{new Date(e.creadaEn).toLocaleString('es-AR')}</span>
              </div>
              <p className="centro-entrada-texto">{e.contenido}</p>
              {e.etiquetas.length > 0 && (
                <div className="centro-etiquetas">
                  {e.etiquetas.map((t) => <span key={t} className="centro-etiqueta">{t}</span>)}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function PestanaOperaciones({ entradas }: { entradas: EntradaMemoria[] }) {
  const operaciones = entradas.filter((e) => e.categoria === 'operacion');
  return <PestanaMemoria entradas={operaciones} />;
}

function PestanaReglas({ entradas }: { entradas: EntradaMemoria[] }) {
  const reglas = entradas.filter((e) => e.categoria === 'regla');
  return <PestanaMemoria entradas={reglas} />;
}

function PestanaConocimiento() {
  return (
    <div className="centro-grid">
      {TEMAS_CONOCIMIENTO.map((tema) => (
        <div key={tema} className="centro-card">
          <h3>{tema.replace(/_/g, ' ')}</h3>
          <p className="centro-vacio">Cargado bajo demanda por el agente cuando el usuario pregunta sobre este tema.</p>
        </div>
      ))}
    </div>
  );
}

function PestanaEventos({ eventos }: { eventos: EventoTrader[] }) {
  if (eventos.length === 0) return <p className="centro-vacio">No hay eventos registrados todavía.</p>;

  return (
    <table className="centro-tabla">
      <thead><tr><th>Fecha</th><th>Tipo</th><th>Datos</th></tr></thead>
      <tbody>
        {eventos.slice().reverse().map((ev, i) => (
          <tr key={i}>
            <td>{new Date(ev.cuando).toLocaleString('es-AR')}</td>
            <td><span className="centro-badge">{ev.tipo}</span></td>
            <td className="centro-datos">{JSON.stringify(ev.datos).slice(0, 200)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function EstadoLinea({ label, estado, detalle }: { label: string; estado: string; detalle: string }) {
  const clase = estado === 'conectado' ? 'centro-ok' : estado === 'conectando' ? 'centro-warn' : 'centro-err';
  return (
    <div className="centro-estado-linea">
      <span className={`centro-dot ${clase}`} />
      <strong>{label}:</strong> {estado}{detalle ? ` — ${detalle}` : ''}
    </div>
  );
}

const MESES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];
const DIAS_SEMANA = ['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá', 'Do'];

const dinero = (n: number) =>
  `${n > 0 ? '+' : ''}${n.toLocaleString('es-AR', { maximumFractionDigits: 2 })}`;

/**
 * El % que un importe representa sobre el saldo de la cuenta.
 *
 * Sin saldo no hay % que mostrar, y no se inventa uno: un profit de 50 en una
 * cuenta de 500 y en una de 50.000 son el mismo número en USD y no la misma
 * operación. Un importe chico en una cuenta grande redondea a cero, y un
 * "0,00%" falso es peor que decir que es menos que un centavo.
 */
const porcentaje = (n: number, balance?: number): string | null => {
  if (typeof balance !== 'number' || !Number.isFinite(balance) || balance <= 0) return null;
  const pct = (n / balance) * 100;
  if (pct !== 0 && Math.abs(pct) < 0.005) return `${pct > 0 ? '+' : '-'}<0,01%`;
  return `${pct > 0 ? '+' : ''}${pct.toLocaleString('es-AR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}%`;
};

function PestanaBitacora({
  resumen, error, mes, setMes, diaAbierto, detalle, onAbrirDia, memoria, recargarTrasAnotar,
}: {
  resumen: ResumenBitacora | null;
  error: string | null;
  mes: { anio: number; mes: number };
  setMes: (m: { anio: number; mes: number }) => void;
  diaAbierto: string | null;
  detalle: { cargando: boolean; error?: string; datos?: DetalleDia };
  onAbrirDia: (fecha: string) => void;
  memoria: EntradaMemoria[];
  recargarTrasAnotar: () => Promise<void>;
}) {
  if (error) {
    // Sin inventar nada: si MT5 no contestó y nunca hubo una lectura guardada,
    // no hay nada que mostrar. Tampoco un calendario en blanco, que se leería
    // igual que "no operaste".
    return (
      <div className="centro-card">
        <h3>Bitácora</h3>
        <p className="centro-err">{error}</p>
        <p className="centro-vacio">
          El diario todavía no se sincronizó con MT5: esa primera carga necesita el terminal
          abierto, y a partir de ahí se va guardando en tu equipo y se lee sin MT5.
          Esto no significa que no hubo operaciones.
        </p>
      </div>
    );
  }
  if (!resumen) return <p className="centro-vacio">Cargando bitácora…</p>;

  // MT5 no contestó esta vez y esto es el diario guardado en esta máquina.
  // Va con el sello a la vista: si no, sería un número viejo disfrazado de hoy.
  const lecturaGuardada = resumen.desactualizado
    ? new Date(resumen.momentoLectura ?? '').toLocaleString('es-AR', {
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : null;

  const mapa = new Map(resumen.dias.map((d) => [d.fecha, d] as const));
  // El día abierto tal como quedó en la última lectura, para seguir pudiendo
  // anotar sobre él aunque MT5 no conteste.
  const diaCache = diaAbierto ? mapa.get(diaAbierto) : undefined;
  const { anio, mes: numeroMes } = mes;
  const hueco = (new Date(anio, numeroMes, 1).getDay() + 6) % 7;
  const diasDelMes = new Date(anio, numeroMes + 1, 0).getDate();
  const celdas: Array<number | null> = [
    ...Array.from({ length: hueco }, () => null),
    ...Array.from({ length: diasDelMes }, (_, i) => i + 1),
  ];
  while (celdas.length % 7 !== 0) celdas.push(null);

  const clave = (dia: number) =>
    `${anio}-${String(numeroMes + 1).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;

  const mover = (delta: number) => {
    const nuevo = new Date(anio, numeroMes + delta, 1);
    setMes({ anio: nuevo.getFullYear(), mes: nuevo.getMonth() });
  };

  const primerDia = clave(1);
  const ultimoDia = clave(diasDelMes);
  const fueraDeRango = primerDia < resumen.desde || ultimoDia > resumen.hasta;
  const diasDelPeriodo = resumen.dias.filter(
    (d) => d.fecha >= primerDia && d.fecha <= ultimoDia,
  );
  const profitMes = diasDelPeriodo.reduce((suma, d) => suma + d.profit, 0);
  const resumenPct = porcentaje(resumen.profit, resumen.balance);
  const mesPct = porcentaje(profitMes, resumen.balance);

  return (
    <div className="centro-grid">
      {lecturaGuardada && (
        <p className="centro-aviso-lectura">
          ⚠️ MT5 no respondió ({resumen.motivoLectura ?? 'sin conexión con el terminal'}).
          Estos números salen de <strong>lo que el diario tiene guardado, sincronizado el {lecturaGuardada}</strong>.
          Se actualiza solo la próxima vez que MT5 conecte.
        </p>
      )}
      {Boolean(resumen.operacionesSinComisiones) && (
        <p className="centro-aviso-lectura">
          En {resumen.operacionesSinComisiones} operaciones falta descontar comisiones y swap. Tocá Conectar MT5 y volvé a entrar.
        </p>
      )}
      <div className="centro-card centro-card-calendario">
        <div className="centro-mes">
          <button className="centro-mes-btn" onClick={() => mover(-1)}>‹</button>
          <h3>{MESES[numeroMes]} {anio}</h3>
          <button className="centro-mes-btn" onClick={() => mover(1)}>›</button>
        </div>

        <div className="centro-calendario">
          {DIAS_SEMANA.map((d) => (
            <span key={d} className="centro-cal-dow">{d}</span>
          ))}
          {celdas.map((dia, i) => {
            if (dia === null) return <span key={i} className="centro-dia vacio" />;
            const info = mapa.get(clave(dia));
            const pct = info ? porcentaje(info.profit, resumen.balance) : null;
            const signo = info ? (info.profit > 0 ? ' verde' : info.profit < 0 ? ' rojo' : ' gris') : '';
            const marcado = diaAbierto === clave(dia) ? ' elegido' : '';
            const conErrores = (info?.errores?.length ?? 0) > 0 ? ' tiene-errores' : '';
            return (
              <button
                key={i}
                className={`centro-dia${signo}${marcado}${conErrores}`}
                onClick={() => onAbrirDia(clave(dia))}
                title={
                  info
                    ? `${dinero(info.profit)}${pct ? ` (${pct})` : ''} en ${info.operaciones} operación(es)`
                    : 'Sin operaciones cargadas'
                }
              >
                <span className="centro-dia-num">{dia}</span>
                {info && <span className="centro-dia-profit">{dinero(info.profit)}</span>}
                {/* El % dice lo que el USD no: 50 no es lo mismo en una cuenta
                    de 500 que en una de 50.000. Sin saldo no se muestra. */}
                {info && pct && <span className="centro-dia-pct">{pct}</span>}
                {(info?.errores?.length ?? 0) > 0 && (
                  <span className="centro-dia-errores" title={info!.errores!.join('\n')}>
                    {info!.errores!.length} ⚠
                  </span>
                )}
                {info?.nota && !info?.psicologia && (
                  <span className="centro-dia-nota" title={info.nota}>✎</span>
                )}
                {info?.psicologia && <span className="centro-dia-nota" title={info.psicologia}>🧠</span>}
              </button>
            );
          })}
        </div>

        {fueraDeRango && (
          <p className="centro-vacio">
            Este mes queda fuera de lo leído (desde {resumen.desde} hasta {resumen.hasta}).
            Volve con ‹ para ver los meses cargados.
          </p>
        )}
      </div>

      <div className="centro-card">
        <h3>Resumen</h3>
        <div className="centro-stats">
          <div>
            <span className={`centro-stat-num ${resumen.profit >= 0 ? 'ok' : 'err'}`}>{dinero(resumen.profit)}</span>
            {resumenPct && <span className="centro-pct"> {resumenPct}</span>} profit
          </div>
          <div><span className="centro-stat-num">{resumen.operaciones}</span> operaciones</div>
          <div><span className="centro-stat-num ok">{resumen.ganadoras}</span> ganadoras</div>
          <div><span className="centro-stat-num err">{resumen.perdedoras}</span> perdedoras</div>
        </div>
        {typeof resumen.balance === 'number' && resumen.balance > 0 && (
          <div className="centro-estado-linea">
            Base del %:{' '}
            <strong>
              {resumen.balance.toLocaleString('es-AR', { maximumFractionDigits: 2 })}
              {resumen.moneda ? ` ${resumen.moneda}` : ''}
            </strong>{' '}
            <em className="centro-pct-nota">saldo de la cuenta</em>
          </div>
        )}
        <div className="centro-estado-linea">
          Racha: {resumen.rachaGanadora > 0
            ? <strong className="ok">{resumen.rachaGanadora} días en verde</strong>
            : resumen.rachaPerdedora > 0
              ? <strong className="err">{resumen.rachaPerdedora} días en rojo</strong>
              : 'ninguna'}
        </div>
        <div className="centro-estado-linea">Mejor día: {resumen.mejorDia ?? '—'}</div>
        <div className="centro-estado-linea">Peor día: {resumen.peorDia ?? '—'}</div>
        <div className="centro-estado-linea">
          Profit de {MESES[numeroMes]}:{' '}
          <strong className={profitMes >= 0 ? 'ok' : 'err'}>
            {dinero(profitMes)}{mesPct ? ` (${mesPct})` : ''}
          </strong>
        </div>
        <p className="centro-vacio">Hacé clic en un día para ver sus operaciones.</p>
      </div>

      <div className="centro-card">
        <h3>Errores a corregir</h3>
        {resumen.erroresRecurrentes.length === 0 ? (
          <p className="centro-vacio">
            Sin errores anotados en este rango. El asistente los anota desde la conversación y
            vos desde el detalle de cada día; no hace falta que coincidan.
          </p>
        ) : (
          <ul className="centro-lista-errores">
            {resumen.erroresRecurrentes.map((e) => (
              <li key={e.error}>
                <span className="centro-error-cont">{e.error}</span>
                <span className="centro-error-dias">{e.dias} {e.dias === 1 ? 'día' : 'días'}</span>
                <span className="centro-error-fechas">
                  {e.fechas.slice(-5).map((f) => (
                    <button key={f} className="centro-chip" onClick={() => onAbrirDia(f)} title={`Abrir ${f}`}>
                      {f.slice(5)}
                    </button>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="centro-card">
        <h3>Días malos</h3>
        {resumen.diasMalos.length === 0 ? (
          <p className="centro-vacio">Ningún día en rojo en este rango.</p>
        ) : (
          <table className="centro-tabla">
            <thead>
              <tr><th>Día</th><th>Profit</th><th>Ops</th><th>Qué pasó</th></tr>
            </thead>
            <tbody>
              {resumen.diasMalos.slice(0, 10).map((d) => (
                <tr key={d.fecha} className="centro-fila-clicable" onClick={() => onAbrirDia(d.fecha)}>
                  <td>{d.fecha}</td>
                  <td className="err">{dinero(d.profit)}</td>
                  <td>{d.operaciones}</td>
                  <td className="centro-datos">
                    {d.psicologia ?? d.nota ?? '—'}
                    {(d.errores?.length ?? 0) > 0 && (
                      <span className="centro-etiquetas">
                        {d.errores!.map((x) => (
                          <span key={x} className="centro-etiqueta centro-etiqueta-err">{x}</span>
                        ))}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="centro-vacio">Clic en un día para abrir su detalle.</p>
      </div>

      <div className="centro-card">
        <h3>Mi operativa</h3>
        <PestanaOperativa memoria={memoria} />
      </div>

      <div className="centro-card centro-card-wide">
        {!diaAbierto ? (
          <p className="centro-vacio">Ningún día seleccionado.</p>
        ) : detalle.cargando ? (
          <p className="centro-vacio">Cargando {diaAbierto}…</p>
        ) : detalle.error ? (
          <>
            <h3>
              {diaAbierto}
              {diaCache && (
                <>
                  {' '}— <span className={diaCache.profit >= 0 ? 'ok' : 'err'}>{dinero(diaCache.profit)}</span>
                  {porcentaje(diaCache.profit, resumen.balance)
                    ? ` (${porcentaje(diaCache.profit, resumen.balance)})`
                    : ''}
                  {' '}en {diaCache.operaciones} operación(es) <em>(diario guardado)</em>
                </>
              )}
            </h3>
            <p className="centro-err">{detalle.error}</p>
            <p className="centro-vacio">
              {diaCache
                ? 'Estos números salen del diario guardado en tu equipo; las operaciones de a una se listan cuando MT5 conteste.'
                : 'Las operaciones de este día se listan cuando MT5 conteste.'}
              {' '}Mientras tanto podés anotar igual: <strong>las anotaciones se guardan en tu equipo</strong> y no
              necesitan el terminal.
            </p>
            <EditorDia fecha={diaAbierto} guardado={recargarTrasAnotar} />
          </>
        ) : !detalle.datos ? (
          <p className="centro-vacio">Sin detalle para {diaAbierto}.</p>
        ) : (
          <>
            <h3>
              {diaAbierto} —{' '}
              <span className={detalle.datos.profit >= 0 ? 'ok' : 'err'}>
                {dinero(detalle.datos.profit)}
                {porcentaje(detalle.datos.profit, detalle.datos.balance)
                  ? ` (${porcentaje(detalle.datos.profit, detalle.datos.balance)})`
                  : ''}
              </span>
              {' '}en {detalle.datos.operaciones} operación(es)
            </h3>
            {detalle.datos.nota && <p className="centro-nota-dia">✎ {detalle.datos.nota}</p>}
            {(detalle.datos.psicologia ||
              (detalle.datos.errores?.length ?? 0) > 0 ||
              detalle.datos.planRespetado !== undefined) && (
              <div className="centro-psicologia">
                <h4>Psicología del día</h4>
                {detalle.datos.planRespetado !== undefined && (
                  <p className={detalle.datos.planRespetado ? 'centro-plan ok' : 'centro-plan err'}>
                    {detalle.datos.planRespetado ? '✅ Se respetó el plan' : '❌ No se respetó el plan'}
                  </p>
                )}
                {detalle.datos.psicologia && (
                  <p className="centro-psico-texto">🧠 {detalle.datos.psicologia}</p>
                )}
                {(detalle.datos.errores?.length ?? 0) > 0 && (
                  <ul className="centro-errores-dia">
                    {detalle.datos.errores!.map((e) => (
                      <li key={e}>{e}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            {/* `operaciones` es el CONTEO, no la lista: con `.length` esto nunca
                se cumplía y un día sin trades mostraba una tabla vacía, que se
                lee igual que "hubo un error". Se compara la lista de a una. */}
            {detalle.datos.operacionesDetalle.length === 0 ? (
              <p className="centro-vacio">
                {detalle.datos.desactualizado
                  ? 'MT5 no contestó y, en lo que el diario tiene sincronizado, este día no registra operaciones cerradas.'
                  : 'MT5 no registra operaciones cerradas en esta fecha.'}
              </p>
            ) : (
              <table className="centro-tabla">
                <thead>
                  <tr>
                    <th>Cerrada</th><th>Símbolo</th><th>Lado</th><th>Profit</th><th>Motivo</th><th>Anotación</th>
                  </tr>
                </thead>
                <tbody>
                  {detalle.datos.operacionesDetalle.map((op) => (
                    <tr key={op.positionId}>
                      <td>{op.cerradaEn.slice(11, 16)}</td>
                      <td>{op.simbolo}</td>
                      <td>{op.lado}</td>
                      <td className={op.profit >= 0 ? 'ok' : 'err'}>{dinero(op.profit)}</td>
                      <td>{op.motivoCierre ?? '—'}</td>
                      <td className="centro-datos">
                        {op.anotacion ? (
                          <>
                            {op.anotacion.nota}
                            {(op.anotacion.emocion || op.anotacion.setup) && (
                              <span className="centro-etiquetas">
                                {op.anotacion.setup && <span className="centro-etiqueta">{op.anotacion.setup}</span>}
                                {op.anotacion.emocion && <span className="centro-etiqueta">{op.anotacion.emocion}</span>}
                              </span>
                            )}
                            {(op.anotacion.reglasVioladas?.length ?? 0) > 0 && (
                              <span className="centro-etiquetas">
                                {op.anotacion.reglasVioladas!.map((r) => (
                                  <span key={r} className="centro-etiqueta centro-etiqueta-err">{r}</span>
                                ))}
                              </span>
                            )}
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <EditorDia fecha={diaAbierto} guardado={recargarTrasAnotar} />
          </>
        )}
      </div>
    </div>
  );
}

/**
 * Tus reglas y estrategias, para tenerlas a la vista en vez de tener que
 * acordártelas. Sale de Memoria, así que si cambiás el plan se actualiza solo.
 */
function PestanaOperativa({ memoria }: { memoria: EntradaMemoria[] }) {
  const operativa = memoria.filter((m) => m.categoria === 'regla' || m.categoria === 'estrategia');
  if (operativa.length === 0) {
    return (
      <p className="centro-vacio">
        Todavía no hay reglas ni estrategias cargadas en Memoria. Pedile al asistente que las
        guarde cuando definas tu plan, y acá quedan a la vista mientras operás.
      </p>
    );
  }
  return (
    <ul className="centro-operativa">
      {operativa.map((m) => (
        <li key={m.id}>
          <span className={`centro-etiqueta ${m.categoria === 'regla' ? 'centro-etiqueta-err' : ''}`}>
            {m.categoria === 'regla' ? 'regla' : 'estrategia'}
          </span>
          {m.contenido}
        </li>
      ))}
    </ul>
  );
}

/**
 * Escribir la psicología y los errores del día desde el panel.
 *
 * Lo que se escribe acá pasa por el mismo servicio que usa el asistente, y los
 * errores se suman: si el asistente anotó uno y vos agregás otro, quedan los
 * dos. Los campos empiezan vacíos a propósito — esto agrega, no reemplaza.
 */
function EditorDia({ fecha, guardado }: { fecha: string; guardado: () => Promise<void> }) {
  const [psicologia, setPsicologia] = useState('');
  const [errores, setErrores] = useState('');
  const [plan, setPlan] = useState<'si' | 'no' | ''>('');
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hayAlgo = Boolean(psicologia.trim() || errores.trim() || plan);

  const guardar = async () => {
    if (!hayAlgo) {
      setError('Escribí algo primero: la psicología, un error o si se respetó el plan.');
      return;
    }
    setGuardando(true);
    setError(null);
    try {
      const listaErrores = errores
        .split('\n')
        .map((e) => e.trim())
        .filter(Boolean);
      const res = await window.qh.centroBitacoraAnotar({
        fecha,
        ...(psicologia.trim() ? { psicologia: psicologia.trim() } : {}),
        ...(listaErrores.length ? { errores: listaErrores } : {}),
        ...(plan === 'si' ? { planRespetado: true } : plan === 'no' ? { planRespetado: false } : {}),
      });
      if (res && typeof res === 'object' && 'error' in res) {
        setError(String((res as RespuestaBitacora).error));
      } else {
        setPsicologia('');
        setErrores('');
        setPlan('');
        await guardado();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div className="centro-editor-dia">
      <h4>Anotar {fecha}</h4>
      <label className="centro-campo">
        <span>Psicología del día</span>
        <textarea
          value={psicologia}
          onChange={(e) => setPsicologia(e.target.value)}
          placeholder="Prisa, venganza tras un stop, sobreconfianza después de una racha…"
          rows={2}
        />
      </label>
      <label className="centro-campo">
        <span>Errores a corregir — uno por renglón</span>
        <textarea
          value={errores}
          onChange={(e) => setErrores(e.target.value)}
          placeholder={'Entré sin confirmación de rechazo\nAgrandé el stop'}
          rows={3}
        />
      </label>
      <label className="centro-campo">
        <span>¿Se respetó el plan?</span>
        <select value={plan} onChange={(e) => setPlan(e.target.value as 'si' | 'no' | '')}>
          <option value="">sin cargar</option>
          <option value="si">Sí</option>
          <option value="no">No</option>
        </select>
      </label>
      <button className="centro-guardar" onClick={guardar} disabled={guardando}>
        {guardando ? 'Guardando…' : 'Guardar anotación del día'}
      </button>
      {error && <p className="centro-err">{error}</p>}
    </div>
  );
}
