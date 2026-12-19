import { useCallback, useEffect, useState } from 'react';

interface ResultadoTest {
  desde: string; hasta: string; modelo: string; moneda: string;
  gananciaNeta: number; factorBeneficio: number | null; drawdownPct: number; operaciones: number; ganadoras: number;
}
interface EnVivo {
  neta: number; operaciones: number; ganadoras: number; drawdown: number; flotante: number; abiertas: number; leidoEn: string;
}
interface Bot {
  nombre: string; simbolo: string; temporalidad: string; lote?: number; estrategia: string;
  operando: boolean; puede_abrir_operaciones?: boolean;
  operacion?: { cuenta: string; servidor: string; demo: boolean; desde: string };
  ultimoTest?: ResultadoTest; enVivo?: EnVivo;
}
interface Trabajo { nombre: string; tipo: 'backtest' | 'operar'; fase: string; motivo?: string }
interface Panel { bots: Bot[]; trabajo: Trabajo | null; avisoResultados?: string; error?: string }

const TEMPORALIDADES = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1'];
const REFRESCO_MS = 10_000;
const numero = (n: number): string => n.toLocaleString('es-AR', { maximumFractionDigits: 2 });
const tono = (n: number): string => (n >= 0 ? 'ok' : 'err');
const acierto = (ganadoras: number, operaciones: number): string =>
  operaciones > 0 ? `${Math.round((ganadoras / operaciones) * 100)}%` : 'sin datos';

function estadoDe(bot: Bot, trabajo: Trabajo | null): { texto: string; clase: string } {
  if (bot.operando) {
    return bot.puede_abrir_operaciones
      ? { texto: 'Operando', clase: 'centro-ok' }
      : { texto: 'Pausado: Algo Trading apagado', clase: 'centro-warn' };
  }
  if (trabajo?.nombre === bot.nombre && trabajo.fase === 'error') {
    return { texto: `Error: ${trabajo.motivo ?? 'sin motivo'}`, clase: 'centro-err' };
  }
  return { texto: 'Detenido', clase: 'centro-err' };
}

/** Los EAs de MetaTrader 5, por cuenta: estado, resultado real y última prueba. */
export function PestanaBots() {
  const [panel, setPanel] = useState<Panel | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [simbolo, setSimbolo] = useState('US30');
  const [temporalidad, setTemporalidad] = useState('M1');

  const cargar = useCallback(async () => {
    try {
      setPanel((await window.qh.centroBots({ accion: 'estado' })) as unknown as Panel);
    } catch (error) {
      setAviso(error instanceof Error ? error.message : String(error));
    }
  }, []);

  useEffect(() => {
    void cargar();
    const reloj = setInterval(() => void cargar(), REFRESCO_MS);
    return () => clearInterval(reloj);
  }, [cargar]);

  const accion = async (nombreAccion: 'probar' | 'operar' | 'detener' | 'cargar', datos: Record<string, unknown>) => {
    setAviso(null);
    const r = await window.qh.centroBots({ accion: nombreAccion, ...datos });
    const errores = Array.isArray(r['errores']) ? (r['errores'] as string[]).join('; ') : null;
    if (r['error']) setAviso(String(r['error']));
    else if (errores) setAviso(`No compiló: ${errores}`);
    else if (r['aviso']) setAviso(String(r['aviso']));
    else if (nombreAccion === 'cargar' && r['nombre']) setAviso(`${String(r['nombre'])} quedó cargado. Probalo antes de ponerlo a operar.`);
    await cargar();
  };

  if (!panel) return <p className="centro-vacio">{aviso ?? 'Cargando bots…'}</p>;
  const trabajo = panel.trabajo;
  const ocupado = trabajo?.fase === 'corriendo' || trabajo?.fase === 'esperando_confirmacion';
  const grupos = new Map<string, Bot[]>();
  for (const bot of panel.bots ?? []) {
    const o = bot.operacion;
    const clave = o ? `Cuenta ${o.cuenta} (${o.demo ? 'DEMO' : 'REAL'}) en ${o.servidor}` : 'Nunca puestos a operar';
    grupos.set(clave, [...(grupos.get(clave) ?? []), bot]);
  }

  return (
    <div className="centro-grid">
      {(panel.error || aviso || panel.avisoResultados) && (
        <p className="centro-aviso-lectura">{panel.error ?? aviso ?? panel.avisoResultados}</p>
      )}
      {ocupado && (
        <p className="centro-aviso-lectura">
          {trabajo.fase === 'esperando_confirmacion'
            ? `Aceptá el cartel de Windows para ${trabajo.tipo === 'backtest' ? 'probar' : 'poner a operar'} ${trabajo.nombre}.`
            : `${trabajo.tipo === 'backtest' ? 'Probando' : 'Poniendo a operar'} ${trabajo.nombre}. MetaTrader se cierra y vuelve solo.`}
        </p>
      )}
      <div className="centro-card centro-card-wide">
        <h3>Cargar EA propio</h3>
        <input className="centro-filtro" value={simbolo} onChange={(e) => setSimbolo(e.target.value)} placeholder="Símbolo" aria-label="Símbolo" />
        <select className="centro-filtro" value={temporalidad} onChange={(e) => setTemporalidad(e.target.value)} aria-label="Temporalidad">
          {TEMPORALIDADES.map((t) => <option key={t}>{t}</option>)}
        </select>
        <button className="centro-refresh" disabled={ocupado} onClick={() => void accion('cargar', { simbolo, temporalidad })}>
          Elegir archivo
        </button>
      </div>
      {!panel.error && grupos.size === 0 && (
        <p className="centro-vacio">Todavía no hay bots. Pedile uno al asistente o cargá un archivo.</p>
      )}
      {[...grupos].map(([cuenta, bots]) => (
        <div className="centro-card centro-card-wide" key={cuenta}>
          <h3>{cuenta}</h3>
          <table className="centro-tabla">
            <thead>
              <tr><th>Bot</th><th>Estado</th><th>En la cuenta, con comisiones</th><th>Última prueba</th><th /></tr>
            </thead>
            <tbody>
              {bots.map((bot) => {
                const estado = estadoDe(bot, trabajo);
                const vivo = bot.enVivo;
                const test = bot.ultimoTest;
                return (
                  <tr key={bot.nombre}>
                    <td title={bot.estrategia}>
                      <strong>{bot.nombre}</strong><br />
                      {bot.simbolo} {bot.temporalidad}, {bot.lote === undefined ? 'lote según el EA' : `lote ${bot.lote}`}
                    </td>
                    <td>
                      <span className={`centro-dot ${estado.clase}`} /> {estado.texto}
                      {bot.operando && bot.operacion && (
                        <><br />desde {new Date(bot.operacion.desde).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' })}</>
                      )}
                    </td>
                    <td>
                      {vivo ? (
                        <>
                          <span className={`centro-stat-num ${tono(vivo.neta)}`}>{numero(vivo.neta)}</span><br />
                          {vivo.operaciones} cerradas, {acierto(vivo.ganadoras, vivo.operaciones)} ganadoras, caída {numero(vivo.drawdown)}
                          {vivo.abiertas > 0 && <><br />{vivo.abiertas} abiertas: {numero(vivo.flotante)}</>}
                          <br /><small>Leído {new Date(vivo.leidoEn).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' })}</small>
                        </>
                      ) : 'Sin operaciones leídas'}
                    </td>
                    <td>
                      {test ? (
                        <>
                          <span className={`centro-stat-num ${tono(test.gananciaNeta)}`}>{numero(test.gananciaNeta)}</span> {test.moneda}<br />
                          {test.operaciones} operaciones, {acierto(test.ganadoras, test.operaciones)} ganadoras, caída {numero(test.drawdownPct)}%<br />
                          <small>{test.desde} a {test.hasta}, {test.modelo}</small>
                        </>
                      ) : 'Nunca se probó'}
                    </td>
                    <td>
                      {bot.operando ? (
                        <button className="centro-refresh" onClick={() => void accion('detener', { nombre: bot.nombre })}>Detener</button>
                      ) : (
                        <>
                          <button className="centro-refresh" disabled={ocupado} onClick={() => void accion('probar', { nombre: bot.nombre })}>Probar 1 año</button>{' '}
                          <button className="centro-refresh" disabled={ocupado} onClick={() => void accion('operar', { nombre: bot.nombre })}>Operar en demo</button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}
