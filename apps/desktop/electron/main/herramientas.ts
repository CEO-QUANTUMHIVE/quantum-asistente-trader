/** Ejecuta en Windows las herramientas declaradas a Gemini Live. */

import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { app, shell } from 'electron';
import {
  esAccionNavegacion,
  esAplicacionPermitida,
  esCarpetaPermitida,
  esDireccionDesplazamiento,
  normalizarUrl,
  textoRequerido,
  urlDeBusqueda,
  type AplicacionPermitida,
  type CarpetaPermitida,
  type LlamadaHerramienta,
  type RespuestaHerramienta,
} from './herramientas-definicion.js';
import { como, ErrorMt5, ErrorValidacion, mensajeDeError, tipoDeError } from './errores-rpc.js';
import type { NavegadorQuantum } from './navegador.js';
import type { InspectorWindows } from './windows-uia.js';
import type { ServicioTrader } from './trader/servicio.js';
import type { BotsMt5 } from './trader/bots-mt5.js';
import type { FiltroNoticias } from './trader/filtro-noticias.js';
import { MANIFIESTO_HERRAMIENTAS } from './trader/registro/manifiesto.js';

export interface ServiciosHerramientas {
  inspectorWindows?: InspectorWindows;
  trader?: ServicioTrader;
  bots?: BotsMt5;
  /** Filtro de noticias: calendario, pausas y configuración. */
  noticias?: FiltroNoticias;
  tituloVentana?: () => string | null;
  /**
   * Si el boton Aprender esta prendido. La memoria (trader_recordar,
   * trader_guardar_estrategia) solo se escribe con el boton: sin este dato
   * se toma como apagado. La bitacora de trading no depende de esto.
   */
  aprendiendo?: () => boolean;
}

export const MEMORIA_APAGADA =
  'La memoria esta apagada: solo se guarda con el boton Aprender prendido. ' +
  'Decile a la persona que lo prenda si quiere que lo recuerdes.';

function exigirAprender(servicios: ServiciosHerramientas): void {
  if (servicios.aprendiendo?.() !== true) throw new ErrorValidacion(MEMORIA_APAGADA);
}

function lanzar(programa: string): Promise<void> {
  return new Promise((resolver, rechazar) => {
    const proceso = spawn(programa, [], {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
      shell: false,
    });
    proceso.once('spawn', () => {
      proceso.unref();
      resolver();
    });
    proceso.once('error', rechazar);
  });
}

async function abrirAplicacion(
  nombre: AplicacionPermitida,
  navegador: NavegadorQuantum,
): Promise<string> {
  switch (nombre) {
    case 'navegador':
      return navegador.abrir('https://www.google.com');
    case 'explorador':
      await lanzar('explorer.exe');
      return 'Abrí el Explorador de Windows.';
    case 'bloc_de_notas':
      await lanzar('notepad.exe');
      return 'Abrí el Bloc de notas.';
    case 'calculadora':
      await lanzar('calc.exe');
      return 'Abrí la Calculadora.';
    case 'paint':
      await lanzar('mspaint.exe');
      return 'Abrí Paint.';
    case 'configuracion':
      await shell.openExternal('ms-settings:');
      return 'Abrí la Configuración de Windows.';
  }
}

function rutaDeCarpeta(nombre: CarpetaPermitida): string {
  switch (nombre) {
    case 'escritorio':
      return app.getPath('desktop');
    case 'documentos':
      return app.getPath('documents');
    case 'descargas':
      return app.getPath('downloads');
    case 'imagenes':
      return app.getPath('pictures');
  }
}

async function abrirCarpeta(nombre: CarpetaPermitida): Promise<string> {
  const error = await shell.openPath(rutaDeCarpeta(nombre));
  if (error) throw new Error(error);
  return `Abrí la carpeta ${nombre}.`;
}

async function ejecutarUna(
  llamada: LlamadaHerramienta,
  navegador: NavegadorQuantum,
  servicios: ServiciosHerramientas,
): Promise<RespuestaHerramienta> {
  const args = llamada.args ?? {};
  const traceId = typeof args['_trace_id'] === 'string' ? args['_trace_id'] : '';

  try {
    let output: string;

    switch (llamada.name) {
      case 'abrir_url': {
        const url = normalizarUrl(args['url']);
        output = await navegador.abrir(url);
        break;
      }
      case 'buscar_web': {
        const consulta = textoRequerido(args['consulta'], 'consulta');
        await navegador.abrir(urlDeBusqueda(consulta));
        output = `Abrí la búsqueda en el Navegador Quantum: ${consulta}`;
        break;
      }
      case 'abrir_aplicacion': {
        const nombre = args['aplicacion'];
        if (!esAplicacionPermitida(nombre)) throw new Error('esa aplicación no está permitida');
        output = await abrirAplicacion(nombre, navegador);
        break;
      }
      case 'abrir_carpeta': {
        const nombre = args['carpeta'];
        if (!esCarpetaPermitida(nombre)) throw new Error('esa carpeta no está permitida');
        output = await abrirCarpeta(nombre);
        break;
      }
      case 'inspeccionar_pagina': {
        output = JSON.stringify(await navegador.inspeccionar());
        break;
      }
      case 'hacer_click': {
        const textoRespaldo = typeof args['texto'] === 'string' ? args['texto'] : undefined;
        output = await navegador.hacerClick(args['control'], args['confirmado'] === true, textoRespaldo);
        break;
      }
      case 'escribir_en_pagina': {
        const texto = textoRequerido(args['texto'], 'texto', 2000);
        const etiquetaRespaldo = typeof args['etiqueta'] === 'string' ? args['etiqueta'] : undefined;
        output = await navegador.escribir(args['control'], texto, etiquetaRespaldo);
        break;
      }
      case 'desplazar_pagina': {
        const direccion = args['direccion'];
        if (!esDireccionDesplazamiento(direccion)) throw new Error('direccion no permitida');
        output = await navegador.desplazar(direccion);
        break;
      }
      case 'navegar_pagina': {
        const accion = args['accion'];
        if (!esAccionNavegacion(accion)) throw new Error('accion de navegacion no permitida');
        output = await navegador.navegar(accion);
        break;
      }
      case 'inspeccionar_windows': {
        if (!servicios.inspectorWindows) throw new Error('La inspeccion local de Windows no esta disponible.');
        output = JSON.stringify(
          await servicios.inspectorWindows.inspeccionar(servicios.tituloVentana?.()),
        );
        break;
      }
      case 'trader_estado_grafico': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.estadoGrafico());
        break;
      }
      case 'trader_capturar_estado': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.capturarEstado());
        break;
      }
      case 'trader_verificar_cambio': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.verificarCambio(args as Record<string, unknown>));
        break;
      }
      case 'trader_estado_mt5': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.estadoMt5());
        break;
      }
      case 'trader_mt5': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.traderMt5(args as Record<string, unknown>));
        break;
      }
      case 'trader_noticias': {
        if (!servicios.noticias) throw new Error('El filtro de noticias no esta disponible.');
        output = JSON.stringify(await servicios.noticias.herramienta(args as Record<string, unknown>));
        break;
      }
      case 'trader_exportar_velas': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        const carpeta = join(process.env['LOCALAPPDATA'] ?? homedir(), 'QuantumTrader', 'datos');
        output = JSON.stringify(await servicios.trader.exportarVelas(args as Record<string, unknown>, carpeta));
        break;
      }
      case 'trader_buscar_en_pantalla': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.buscarEnPantalla());
        break;
      }
      case 'trader_clickear_en_pantalla': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = String(await servicios.trader.clickearEnPantalla(args));
        break;
      }
      case 'trader_bitacora': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.bitacoraLeer(args));
        break;
      }
      case 'trader_bitacora_anotar': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.bitacoraAnotar(args));
        break;
      }
      case 'trader_psicotrading': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.psicotradingLeer(args));
        break;
      }
      case 'trader_checkin_emocional': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.psicotradingCheckin(args));
        break;
      }
      case 'trader_cambiar_simbolo': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(
          await servicios.trader.cambiarSimbolo(textoRequerido(args['simbolo'], 'simbolo', 40)),
        );
        break;
      }
      case 'trader_cambiar_temporalidad': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(
          await servicios.trader.cambiarTemporalidad(
            textoRequerido(args['temporalidad'], 'temporalidad', 10),
          ),
        );
        break;
      }
      case 'trader_multi_temporalidad': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.multiTemporalidad(args['temporalidades']));
        await servicios.trader.registrarAnalisis('trader_multi_temporalidad');
        break;
      }
      case 'trader_agregar_indicador': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.agregarIndicador(args['nombre']));
        break;
      }
      case 'trader_configurar_indicador': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(
          await servicios.trader.configurarIndicador(args['entityId'], args['inputs']),
        );
        break;
      }
      case 'trader_eliminar_indicador': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(
          await servicios.trader.eliminarIndicador(args['entityId'], args['nombre']),
        );
        break;
      }
      case 'trader_mostrar_indicador': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.alternarIndicador(args['entityId'], true));
        break;
      }
      case 'trader_ocultar_indicador': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.alternarIndicador(args['entityId'], false));
        break;
      }
      case 'trader_dibujar_nivel': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.dibujarNivel(args));
        break;
      }
      case 'trader_dibujar_linea_vertical': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.dibujarLineaVertical(args));
        break;
      }
      case 'trader_dibujar_tendencia': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.dibujarTendencia(args));
        break;
      }
      case 'trader_leer_dibujos': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.leerDibujos());
        break;
      }
      case 'trader_dibujar_fibonacci': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.dibujarFibonacci(args));
        break;
      }
      case 'trader_dibujar_rectangulo': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.dibujarRectangulo(args));
        break;
      }
      case 'trader_listar_pestanas': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.listarPestanas());
        break;
      }
      case 'trader_cambiar_pestana': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.cambiarPestana(args));
        break;
      }
      case 'trader_nueva_pestana': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.nuevaPestana());
        break;
      }
      case 'trader_cerrar_pestana': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.cerrarPestana(args));
        break;
      }
      case 'trader_cambiar_layout': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.cambiarLayout(args['layout']));
        break;
      }
      case 'trader_leer_watchlist': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.leerWatchlist());
        break;
      }
      case 'trader_eliminar_dibujo': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.eliminarDibujo(args['entityId']));
        break;
      }
      case 'trader_eliminar_todos_dibujos': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.eliminarTodosLosDibujos());
        break;
      }
      case 'trader_dibujar_long_position': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.dibujarLongPosition(args));
        break;
      }
      case 'trader_dibujar_short_position': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.dibujarShortPosition(args));
        break;
      }
      case 'trader_crear_alerta': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.crearAlerta(args));
        break;
      }
      case 'trader_preparar_orden': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        const pausa = await servicios.noticias?.bloqueoDeOrden(String(args['simbolo'] ?? ''));
        if (pausa) throw new ErrorValidacion(`${pausa} La orden no se prepara (filtro de noticias).`);
        output = JSON.stringify(await servicios.trader.prepararOrden(args));
        break;
      }
      case 'trader_confirmar_orden': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(
          await servicios.trader.confirmarOrden(textoRequerido(args['id'], 'id', 100)),
        );
        break;
      }
      case 'trader_perfil': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.perfil());
        break;
      }
      case 'trader_activar_estrategia': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.activarEstrategia(args as Record<string, unknown>));
        break;
      }
      case 'trader_cerrar_posicion': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.cerrarPosicion(args as Record<string, unknown>));
        break;
      }
      case 'trader_modificar_posicion': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.modificarPosicion(args as Record<string, unknown>));
        break;
      }
      case 'trader_instalar_ea':
      case 'trader_cargar_ea':
      case 'trader_probar_ea':
      case 'trader_operar_ea':
      case 'trader_detener_ea':
      case 'trader_estado_ea': {
        const bots = servicios.bots;
        if (!bots) throw new Error('El servicio de bots no esta disponible.');
        const acciones: Record<string, () => Promise<unknown>> = {
          trader_instalar_ea: () => bots.instalar(args),
          trader_cargar_ea: () => bots.cargar(args),
          trader_probar_ea: () => bots.probar(args),
          trader_operar_ea: () => bots.operar(args),
          trader_detener_ea: () => bots.detener(args),
          trader_estado_ea: () => bots.estado(),
        };
        output = JSON.stringify(await como(acciones[llamada.name]!(), ErrorMt5));
        break;
      }
      case 'trader_consultar_memoria': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.consultarMemoria(args));
        break;
      }
      case 'trader_recordar': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        exigirAprender(servicios);
        output = JSON.stringify(await servicios.trader.recordar(args));
        break;
      }
      case 'trader_obtener_ohlcv': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.obtenerOhlcv(args['limite']));
        await servicios.trader.registrarAnalisis('trader_obtener_ohlcv');
        break;
      }
      case 'trader_obtener_quote': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.obtenerQuote(args['simbolo']));
        break;
      }
      case 'trader_valores_indicadores': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.valoresIndicadores());
        await servicios.trader.registrarAnalisis('trader_valores_indicadores');
        break;
      }
      case 'trader_listar_alertas': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.listarAlertas());
        break;
      }
      case 'trader_eliminar_alertas': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.eliminarAlertas(args));
        break;
      }
      case 'trader_pine_leer': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.obtenerFuentePine());
        break;
      }
      case 'trader_pine_establecer': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.establecerFuentePine(args));
        break;
      }
      case 'trader_pine_errores': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.obtenerErroresPine());
        break;
      }
      case 'trader_pine_compilar': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.compilarPine());
        break;
      }
      case 'trader_listar_paneles': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.listarPaneles());
        break;
      }
      case 'trader_enfocar_panel': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.enfocarPanel(args['index']));
        break;
      }
      case 'trader_simbolo_panel': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.establecerSimboloPanel(args));
        break;
      }
      case 'trader_watchlist_agregar': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.agregarWatchlist(args));
        break;
      }
      case 'trader_watchlist_quitar': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.quitarWatchlist(args));
        break;
      }
      case 'trader_replay_estado':
      case 'trader_replay_iniciar':
      case 'trader_replay_avanzar':
      case 'trader_replay_autoplay':
      case 'trader_replay_detener': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        const accion = llamada.name.replace('trader_replay_', '');
        output = JSON.stringify(await servicios.trader.gestionarReplay(accion, args));
        break;
      }
      case 'trader_strategy_resultados': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.resultadosEstrategia());
        break;
      }
      case 'trader_strategy_operaciones': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.operacionesEstrategia(args['max_trades']));
        break;
      }
      case 'trader_guardar_estrategia': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        exigirAprender(servicios);
        output = JSON.stringify(await servicios.trader.guardarEstrategia(args));
        break;
      }
      case 'trader_consultar_conocimiento': {
        output = JSON.stringify({ nota: 'Herramienta gestionada por el motor de voz, no por Electron.' });
        break;
      }
      case 'trader_consultar_habilidad': {
        output = JSON.stringify({ nota: 'Herramienta gestionada por el motor de voz, no por Electron.' });
        break;
      }
      case 'trader_comite':
      case 'trader_modo_sombra': {
        output = JSON.stringify({ nota: 'Herramienta gestionada por el motor de voz, no por Electron.' });
        break;
      }
      case 'trader_cargar_estrategia': {
        output = JSON.stringify({ nota: 'Herramienta gestionada por el motor de voz, no por Electron.' });
        break;
      }
      default:
        throw new Error(`herramienta desconocida: ${llamada.name}`);
    }

    const manifiesto = MANIFIESTO_HERRAMIENTAS.find((herramienta) => herramienta.name === llamada.name);
    if (manifiesto?.needsVerification) {
      let dato: Record<string, unknown> | null = null;
      try {
        const parseado = JSON.parse(output) as unknown;
        if (parseado && typeof parseado === 'object') dato = parseado as Record<string, unknown>;
      } catch {
        // Una acción verificable debe devolver JSON estructurado; texto libre no alcanza como evidencia.
      }
      const confirmado = dato?.['success'] === true && (dato['verified'] === true || dato['verificado'] === true);
      if (!confirmado) throw new Error(`La herramienta ${llamada.name} no devolvió una verificación observable; no se informará como realizada.`);
    }

    return { id: llamada.id, name: llamada.name, response: { output } };
  } catch (error) {
    return {
      id: llamada.id,
      name: llamada.name,
      response: {
        error: {
          ok: false,
          tipo: tipoDeError(error),
          tool: llamada.name,
          trace_id: traceId,
          mensaje: mensajeDeError(error),
        },
      },
    };
  }
}

export async function ejecutarHerramientas(
  llamadas: LlamadaHerramienta[],
  navegador: NavegadorQuantum,
  servicios: ServiciosHerramientas = {},
): Promise<RespuestaHerramienta[]> {
  const respuestas: RespuestaHerramienta[] = [];
  for (const llamada of llamadas) respuestas.push(await ejecutarUna(llamada, navegador, servicios));
  return respuestas;
}
