import type { JSX } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as EventoPuntero } from 'react';
import { SesionRemota, type EstadoSesionRemota } from './sesion-remota.js';
import logoQuantumHive from '../assets/quantumhive-logo.png';

/**
 * Sobrevive sólo para tipar el `estado.voz` que viaja por IPC: el selector de
 * voces se sacó de la interfaz porque no elegía nada. La app manda `voz` en el
 * pedido del token y el servidor la descarta —`emitir_token` sólo lee
 * `usuario`—; el producto corre el motor `pipeline` y habla con la voz clonada
 * de Fish (`FISH_VOICE_ID`), que no sale de esta lista. Estos nombres son el
 * catálogo de OpenAI Realtime, que este producto no usa.
 */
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

/** Espejo de `electron/canales.ts`. `escuchando` no está: lo lleva el orbe. */
interface EstadoOrbe {
  sesion: 'cerrada' | 'conectando' | 'lista' | 'error';
  voz: VozDisponible;
  observando: boolean;
  aprendiendo: boolean;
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

interface PareoMcp {
  estado: 'pendiente' | 'lista' | 'rechazada';
  detalle: string;
}

interface ConexionTrader {
  estado: EstadoConexion;
  titulo: string;
  detalle: string;
  pareo?: PareoMcp;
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
  aprendiendo: false,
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
  const [fuentes, setFuentes] = useState<FuenteInfo[]>([]);
  const [conexiones, setConexiones] = useState<EstadoConexionesTrader | null>(null);
  const [conectandoServicios, setConectandoServicios] = useState({
    desktop: false,
    mt5: false,
  });
  const [claveMt5, setClaveMt5] = useState('');
  const [probandaClave, setProbandaClave] = useState(false);
  const [avisoClave, setAvisoClave] = useState<string | null>(null);

  // Auto-updater
  const [actualizacion, setActualizacion] = useState<{
    disponible: boolean;
    version?: string;
    descargando: boolean;
    progreso?: number;
    lista: boolean;
  }>({ disponible: false, descargando: false, lista: false });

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
        modoAprendizaje: (activo) => {
          void qh!.modoAprendizaje(activo).then(setEstado);
        },
      }, () => qh!.tokenMotor(estado.voz)),
    [actualizarTranscripcion, estado.voz, qh],
  );

  useEffect(() => {
    if (qh === null) return;

    // El estado "conectado" de MT5 es un recuerdo del último éxito: sin este
    // refresco, cerrar el terminal dejaba el cartel mintiendo "listo" con el
    // botón muerto y sin poder reconectar. Cada 5 segundos la interface vuelve
    // a pedir el estado y el proceso principal comprueba la vida real antes de
    // responder. No es un timer del proceso principal: si nadie está mirando,
    // no se gasta nada.
    const relojConexiones = setInterval(() => {
      void qh.conexionesTrader().then(setConexiones).catch(() => {});
    }, 5_000);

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
      }),
      qh.alOperacionCerrada((cierres) => {
        // Sin conversación abierta no se avisa: la operación queda en la
        // bitácora igual, sólo sin la pregunta.
        void sesionRemota.avisarCierre(cierres).catch((error: unknown) => {
          console.warn('[orbe] no se pudo avisar el cierre al agente:', error);
        });
      }),
      // Auto-updater
      qh.alActualizacionDisponible((info) => {
        setActualizacion((a) => ({ ...a, disponible: true, version: info.version, descargando: true }));
      }),
      qh.alActualizacionNoDisponible(() => {
        setActualizacion((a) => ({ ...a, disponible: false, descargando: false, lista: false }));
      }),
      qh.alActualizacionError((err) => {
        setAviso(`Error buscando actualización: ${err.mensaje}`);
      }),
      qh.alActualizacionProgreso((p) => {
        setActualizacion((a) => ({ ...a, descargando: true, progreso: p.porcentaje }));
      }),
      qh.alActualizacionLista((info) => {
        setActualizacion((a) => ({ ...a, descargando: false, lista: true, version: info.version }));
      }),
    ];

    return () => {
      clearInterval(relojConexiones);
      bajas.forEach((baja) => baja());
    };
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

  // Arrastre de la ventana por la propia esfera: sin esto, la única región
  // arrastrable era la cabecera — y colapsado la cabecera medía lo mismo que
  // la esfera, o sea que el orbe no se podía mover. Un click sin
  // desplazamiento sigue abriendo el panel.
  const arrastre = useRef<{
    x0: number;
    y0: number;
    origen: Promise<{ x: number; y: number } | null>;
    movido: boolean;
  } | null>(null);

  const ignorarProximoClic = useRef(false);

  const alApuntar = useCallback((evento: EventoPuntero<HTMLButtonElement>) => {
    if (evento.button !== 0 || qh === null) return;
    arrastre.current = {
      // Posición del cursor en PANTALLA, no en la ventana: al moverse la
      // ventana debajo del cursor, clientX cambiaría solo y la cuenta se
      // retroalimenta (temblor, y al soltar no queda donde se dejó).
      x0: evento.screenX,
      y0: evento.screenY,
      origen: qh.posicionOrbe(),
      movido: false,
    };
    ignorarProximoClic.current = false;
    evento.currentTarget.setPointerCapture(evento.pointerId);
  }, [qh]);

  const alMover = useCallback((evento: EventoPuntero<HTMLButtonElement>) => {
    const a = arrastre.current;
    if (a === null || qh === null) return;
    const dx = evento.screenX - a.x0;
    const dy = evento.screenY - a.y0;
    if (!a.movido) {
      // Un par de píxeles de tolerancia: un click con temblor no mueve nada.
      if (Math.hypot(dx, dy) < 4) return;
      a.movido = true;
    }
    void a.origen.then((origen) => {
      if (origen !== null && a.movido) qh.moverOrbe(origen.x + dx, origen.y + dy);
    });
  }, [qh]);

  const alSoltar = useCallback((evento: EventoPuntero<HTMLButtonElement>) => {
    const a = arrastre.current;
    if (a !== null && a.movido) ignorarProximoClic.current = true;
    if (evento.currentTarget.hasPointerCapture(evento.pointerId)) {
      evento.currentTarget.releasePointerCapture(evento.pointerId);
    }
    // Cerrar el arrastre acá: si queda abierto, un simple rozar la esfera con
    // el mouse (sin botón) seguía moviendo el orbe y no se podía dejar quieto.
    arrastre.current = null;
  }, []);

  const alternarPanelTocado = useCallback(() => {
    // Tras un arrastre no debe dispararse el click de apertura.
    if (ignorarProximoClic.current) {
      ignorarProximoClic.current = false;
      return;
    }
    alternarPanel();
  }, [alternarPanel]);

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

  const alternarVision = useCallback(async () => {
    if (qh === null) return;
    const activar = !estado.observando;
    // Un botón, no un desplegable: siempre la pantalla entera. Elegir ventana
    // era un paso más para el usuario y la mitad de las veces elegía la
    // equivocada. `desktopCapturer` marca las pantallas con el prefijo
    // `screen:`; si no hubiera ninguna, cae en la primera fuente que haya.
    if (activar) {
      const pantalla = fuentes.find((f) => f.source_id.startsWith('screen:')) ?? fuentes[0];
      if (!pantalla) {
        setAviso('Windows no devolvió ninguna pantalla para compartir.');
        return;
      }
      await qh.elegirFuente(pantalla.source_id, pantalla.name);
    }
    try {
      if (!activar && estado.aprendiendo) {
        await sesionRemota.modoAprendizaje(false);
        await qh.modoAprendizaje(false);
      }
      await sesionRemota.pantalla(activar);
      await qh.vision(activar);
      setAviso(null);
    } catch (error) {
      await qh.vision(false);
      setAviso(
        `No pude compartir esa ventana: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }, [estado.aprendiendo, estado.observando, fuentes, qh, sesionRemota]);

  const alternarAprendizaje = useCallback(async () => {
    if (qh === null) return;
    const activar = !estado.aprendiendo;
    try {
      if (activar && !estado.observando) {
        const pantalla = fuentes.find((f) => f.source_id.startsWith('screen:')) ?? fuentes[0];
        if (!pantalla) {
          setAviso('Windows no devolvió ninguna pantalla para compartir.');
          return;
        }
        await qh.elegirFuente(pantalla.source_id, pantalla.name);
        await sesionRemota.pantalla(true);
        await qh.vision(true);
      }
      await sesionRemota.modoAprendizaje(activar);
      const siguiente = await qh.modoAprendizaje(activar);
      if (siguiente.aprendiendo !== activar) {
        throw new Error('La pantalla debe estar compartida para activar Modo Aprendizaje.');
      }
      setAviso(null);
    } catch (error) {
      await qh.modoAprendizaje(false);
      setAviso(
        `No pude cambiar Modo Aprendizaje: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }, [estado.aprendiendo, estado.observando, fuentes, qh, sesionRemota]);

  const conectarServicio = useCallback(
    async (servicio: 'desktop' | 'mt5') => {
      if (qh === null) return;
      setAviso(null);
      setConectandoServicios((actual) => ({ ...actual, [servicio]: true }));
      try {
        const siguiente =
          servicio === 'desktop'
            ? await qh.conectarTradingViewDesktop()
            : await qh.conectarMt5();
        setConexiones(siguiente);
      } catch (error) {
        setAviso(error instanceof Error ? error.message : String(error));
      } finally {
        setConectandoServicios((actual) => ({ ...actual, [servicio]: false }));
      }
    },
    [qh],
  );

  const verificarActualizacion = useCallback(async () => {
    if (qh === null) return;
    setActualizacion((a) => ({ ...a, descargando: true }));
    try {
      const resultado = await qh.actualizacionVerificar();
      if (resultado.error) {
        setAviso(`Error: ${resultado.error}`);
        setActualizacion((a) => ({ ...a, descargando: false }));
      }
    } catch (error) {
      setAviso(`Error: ${error instanceof Error ? error.message : String(error)}`);
      setActualizacion((a) => ({ ...a, descargando: false }));
    }
  }, [qh]);

  const instalarActualizacion = useCallback(async () => {
    if (qh === null) return;
    await qh.actualizacionInstalar();
  }, [qh]);

  /**
   * El pareo con el MCP de MetaTrader 5: se hace UNA vez.
   *
   * Si la clave no se guarda o el terminal no la acepta, el aviso va en el
   * cartel de pareo — nunca en rojo sobre el botón de conexión, porque el
   * puente local ya quedó andando y la app funciona sin la clave.
   */
  const guardarClaveMt5 = useCallback(async () => {
    if (qh === null) return;
    if (!claveMt5.trim()) {
      setAvisoClave('Pegá la clave del MCP para guardarla.');
      return;
    }
    setAvisoClave(null);
    setProbandaClave(true);
    try {
      const guardada = await qh.guardarClaveMt5(claveMt5);
      if (!guardada.guardada) {
        setAvisoClave(guardada.motivo ?? 'No se pudo guardar la clave.');
        return;
      }
      const siguiente = await qh.conectarMt5();
      setConexiones(siguiente);
      if (siguiente.mt5.pareo?.estado === 'lista') {
        setClaveMt5('');
        setAvisoClave('Clave guardada y verificada. Ya podés cerrar esto.');
      } else {
        setAvisoClave('MetaTrader 5 no aceptó la clave. Revisá que la hayas copiado de Opciones → MCP.');
      }
    } catch (error) {
      setAvisoClave(error instanceof Error ? error.message : String(error));
    } finally {
      setProbandaClave(false);
    }
  }, [qh, claveMt5]);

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
          onClick={alternarPanelTocado}
          onPointerDown={alApuntar}
          onPointerMove={alMover}
          onPointerUp={alSoltar}
          onPointerCancel={alSoltar}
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
            className="orbe__accion-ancha qh-no-drag"
            onClick={() => void qh?.abrirCentroControl()}
          >
            Panel de Control
          </button>

          {conexiones ? (
            <div className="orbe__conexiones-directas qh-no-drag">
              <BotonConexion
                conexion={
                  conectandoServicios.desktop
                    ? { ...conexiones.tradingViewDesktop, estado: 'conectando' }
                    : conexiones.tradingViewDesktop
                }
                accion="Conectar TradingView"
                onConectar={() => void conectarServicio('desktop')}
              />
              <BotonConexion
                conexion={
                  conectandoServicios.mt5
                    ? { ...conexiones.mt5, estado: 'conectando' }
                    : conexiones.mt5
                }
                accion="Conectar MT5"
                onConectar={() => void conectarServicio('mt5')}
              />
              <CartaPareoMt5
                pareo={conexiones.mt5.pareo}
                clave={claveMt5}
                onClave={setClaveMt5}
                aviso={avisoClave}
                probando={probandaClave}
                onGuardar={() => void guardarClaveMt5()}
              />
            </div>
          ) : null}

          <div className="orbe__pantalla qh-no-drag">
            <button
              type="button"
              data-on={estado.observando}
              onClick={() => void alternarVision()}
              title="Mientras esté compartida, el asistente ve la pantalla en cada mensaje"
            >
              {estado.observando ? 'Dejar de ver la pantalla' : 'Compartir pantalla'}
            </button>
            <button
              type="button"
              className="orbe__aprendizaje"
              data-on={estado.aprendiendo}
              onClick={() => void alternarAprendizaje()}
              title="Aprende y guarda una estrategia estructurada con tu confirmación"
            >
              Modo Aprendizaje {estado.aprendiendo ? 'ON' : 'OFF'}
            </button>
          </div>

          {estado.observando ? (
            <p className="orbe__vision-nota qh-no-drag">
              Está viendo tu pantalla en cada mensaje.
            </p>
          ) : null}

          {actualizacion.disponible ? (
            <div className="orbe__actualizacion qh-no-drag">
              {actualizacion.descargando ? (
                <>
                  <span>Descargando v{actualizacion.version}… {actualizacion.progreso ?? 0}%</span>
                  <div className="orbe__progreso">
                    <div className="orbe__progreso-barra" style={{ width: `${actualizacion.progreso ?? 0}%` }} />
                  </div>
                </>
              ) : actualizacion.lista ? (
                <>
                  <span>Lista v{actualizacion.version}. Reiniciá para instalar.</span>
                  <button onClick={instalarActualizacion}>Instalar y reiniciar</button>
                </>
              ) : (
                <>
                  <span>Disponible v{actualizacion.version}</span>
                  <button onClick={verificarActualizacion}>Descargar</button>
                </>
              )}
            </div>
          ) : (
            <button
              type="button"
              className="orbe__accion-ancha qh-no-drag"
              onClick={verificarActualizacion}
              disabled={actualizacion.descargando}
            >
              Verificar actualizaciones
            </button>
          )}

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

/**
 * Un botón por conexión, sin desplegable ni pasos plegados.
 *
 * Antes esto era un `<details>` adentro de otro desplegable: apretabas
 * "Conectar", el proceso tardaba sus segundos y no pasaba nada visible, así
 * que no sabías si el clic había entrado. Ahora el botón mismo se convierte
 * en el indicador —"Conectando…" con la rueda girando— y el detalle sólo
 * aparece cuando hay algo que resolver.
 */
function BotonConexion({
  conexion,
  accion,
  onConectar,
}: {
  conexion: ConexionTrader;
  accion: string;
  onConectar: () => void;
}): JSX.Element {
  const conectando = conexion.estado === 'conectando';
  const conectado = conexion.estado === 'conectado';
  return (
    <div className="conexion-directa" data-estado={conexion.estado}>
      <button
        type="button"
        className="conexion-directa__boton"
        disabled={conectando || conectado}
        aria-busy={conectando}
        onClick={onConectar}
        title={conexion.detalle}
      >
        {conectando ? (
          <span className="conexion-directa__rueda" aria-hidden="true" />
        ) : (
          <span className="conexion-directa__punto" aria-hidden="true" />
        )}
        <span className="conexion-directa__texto">
          {conectando ? 'Conectando…' : conectado ? `${conexion.titulo} listo` : accion}
        </span>
      </button>
      {!conectando && !conectado && conexion.detalle ? (
        <p className="conexion-directa__detalle">{conexion.detalle}</p>
      ) : null}
    </div>
  );
}

/**
 * El cartel de pareo del MCP de MetaTrader 5.
 *
 * Aparece sólo cuando falta la clave o cuando MT5 dejó de reconocerla. Mientras
 * tanto el puente local ya quedó conectado, así que no hay ningún estado rojo:
 * esto es un paso más, y se hace una sola vez.
 */
function CartaPareoMt5({
  pareo,
  clave,
  onClave,
  aviso,
  probando,
  onGuardar,
}: {
  pareo: PareoMcp | undefined;
  clave: string;
  onClave: (valor: string) => void;
  aviso: string | null;
  probando: boolean;
  onGuardar: () => void;
}): JSX.Element | null {
  if (!pareo || pareo.estado === 'lista') return null;
  const rechazada = pareo.estado === 'rechazada';
  return (
    <div className="pareo-mcp" data-tipo={pareo.estado}>
      <strong className="pareo-mcp__titulo">
        {rechazada ? 'La clave dejó de servir' : 'Conectá la clave del MCP (una sola vez)'}
      </strong>
      <p className="pareo-mcp__texto">{pareo.detalle}</p>
      <ol className="pareo-mcp__pasos">
        <li>Abrí MetaTrader 5.</li>
        <li>
          Andá a <b>Herramientas → Opciones → pestaña MCP</b>.
        </li>
        <li>
          Tocá <b>Generar</b> si todavía no hay clave, y después <b>Copiar</b>.
        </li>
        <li>Pegala acá abajo.</li>
      </ol>
      <div className="pareo-mcp__fila">
        <input
          type="password"
          value={clave}
          placeholder="Pegá la clave del MCP…"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => onClave(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onGuardar();
          }}
        />
        <button type="button" onClick={onGuardar} disabled={probando || !clave.trim()}>
          {probando ? 'Guardando…' : 'Guardar clave'}
        </button>
      </div>
      {aviso ? <p className="pareo-mcp__aviso">{aviso}</p> : null}
      <p className="pareo-mcp__nota">
        Se guarda cifrada para tu usuario de Windows. No hace falta volver a pegarla.
      </p>
    </div>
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
  | 'aprendiendo'
  | 'lista'
  | 'dormido';

const TITULOS: Record<Visual, string> = {
  'sin-puente': 'No cargó el puente con el proceso principal',
  frenado: 'Frenado',
  error: 'Algo falló — abrí el panel para ver qué',
  conectando: 'Conectando…',
  hablando: 'Hablando',
  escuchando: 'Escuchando',
  observando: 'TradingView listo · imagen actual en cada mensaje',
  aprendiendo: 'Modo Aprendizaje · enseñando una estrategia',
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
  if (estado.aprendiendo) return 'aprendiendo';
  if (estado.observando) return 'observando';
  if (estado.sesion === 'lista') return 'lista';
  return 'dormido';
}
