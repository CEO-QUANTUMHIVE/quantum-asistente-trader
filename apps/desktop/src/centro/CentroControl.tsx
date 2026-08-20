import { useCallback, useEffect, useState } from 'react';

type Pestana = 'resumen' | 'memoria' | 'operaciones' | 'reglas' | 'conocimiento' | 'eventos';

interface EntradaMemoria {
  id: string;
  categoria: string;
  contenido: string;
  etiquetas: string[];
  creadaEn: string;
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

  const cargarDatos = useCallback(async () => {
    try {
      const [mem, ev, est] = await Promise.all([
        window.qh.centroMemoria(100),
        window.qh.centroEventos(),
        window.qh.centroEstado(),
      ]);
      setMemoria(mem.entradas);
      setEventos(ev.eventos);
      setConexiones(est.conexiones as EstadoConexiones | null);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => { cargarDatos(); }, [cargarDatos]);

  const pestanas: { id: Pestana; label: string }[] = [
    { id: 'resumen', label: 'Resumen' },
    { id: 'memoria', label: 'Memoria' },
    { id: 'operaciones', label: 'Operaciones' },
    { id: 'reglas', label: 'Reglas' },
    { id: 'conocimiento', label: 'Conocimiento' },
    { id: 'eventos', label: 'Eventos' },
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
      </main>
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
