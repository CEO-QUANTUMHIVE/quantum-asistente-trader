import { describe, expect, it } from 'vitest';
import {
  HERRAMIENTAS_LIVE,
  esAccionNavegacion,
  esAplicacionPermitida,
  esCarpetaPermitida,
  esDireccionDesplazamiento,
  esEtiquetaSensible,
  indiceDeControl,
  normalizarUrl,
  urlDeBusqueda,
} from '../electron/main/herramientas-definicion.js';

describe('herramientas del escritorio', () => {
  it('declara las herramientas acotadas del escritorio y el navegador', () => {
    const nombres = HERRAMIENTAS_LIVE[0].functionDeclarations.map((f) => f.name);
    expect(nombres).toEqual([
      'abrir_url',
      'buscar_web',
      'abrir_aplicacion',
      'abrir_carpeta',
      'inspeccionar_pagina',
      'hacer_click',
      'escribir_en_pagina',
      'desplazar_pagina',
      'navegar_pagina',
      'inspeccionar_windows',
      'trader_estado_grafico',
      'trader_capturar_estado',
      'trader_verificar_cambio',
      'trader_estado_mt5',
      'trader_mt5',
      'trader_bitacora',
      'trader_bitacora_anotar',
      'trader_psicotrading',
      'trader_checkin_emocional',
      'trader_cambiar_simbolo',
      'trader_cambiar_temporalidad',
      'trader_multi_temporalidad',
      'trader_agregar_indicador',
      'trader_configurar_indicador',
      'trader_eliminar_indicador',
      'trader_mostrar_indicador',
      'trader_ocultar_indicador',
      'trader_buscar_en_pantalla',
      'trader_clickear_en_pantalla',
      'trader_dibujar_nivel',
      'trader_dibujar_linea_vertical',
      'trader_dibujar_tendencia',
      'trader_dibujar_fibonacci',
      'trader_dibujar_rectangulo',
      'trader_listar_pestanas',
      'trader_cambiar_pestana',
      'trader_nueva_pestana',
      'trader_cerrar_pestana',
      'trader_cambiar_layout',
      'trader_leer_watchlist',
      'trader_obtener_ohlcv',
      'trader_obtener_quote',
      'trader_valores_indicadores',
      'trader_listar_alertas',
      'trader_eliminar_alertas',
      'trader_pine_leer',
      'trader_pine_establecer',
      'trader_pine_errores',
      'trader_pine_compilar',
      'trader_listar_paneles',
      'trader_enfocar_panel',
      'trader_simbolo_panel',
      'trader_watchlist_agregar',
      'trader_watchlist_quitar',
      'trader_replay_estado',
      'trader_replay_iniciar',
      'trader_replay_avanzar',
      'trader_replay_autoplay',
      'trader_replay_detener',
      'trader_strategy_resultados',
      'trader_strategy_operaciones',
      'trader_eliminar_dibujo',
      'trader_eliminar_todos_dibujos',
      'trader_dibujar_long_position',
      'trader_dibujar_short_position',
      'trader_crear_alerta',
      'trader_preparar_orden',
      'trader_confirmar_orden',
      'trader_perfil',
      'trader_activar_estrategia',
      'trader_cerrar_posicion',
      'trader_modificar_posicion',
      'trader_consultar_memoria',
      'trader_recordar',
      'trader_guardar_estrategia',
      'trader_consultar_conocimiento',
      'trader_consultar_habilidad',
      'trader_cargar_estrategia',
    ]);
  });

  it('agrega https a una dirección sin esquema', () => {
    expect(normalizarUrl('example.com')).toBe('https://example.com/');
  });

  it('rechaza protocolos peligrosos y credenciales embebidas', () => {
    expect(() => normalizarUrl('file:///C:/Windows')).toThrow(/http/);
    expect(() => normalizarUrl('https://usuario:clave@example.com')).toThrow(/credenciales/);
  });

  it('codifica correctamente una búsqueda', () => {
    expect(urlDeBusqueda('Quantum Assistant voz')).toBe(
      'https://www.google.com/search?q=Quantum%20Assistant%20voz',
    );
  });

  it('sólo acepta aplicaciones y carpetas de las listas', () => {
    expect(esAplicacionPermitida('calculadora')).toBe(true);
    expect(esAplicacionPermitida('powershell')).toBe(false);
    expect(esCarpetaPermitida('descargas')).toBe(true);
    expect(esCarpetaPermitida('C:\\')).toBe(false);
  });

  it('valida controles y acciones del navegador', () => {
    expect(indiceDeControl('qh-1')).toBe(0);
    expect(indiceDeControl('qh-80')).toBe(79);
    expect(() => indiceDeControl('button-1')).toThrow(/identificador/);
    expect(esDireccionDesplazamiento('abajo')).toBe(true);
    expect(esDireccionDesplazamiento('izquierda')).toBe(false);
    expect(esAccionNavegacion('recargar')).toBe(true);
    expect(esAccionNavegacion('cerrar')).toBe(false);
  });

  it('detecta acciones web que requieren confirmación', () => {
    expect(esEtiquetaSensible('Comprar ahora')).toBe(true);
    expect(esEtiquetaSensible('Delete account')).toBe(true);
    expect(esEtiquetaSensible('Ver detalles')).toBe(false);
  });
});
