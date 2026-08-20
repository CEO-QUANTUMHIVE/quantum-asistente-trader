import type { JSX } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SesionRemota, type EstadoSesionRemota } from './sesion-remota.js';
import logoQuantumHive from '../assets/quantumhive-logo.png';

/** Mismas voces que `electron/canales.ts` — no se importa por estar en otro proyecto de TS. */
const VOCES_DISPONIBLES = [
  'alloy',
  'ash',
  'ballad',
  'coral',
  'echo',
  'sage',
  'shimmer',
  'verse',
  'marin',
  'cedar',
] as const;
type VozDisponible = (typeof VOCES_DISPONIBLES)[number];

/** Nombres propios, para que se entienda de un vistazo quien es varon y quien mujer. */
const NOMBRE_VOZ: Record<VozDisponible, string> = {
  alloy: 'Bruno',
  ash: 'Facu',
  ballad: 'Santi',
  coral: 'Juli',
  echo: 'Lauti',
  sage: 'Flor',
  shimmer: 'Vale',
  verse: 'Thiago',
  marin: 'Pili',
  cedar: 'Caro',
};

/** Espejo de `electron/canales.ts`. `escuchando` no está: lo lleva el orbe. */
interface EstadoOrbe {
  sesion: 'cerrada' | 'conectando' | 'lista' | 'error';
  voz: VozDisponible;
  observando: boolean;
  hablando: boolean;
  frenado: boolean;
  expandido: boolean;
  fuente: string | null;
  ventana: string | null;
  detalle?: string;
}

/** Sólo pantallas completas — ver ventanas sueltas era lo que más se rompía. */
interface Turno {
  id: string;
  quien: 'yo' | 'copiloto';
  texto: string;
  cerrado: boolean;
}

interface FuenteInfo {
  source_id: string;
  name: string;
}

type EstadoConexion = 'desconectado' | 'conectando' | 'conectado' | 'requiere_accion' | 'error';

interface ConexionTrader {
  estado: EstadoConexion;
  titulo: string;
  detalle: string;
}

interface EstadoConexionesTrader {
  vm: string;
  tradingViewWeb: ConexionTrader;
  tradingViewDesktop: ConexionTrader;
  mt5: ConexionTrader & { cuentas: string[]; cuentaActiva?: string };
}

const ESTADO_INICIAL: EstadoOrbe = {
  sesion: 'cerrada',
  voz: 'marin',
  observando: false,
  hablando: false,
  frenado: false,
  expandido: false,
  fuente: null,
  ventana: null,
};

export function Orbe(): JSX.Element {
  const qh = useMemo(() => (window as Partial<Window>).qh ?? null, []);
  const [estado, setEstado] = useState<EstadoOrbe>(ESTADO_INICIAL);
  // Aparte del estado que manda el proceso principal, y a propósito: si
  // viviera adentro de `estado`, el próximo `setEstado` que llegue de allá
  // —uno por cada vez que el modelo empieza o termina de hablar— lo pisaría, y
  // la luz del micrófono se apagaría con el micrófono todavía abierto.
  const [escuchando, setEscuchando] = useState(false);
  const [turnos, setTurnos] = useState<Turno[]>([]);
  const [borrador, setBorrador] = useState('');
  const [aviso, setAviso] = useState<string | null>(null);
  const [probandoVoz, setProbandoVoz] = useState(false);
  const [vocesAbierto, setVocesAbierto] = useState(false);
  const [fuentes, setFuentes] = useState<FuenteInfo[]>([]);
  const [conexiones, setConexiones] = useState<EstadoConexionesTrader | null>(null);
  const [conexionesAbierto, setConexionesAbierto] = useState(false);

  const registro = useRef<HTMLDivElement>(null);
  const [sesionRemotaEstado, setSesionRemotaEstado] = useState<EstadoSesionRemota>('cerrada');
  const [hablandoRemoto, setHablandoRemoto] = useState(false);

  /**
   * Agrega texto al último turno del copiloto, o abre uno nuevo.
   * La transcripción llega en fragmentos, así que se van pegando.
   */
  const agregar = useCallback((quien: Turno['quien'], fragmento: string) => {
    setTurnos((actuales) => {
      const ultimo = actuales.at(-1);
      if (ultimo && ultimo.quien === quien && !ultimo.cerrado) {
        return [...actuales.slice(0, -1), { ...ultimo, texto: ultimo.texto + fragmento }];
      }
      return [...actuales, { id: crypto.randomUUID(), quien, texto: fragmento, cerrado: false }];
    });
  }, []);

  const cerrarTurno = useCallback(() => {
    setTurnos((actuales) => {
      const ultimo = actuales.at(-1);
      if (!ultimo || ultimo.cerrado) return actuales;
      return [...actuales.slice(0, -1), { ...ultimo, cerrado: true }];
    });
  }, []);

  const actualizarTranscripcion = useCallback(
    (
      segmentos: Array<{ id: string; text: string; final: boolean }>,
      esAgente: boolean,
    ) => {
      const quien: Turno['quien'] = esAgente ? 'copiloto' : 'yo';
      setTurnos((actuales) => {
        const copia = [...actuales];
        for (const segmento of segmentos) {
          if (!segmento.text?.trim()) continue;
          const indice = copia.findIndex((turno) => turno.id === segmento.id);
          const turno: Turno = {
            id: segmento.id,
            quien,
            texto: segmento.text,
            cerrado: segmento.final,
          };
          if (indice === -1) copia.push(turno);
          else copia[indice] = turno;
        }
        return copia;
      });
    },
    [],
  );

  const sesionRemota = useMemo(
    () =>
      new SesionRemota({
        estado: setSesionRemotaEstado,
        transcripcion: actualizarTranscripcion,
        hablando: setHablandoRemoto,
        error: setAviso,
        herramienta: (nombre, args) => qh!.ejecutarHerramienta(nombre, args),
      }, () => qh!.tokenMotor(estado.voz)),
    [actualizarTranscripcion, estado.voz, qh],
  );

  useEffect(() => {
    if (qh === null) return;

    void qh.estadoActual().then(setEstado);
    void qh.listarFuentes().then(setFuentes).catch(() => {
      setAviso('No pude listar las ventanas abiertas de Windows.');
    });
    void qh.conexionesTrader().then(setConexiones);
    const bajas = [
      qh.alEstado(setEstado),
      qh.alTexto((f) => agregar('copiloto', f)),
      qh.alTurnoFin(() => {
        cerrarTurno();
        setProbandoVoz(false);
      }),
      qh.alInterrumpido(() => {
        // El usuario habló encima: lo que quedaba en la cola ya no vale.
        cerrarTurno();
      }),
      qh.alDesconexionInactividad((detalle) => {
        if (detalle.startsWith('Cerré')) {
          void sesionRemota.desconectar();
          setEscuchando(false);
        }
        setAviso(detalle);
      }),
      qh.alError((detalle) => {
        setAviso(detalle);
        setProbandoVoz(false);
      }),
    ];

    return () => bajas.forEach((baja) => baja());
  }, [qh, agregar, cerrarTurno, sesionRemota]);

  useEffect(() => () => void sesionRemota.desconectar(), [sesionRemota]);

  useEffect(() => {
    registro.current?.scrollTo({ top: registro.current.scrollHeight, behavior: 'smooth' });
  }, [turnos]);

  // El freno también llega por Ctrl+Shift+F12 y desde la bandeja, que no pasan
  // por el botón ■. Sin esto, en esos dos casos el micrófono queda abierto: el
  // audio se descarta del otro lado, pero el sistema sigue mostrando el
  // indicador de grabación y el usuario cree que frenó.
  useEffect(() => {
    if (!estado.frenado) return;
    void sesionRemota.desconectar();
    setEscuchando(false);
  }, [estado.frenado, sesionRemota]);

  // Sale del estado que manda el proceso principal, no de una copia local: él
  // es el que redimensiona la ventana, así que él sabe. Con dos copias, el
  // tamaño de la ventana y lo que se dibuja adentro se desincronizan apenas
  // algo redimensiona sin pasar por el click del usuario.
  const abierto = estado.expandido;

  const alternarPanel = useCallback(() => {
    void qh?.expandir(!estado.expandido);
  }, [qh, estado.expandido]);

  const alternarMicrofono = useCallback(async () => {
    if (qh === null) return;
    if (escuchando) {
      await sesionRemota.microfono(false);
      setEscuchando(false);
      return;
    }
    try {
      // Siempre se llama, aunque la sesión ya esté lista: es lo que dispara
      // el saludo del otro lado, cada vez que se prende el micrófono. No
      // vuelve hasta que la sesión está lista de verdad, así que lo que se
      // diga apenas se abra el micrófono llega — antes volvía con el socket
      // recién creado y las primeras palabras se descartaban.
      await sesionRemota.microfono(true);
      setEscuchando(true);
      setAviso(null);
    } catch (error) {
      setAviso(
        error instanceof Error && error.name === 'NotAllowedError'
          ? 'No me diste permiso para usar el micrófono.'
          : `No pude abrir el micrófono: ${error instanceof Error ? error.message : error}`,
      );
    }
  }, [qh, escuchando, sesionRemota]);

  const elegirYProbarVoz = useCallback(
    async (voz: VozDisponible) => {
      if (qh === null || probandoVoz) return;
      setProbandoVoz(true);
      setAviso(null);
      setVocesAbierto(false);
      await qh.elegirVoz(voz);
      setProbandoVoz(false);
    },
    [qh, probandoVoz],
  );

  const enviar = useCallback(async () => {
    const texto = borrador.trim();
    if (!texto || qh === null) return;
    // El texto no necesita conectar nada: es un pedido HTTP suelto, siempre
    // disponible, y nunca reproduce audio.
    agregar('yo', texto);
    cerrarTurno();
    setBorrador('');
    try {
      await sesionRemota.enviarTexto(texto);
    } catch (error) {
      setAviso(error instanceof Error ? error.message : String(error));
    }
  }, [borrador, qh, agregar, cerrarTurno, sesionRemota]);

  // Sólo avisa: el `useEffect` de arriba es el que cierra el micrófono, y así
  // hace lo mismo venga de este botón, del atajo o de la bandeja.
  const frenar = useCallback(async () => {
    await qh?.frenar(!estado.frenado);
  }, [qh, estado.frenado]);

  const elegirFuente = useCallback(
    async (sourceId: string) => {
      if (qh === null || estado.observando) return;
      const fuente = fuentes.find((item) => item.source_id === sourceId);
      if (!fuente) return;
      await qh.elegirFuente(fuente.source_id, fuente.name);
      setAviso(null);
    },
    [estado.observando, fuentes, qh],
  );

  const alternarVision = useCallback(async () => {
    if (qh === null) return;
    const activar = !estado.observando;
    if (activar && !estado.fuente) {
      setAviso('Primero elegí la ventana de TradingView que querés compartir.');
      return;
    }
    try {
      await sesionRemota.pantalla(activar);
      await qh.vision(activar);
      setAviso(null);
    } catch (error) {
      await qh.vision(false);
      setAviso(
        `No pude compartir esa ventana: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }, [estado.fuente, estado.observando, qh, sesionRemota]);

  const conectarServicio = useCallback(
    async (servicio: 'desktop' | 'mt5') => {
      if (qh === null) return;
      setAviso(null);
      try {
        const siguiente =
          servicio === 'desktop'
            ? await qh.conectarTradingViewDesktop()
            : await qh.conectarMt5();
        setConexiones(siguiente);
      } catch (error) {
        setAviso(error instanceof Error ? error.message : String(error));
      }
    },
    [qh],
  );

  const estadoEfectivo: EstadoOrbe = {
    ...estado,
    sesion: sesionRemotaEstado,
    hablando: hablandoRemoto,
  };
  const visual = estadoVisual(estadoEfectivo, escuchando, qh === null);

  return (
    <div className={`orbe ${abierto ? 'orbe--abierto' : ''}`} data-estado={visual}>
      <div className="orbe__cabecera qh-drag">
        <button
          className="orbe__esfera qh-no-drag"
          onClick={alternarPanel}
          title={TITULOS[visual]}
          aria-label={TITULOS[visual]}
        >
          {qh === null ? (
            <span className="orbe__marca">!</span>
          ) : (
            <img className="orbe__logo" src={logoQuantumHive} alt="QuantumHive" draggable={false} />
          )}
        </button>

        {abierto ? <span className="orbe__titulo qh-no-drag">Quantum Trader</span> : null}

        {abierto ? (
          <div className="orbe__acciones qh-no-drag">
            <button
              className="orbe__btn-centro"
              onClick={() => void qh?.abrirCentroControl()}
              title="Abrir Centro de Control"
            >
              ⬚
            </button>
            <button
              className="orbe__mic"
              data-on={escuchando}
              onClick={() => void alternarMicrofono()}
              title={escuchando ? 'Apagar micrófono' : 'Prender micrófono'}
            >
              <span className="orbe__mic-punto" aria-hidden="true" />
              Micrófono {escuchando ? 'ON' : 'OFF'}
            </button>
            <button
              className="orbe__boton orbe__boton--freno"
              data-on={estado.frenado}
              onClick={() => void frenar()}
              title={estado.frenado ? 'Reanudar' : 'Frenar todo (Ctrl+Shift+F12)'}
            >
              {estado.frenado ? '▶' : '■'}
            </button>
            <button
              className="orbe__boton orbe__boton--salir"
              onClick={() => void qh?.salir()}
              title="Salir de Quantum Trader"
              aria-label="Salir de Quantum Trader"
            >
              ×
            </button>
          </div>
        ) : null}
      </div>

      {abierto ? (
        <>
          <button
            type="button"
            className="orbe__fuentes-resumen qh-no-drag"
            onClick={() => setVocesAbierto((v) => !v)}
          >
            <span className="orbe__fuentes-resumen-texto">Elegí a tu asistente: {NOMBRE_VOZ[estado.voz]}</span>
            <span className="orbe__fuentes-resumen-flecha">{vocesAbierto ? '▴' : '▾'}</span>
          </button>

          {vocesAbierto ? (
            <div className="orbe__voces qh-no-drag">
              {VOCES_DISPONIBLES.map((v) => (
                <button
                  key={v}
                  type="button"
                  className="orbe__voz-chip"
                  data-activa={estado.voz === v}
                  disabled={escuchando || probandoVoz}
                  onClick={() => void elegirYProbarVoz(v)}
                  title={`Elegir y escuchar a ${NOMBRE_VOZ[v]}`}
                >
                  {NOMBRE_VOZ[v]}
                </button>
              ))}
            </div>
          ) : null}

          <button
            type="button"
            className="orbe__fuentes-resumen orbe__conexiones-resumen qh-no-drag"
            onClick={() => setConexionesAbierto((valor) => !valor)}
          >
            <span className="orbe__fuentes-resumen-texto">
              Conexiones · {cantidadConectadas(conexiones)} listas
            </span>
            <span className="orbe__fuentes-resumen-flecha">{conexionesAbierto ? '▴' : '▾'}</span>
          </button>

          {conexionesAbierto && conexiones ? (
            <div className="orbe__conexiones qh-no-drag">
              <ConexionCard
                conexion={conexiones.tradingViewDesktop}
                accion="Conectar aplicación"
                pasos={[
                  'Cerrá TradingView por completo si ya estaba abierto.',
                  'Quantum lo abre con su canal local de control.',
                  'Tu sesión y suscripción siguen siendo las de TradingView.',
                ]}
                onConectar={() => void conectarServicio('desktop')}
              />
              <ConexionCard
                conexion={conexiones.mt5}
                accion="Conectar MT5"
                pasos={[
                  `Abrí MT5 en esta PC o VM (${conexiones.vm}).`,
                  'Iniciá sesión en la cuenta y guardala en el terminal.',
                  'Quantum mostrará la cuenta activa antes de preparar una orden.',
                  'Durante la beta sólo ejecuta en cuentas demo; las reales quedan bloqueadas.',
                ]}
                onConectar={() => void conectarServicio('mt5')}
              />
              <p className="orbe__conexion-ayuda">
                TradingView Desktop para gráficos. MT5 para operar. El Navegador Quantum queda libre para investigaciones.
              </p>
            </div>
          ) : null}

          <div className="orbe__pantalla qh-no-drag">
            <select
              value={estado.fuente ?? ''}
              disabled={estado.observando}
              onChange={(evento) => void elegirFuente(evento.target.value)}
              aria-label="Ventana que puede mirar el asistente"
            >
              <option value="">¿Qué ventana querés que mire?</option>
              {fuentes.map((fuente) => (
                <option key={fuente.source_id} value={fuente.source_id}>
                  {fuente.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              data-on={estado.observando}
              onClick={() => void alternarVision()}
              title="La imagen se envía al asistente únicamente cuando se la pedís"
            >
              {estado.observando ? 'Dejar de mirar' : 'Compartir'}
            </button>
          </div>

          {estado.observando ? (
            <p className="orbe__vision-nota qh-no-drag">
              Ventana lista. La analiza sólo cuando le decís “mirá el gráfico”.
            </p>
          ) : null}

          {aviso ? (
            <div className="orbe__aviso qh-no-drag" onClick={() => setAviso(null)}>
              {aviso}
            </div>
          ) : null}

          <div className="orbe__registro qh-no-drag" ref={registro}>
            {turnos.length === 0 ? (
              <p className="orbe__vacio">
                Hablame del mercado o pedime una tarea.
                <br />
                También podés escribir.
              </p>
            ) : (
              turnos.map((t) => (
                <div key={t.id} className="turno" data-quien={t.quien}>
                  {t.texto}
                </div>
              ))
            )}
          </div>

          <div className="orbe__escribir qh-no-drag">
            <input
              value={borrador}
              placeholder={estado.frenado ? 'Frenado' : 'Escribí…'}
              disabled={estado.frenado}
              onChange={(e) => setBorrador(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void enviar();
              }}
            />
            <button onClick={() => void enviar()} disabled={estado.frenado || !borrador.trim()}>
              ↑
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}

function cantidadConectadas(conexiones: EstadoConexionesTrader | null): number {
  if (!conexiones) return 0;
  return [conexiones.tradingViewDesktop, conexiones.mt5].filter(
    (conexion) => conexion.estado === 'conectado',
  ).length;
}

function ConexionCard({
  conexion,
  accion,
  pasos,
  onConectar,
}: {
  conexion: ConexionTrader;
  accion: string;
  pasos: string[];
  onConectar: () => void;
}): JSX.Element {
  return (
    <details className="conexion" data-estado={conexion.estado}>
      <summary>
        <span className="conexion__punto" aria-hidden="true" />
        <span className="conexion__nombre">{conexion.titulo}</span>
        <span className="conexion__estado">{etiquetaConexion(conexion.estado)}</span>
      </summary>
      <p>{conexion.detalle}</p>
      <ol>
        {pasos.map((paso) => <li key={paso}>{paso}</li>)}
      </ol>
      <button type="button" disabled={conexion.estado === 'conectando'} onClick={onConectar}>
        {conexion.estado === 'conectando' ? 'Conectando…' : accion}
      </button>
    </details>
  );
}

function etiquetaConexion(estado: EstadoConexion): string {
  if (estado === 'conectado') return 'Conectado';
  if (estado === 'conectando') return 'Conectando';
  if (estado === 'requiere_accion') return 'Revisar';
  if (estado === 'error') return 'Error';
  return 'Sin conectar';
}

type Visual =
  | 'sin-puente'
  | 'frenado'
  | 'error'
  | 'conectando'
  | 'hablando'
  | 'escuchando'
  | 'observando'
  | 'lista'
  | 'dormido';

const TITULOS: Record<Visual, string> = {
  'sin-puente': 'No cargó el puente con el proceso principal',
  frenado: 'Frenado',
  error: 'Algo falló — abrí el panel para ver qué',
  conectando: 'Conectando…',
  hablando: 'Hablando',
  escuchando: 'Escuchando',
  observando: 'TradingView listo · imagen sólo cuando la pedís',
  lista: 'Listo',
  dormido: 'Dormido — hacé click para despertarlo',
};

function estadoVisual(estado: EstadoOrbe, escuchando: boolean, sinPuente: boolean): Visual {
  if (sinPuente) return 'sin-puente';
  if (estado.frenado) return 'frenado';
  if (estado.sesion === 'error') return 'error';
  if (estado.sesion === 'conectando') return 'conectando';
  if (estado.hablando) return 'hablando';
  if (escuchando) return 'escuchando';
  if (estado.observando) return 'observando';
  if (estado.sesion === 'lista') return 'lista';
  return 'dormido';
}
