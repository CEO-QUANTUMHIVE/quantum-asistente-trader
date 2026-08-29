/** Ejecuta en Windows las herramientas declaradas a Gemini Live. */

import { spawn } from 'node:child_process';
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
import { mensajeDeError, tipoDeError } from './errores-rpc.js';
import type { NavegadorQuantum } from './navegador.js';
import type { InspectorWindows } from './windows-uia.js';
import type { ServicioTrader } from './trader/servicio.js';

export interface ServiciosHerramientas {
  inspectorWindows?: InspectorWindows;
  trader?: ServicioTrader;
  tituloVentana?: () => string | null;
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
      case 'trader_dibujar_tendencia': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.dibujarTendencia(args));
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
      case 'trader_consultar_memoria': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.consultarMemoria(args));
        break;
      }
      case 'trader_recordar': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
        output = JSON.stringify(await servicios.trader.recordar(args));
        break;
      }
      case 'trader_guardar_estrategia': {
        if (!servicios.trader) throw new Error('El servicio Trader no esta disponible.');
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
      case 'trader_cargar_estrategia': {
        output = JSON.stringify({ nota: 'Herramienta gestionada por el motor de voz, no por Electron.' });
        break;
      }
      default:
        throw new Error(`herramienta desconocida: ${llamada.name}`);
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
