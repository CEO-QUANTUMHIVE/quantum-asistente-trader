/**
 * Contrato de las acciones que Gemini Live puede pedirle al escritorio.
 *
 * La lista es deliberadamente corta. El modelo elige una herramienta y sus
 * argumentos, pero nunca recibe una consola ni una ruta ejecutable arbitraria.
 */

import type { ErrorHerramientaJson } from './errores-rpc.js';

/** Límites de riesgo de una estrategia: los hace cumplir `limites-estrategia.ts` antes de cada orden. */
const LIMITES_ESTRATEGIA = {
  type: 'OBJECT',
  description: 'Gestion de riesgo que definio la persona. Solo lo que dijo: lo que falta no limita. Porcentajes del saldo.',
  properties: {
    riesgoPorOperacionPct: { type: 'NUMBER' },
    perdidaDiariaMaxPct: { type: 'NUMBER' },
    drawdownMaxPct: { type: 'NUMBER' },
    balanceReferencia: { type: 'NUMBER', description: 'Saldo inicial de la cuenta para medir el drawdown (fondeo).' },
    loteMaximo: { type: 'NUMBER' },
    operacionesMaxDia: { type: 'NUMBER' },
    stopLossObligatorio: { type: 'BOOLEAN' },
    ratioMinimo: { type: 'NUMBER', description: 'Beneficio sobre riesgo minimo: 2 es 1 a 2.' },
    horario: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          desde: { type: 'STRING', description: 'HH:MM' },
          hasta: { type: 'STRING', description: 'HH:MM' },
          zona: { type: 'STRING', description: 'Zona IANA, ej. America/New_York' },
        },
        required: ['desde', 'hasta'],
      },
    },
  },
} as const;

export const APLICACIONES_PERMITIDAS = [
  'navegador',
  'explorador',
  'bloc_de_notas',
  'calculadora',
  'paint',
  'configuracion',
] as const;

export const CARPETAS_PERMITIDAS = [
  'escritorio',
  'documentos',
  'descargas',
  'imagenes',
] as const;

export const DIRECCIONES_DESPLAZAMIENTO = ['arriba', 'abajo', 'inicio', 'fin'] as const;
export const ACCIONES_NAVEGACION = ['atras', 'adelante', 'recargar'] as const;

export type AplicacionPermitida = (typeof APLICACIONES_PERMITIDAS)[number];
export type CarpetaPermitida = (typeof CARPETAS_PERMITIDAS)[number];
export type DireccionDesplazamiento = (typeof DIRECCIONES_DESPLAZAMIENTO)[number];
export type AccionNavegacion = (typeof ACCIONES_NAVEGACION)[number];

export interface LlamadaHerramienta {
  id: string;
  name: string;
  args?: Record<string, unknown>;
}

export interface RespuestaHerramienta {
  id: string;
  name: string;
  response: { output: string } | { error: ErrorHerramientaJson };
}

export const HERRAMIENTAS_LIVE = [
  {
    functionDeclarations: [
      {
        name: 'abrir_url',
        description:
          'Abre una URL en una pestaña del navegador predeterminado. Usar sólo cuando la persona lo pide explícitamente.',
        parameters: {
          type: 'OBJECT',
          properties: {
            url: {
              type: 'STRING',
              description: 'Dirección web http o https que se debe abrir.',
            },
          },
          required: ['url'],
        },
      },
      {
        name: 'buscar_web',
        description:
          'Abre una pestaña con una búsqueda web. Usar sólo cuando la persona pide buscar algo.',
        parameters: {
          type: 'OBJECT',
          properties: {
            consulta: {
              type: 'STRING',
              description: 'Texto exacto que la persona quiere buscar.',
            },
          },
          required: ['consulta'],
        },
      },
      {
        name: 'abrir_aplicacion',
        description:
          'Abre una aplicación segura de la lista. Si la persona pide otra aplicación, explicá que todavía no está habilitada.',
        parameters: {
          type: 'OBJECT',
          properties: {
            aplicacion: {
              type: 'STRING',
              enum: APLICACIONES_PERMITIDAS,
              description: 'Aplicación permitida que se debe abrir.',
            },
          },
          required: ['aplicacion'],
        },
      },
      {
        name: 'abrir_carpeta',
        description: 'Abre una carpeta personal conocida en el Explorador de Windows.',
        parameters: {
          type: 'OBJECT',
          properties: {
            carpeta: {
              type: 'STRING',
              enum: CARPETAS_PERMITIDAS,
              description: 'Carpeta conocida que se debe abrir.',
            },
          },
          required: ['carpeta'],
        },
      },
      {
        name: 'inspeccionar_pagina',
        description:
          'Lee el titulo, la URL, el texto visible y los controles numerados de la pagina abierta en el Navegador Quantum. Usar antes de hacer clic o escribir; nunca adivinar identificadores.',
        parameters: { type: 'OBJECT', properties: {} },
      },
      {
        name: 'hacer_click',
        description:
          'Hace clic en un control devuelto por inspeccionar_pagina. SIEMPRE mandar tambien "texto" con la etiqueta exacta que devolvio inspeccionar_pagina para ese control: si el identificador ya no coincide porque la pagina cambio, se busca ese texto y se hace clic igual en el mismo llamado, sin volver a preguntar ni re-inspeccionar. Para comprar, pagar, borrar, publicar, enviar o confirmar una accion sensible, primero hay que pedir confirmacion al usuario y luego enviar confirmado=true.',
        parameters: {
          type: 'OBJECT',
          properties: {
            control: {
              type: 'STRING',
              description: 'Identificador exacto del control, por ejemplo qh-3.',
            },
            texto: {
              type: 'STRING',
              description:
                'La etiqueta o texto de ese control tal como aparecio en inspeccionar_pagina. Obligatorio: es el respaldo que permite hacer clic aunque el identificador haya cambiado.',
            },
            confirmado: {
              type: 'BOOLEAN',
              description: 'Verdadero solamente si el usuario confirmo expresamente la accion sensible.',
            },
          },
          required: ['control', 'texto'],
        },
      },
      {
        name: 'escribir_en_pagina',
        description:
          'Escribe texto en un campo devuelto por inspeccionar_pagina. SIEMPRE mandar tambien "etiqueta" con la etiqueta/placeholder exacto de ese campo segun inspeccionar_pagina: si el identificador ya no coincide porque la pagina cambio, se busca ese campo por su etiqueta y se escribe igual en el mismo llamado. Nunca se habilita para contrasenas, tarjetas, archivos ni otros campos protegidos.',
        parameters: {
          type: 'OBJECT',
          properties: {
            control: {
              type: 'STRING',
              description: 'Identificador exacto del campo, por ejemplo qh-5.',
            },
            etiqueta: {
              type: 'STRING',
              description:
                'La etiqueta o placeholder de ese campo tal como aparecio en inspeccionar_pagina. Obligatorio: es el respaldo que permite escribir aunque el identificador haya cambiado.',
            },
            texto: {
              type: 'STRING',
              description: 'Texto solicitado por el usuario.',
            },
          },
          required: ['control', 'etiqueta', 'texto'],
        },
      },
      {
        name: 'desplazar_pagina',
        description: 'Desplaza la pagina del Navegador Quantum.',
        parameters: {
          type: 'OBJECT',
          properties: {
            direccion: {
              type: 'STRING',
              enum: DIRECCIONES_DESPLAZAMIENTO,
              description: 'Direccion del desplazamiento.',
            },
          },
          required: ['direccion'],
        },
      },
      {
        name: 'navegar_pagina',
        description: 'Navega hacia atras, adelante o recarga la pagina actual.',
        parameters: {
          type: 'OBJECT',
          properties: {
            accion: {
              type: 'STRING',
              enum: ACCIONES_NAVEGACION,
              description: 'Accion de navegacion solicitada.',
            },
          },
          required: ['accion'],
        },
      },
      {
        name: 'inspeccionar_windows',
        description:
          'Lee localmente la estructura accesible de la ventana elegida en Windows. No toma ni envia capturas al modelo. Usar antes de responder sobre otra aplicacion del escritorio.',
        parameters: { type: 'OBJECT', properties: {} },
      },
      {
        name: 'trader_estado_grafico',
        description:
          'Obtiene desde la conexion local de TradingView Desktop o Web el simbolo, temporalidad, indicadores y estado actual. Usar antes de analizar; nunca pedir al usuario una URL de conexion.',
        parameters: { type: 'OBJECT', properties: {} },
      },
      {
        name: 'trader_capturar_estado',
        description:
          'Captura un snapshot ligero del estado actual del gráfico (symbol, resolution, studiesCount, studies: lista de {id, name} -- el name es el que hay que mirar para saber si un indicador como Bandas de Bollinger (aparece como "MBB") está puesto, un id solo no dice nada -- precio). Usar ANTES de una acción relevante para después pasar el resultado a trader_verificar_cambio. Patrón: capturar → actuar → verificar.',
        parameters: { type: 'OBJECT', properties: {} },
      },
      {
        name: 'trader_verificar_cambio',
        description:
          'Verificador universal: compara un snapshot "antes" (de trader_capturar_estado) con el estado actual y devuelve qué cambió. Usar DESPUÉS de una acción para confirmar que realmente produjo el cambio esperado. Nunca asumir éxito sin verificar. Patrón: capturar → actuar → verificar.',
        parameters: {
          type: 'OBJECT',
          properties: {
            symbol: { type: 'STRING', description: 'symbol del snapshot "antes".' },
            resolution: { type: 'STRING', description: 'resolution del snapshot "antes".' },
            studiesCount: { type: 'NUMBER', description: 'studiesCount del snapshot "antes".' },
            studyIds: { type: 'ARRAY', items: { type: 'STRING' }, description: 'studyIds del snapshot "antes".' },
            precio: { type: 'OBJECT', description: 'precio del snapshot "antes".' },
            timestamp: { type: 'NUMBER', description: 'timestamp del snapshot "antes".' },
          },
          required: ['symbol', 'resolution', 'studiesCount', 'timestamp'],
        },
      },
      {
        name: 'trader_estado_mt5',
        description:
          'Consulta el puente local de MetaTrader 5 y devuelve: conectado, cuentas, cuentaActiva, servidor, moneda, demo y operacionPermitida. Si el MCP de MT5 esta pareado, agrega un bloque "mcp" con la cuenta (balance, equity, margen) y las posiciones abiertas; si no esta pareado ese bloque no existe. Para precio, velas u otra lectura en vivo usa trader_mt5. Usar antes de responder sobre MT5; nunca pedir una URL de conexion.',
        parameters: { type: 'OBJECT', properties: {} },
      },
      {
        name: 'trader_mt5',
        description:
          'Lee datos en vivo de MetaTrader 5 por su servidor MCP. Para PRECIO usa get_marketwatch_symbols con el argumento symbol (por ejemplo clave symbol, valor XAUUSD): devuelve ese simbolo con su bid y ask reales del bróker; sin el argumento devuelve toda la watchlist visible con sus cotizaciones, que sirve para listar pero abruma, asi que para un precio puntual pon siempre el filtro symbol. Para VELAS usa get_chart_history con cuatro argumentos: symbol, period (M1 M5 M15 M30 H1 H4 D1, entre otros), datetime_from y datetime_to en ISO 8601, y las velas vienen en la clave history; si no sabes la hora actual, pedi primero get_time_information, que devuelve utc_time y trade_server_last_known_time. Tambien hay get_trading_account_info (balance, equity, margen, tipo de cuenta), get_trading_open_positions (posiciones abiertas), economic_calendar_list_events_by_currency (calendario) y list_available_indicators. Tambien: marketdata_symbol_search y marketdata_symbol_get (buscar un simbolo y sus datos del broker), get_trading_history_positions y get_trading_history_orders (historial), economic_calendar_list_values_last (ultimos datos del calendario), get_expert_journal y get_terminal_journal (diarios, para ver por que algo fallo) y list_available_expert_advisors. "herramienta" es el nombre tal cual del servidor. "argumentos" va como LISTA de pares clave/valor, nunca como objeto: por ejemplo clave symbol con valor XAUUSD, o clave limit con valor 100; si esa herramienta no lleva argumentos, dejalo vacio. Si la respuesta viene con un error que enumera los parametros faltantes, vuelve a llamar corrigiendolos. No hace ordenes ni toca archivos ni manda peticiones por internet. Si la llamada falla o viene marcada como error, repeti ese error al usuario: nunca lo reemplaces por un precio, un saldo o una posicion que no leiste. Si la respuesta dice que falta la clave del MCP, pasale ese texto tal cual al usuario.',
        parameters: {
          type: 'OBJECT',
          properties: {
            herramienta: {
              type: 'STRING',
              description: 'Nombre exacto de la herramienta del MCP, por ejemplo get_trading_account_info.',
            },
            argumentos: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  clave: { type: 'STRING', description: 'Nombre del parametro, por ejemplo symbol.' },
                  valor: {
                    description: 'Valor del parametro: texto, numero, booleano o lista de esos.',
                    anyOf: [
                      { type: 'STRING' },
                      { type: 'NUMBER' },
                      { type: 'BOOLEAN' },
                      {
                        type: 'ARRAY',
                        items: { anyOf: [{ type: 'STRING' }, { type: 'NUMBER' }, { type: 'BOOLEAN' }] },
                      },
                    ],
                  },
                },
                required: ['clave', 'valor'],
                additionalProperties: false,
              },
              description: 'Parametros de esa herramienta, como pares clave/valor. Lista vacia si no lleva ninguno.',
            },
          },
          required: ['herramienta'],
        },
      },
      {
        name: 'trader_bitacora',
        description:
          'Bitácora de trading: el calendario con los días ganadores y perdedores. Con accion=resumen devuelve el agregado por día (profit, operaciones, ganadoras, perdedoras, racha, mejor y peor día) y con accion=dia el detalle de esa fecha: cada operación cerrada con su profit, su motivo de cierre (Stop loss, Take profit, manual) y sus anotaciones. Los números salen del historial real de MT5 leído al momento, no de una copia guardada. Si MT5 no conecta el error viene marcado: nunca respondas "no hubo operaciones" por tu cuenta, eso sería mentirle al usuario con un sistema caído.',
        parameters: {
          type: 'OBJECT',
          properties: {
            accion: {
              type: 'STRING',
              enum: ['resumen', 'dia'],
              description: 'resumen para el calendario agregado, dia para el detalle de una fecha.',
            },
            fecha: { type: 'STRING', description: 'AAAA-MM-DD; sólo con accion=dia.' },
            dias: { type: 'NUMBER', description: 'Días hacia atrás que cubre resumen; 30 por defecto.' },
            desde: { type: 'STRING', description: 'Inicio AAAA-MM-DD; si falta se calcula desde "dias".' },
            hasta: { type: 'STRING', description: 'Fin AAAA-MM-DD; hoy por defecto.' },
          },
          required: [],
          additionalProperties: false,
        },
      },
      {
        name: 'trader_bitacora_anotar',
        description:
          'Escribe en la bitácora lo que MT5 no sabe: el porqué. Con positionId anota esa operación concreta (nota, emoción, setup, estrategia, reglas violadas); con fecha y sin positionId anota el día entero, que admite además psicología (qué se vio del comportamiento), errores (lista de lo que hay que corregir) y planRespetado. Los errores de un día se acumulan y no se pisan, así que anotá uno cada vez que lo veas. El positionId sale del detalle de trader_bitacora (accion=dia). Sólo guarda texto en el equipo: no toca MT5, no envía órdenes y no manda nada a internet.',
        parameters: {
          type: 'OBJECT',
          properties: {
            nota: { type: 'STRING', description: 'Qué pasó, por qué entraste, qué salió bien o mal.' },
            positionId: { type: 'STRING', description: 'Id de la operación; si falta, se anota el día completo.' },
            fecha: { type: 'STRING', description: 'AAAA-MM-DD; sólo cuando no hay positionId.' },
            emocion: { type: 'STRING', description: 'Cómo te sentiste al operar.' },
            setup: { type: 'STRING', description: 'Patrón o setup usado.' },
            estrategia: { type: 'STRING', description: 'Estrategia a la que pertenece.' },
            reglasVioladas: {
              type: 'ARRAY',
              items: { type: 'STRING' },
              description: 'Reglas de tu plan de trading que se rompieron acá.',
            },
            psicologia: {
              type: 'STRING',
              description:
                'Sólo con fecha (día entero): qué se vio del comportamiento ese día — prisa, venganza tras una pérdida, sobreconfianza después de una racha, operar fuera del plan.',
            },
            errores: {
              type: 'ARRAY',
              items: { type: 'STRING' },
              description:
                'Sólo con fecha: errores concretos a corregir, uno por item, en orden. Van a la sección de errores recurrentes del panel.',
            },
            intensidad: {
              type: 'NUMBER',
              description: 'Con positionId y una emoción de la lista: 1 (apenas) a 5 (dominó la decisión).',
            },
            momento: {
              type: 'STRING',
              enum: ['antes', 'durante', 'despues'],
              description: 'Con positionId: en qué momento de la operación se sintió la emoción.',
            },
            planRespetado: {
              type: 'BOOLEAN',
              description: 'Sólo con fecha: si ese día se respetó el plan de trading.',
            },
          },
          additionalProperties: false,
        },
      },
      {
        name: 'trader_psicotrading',
        description:
          'Psicotrading: lo que el historial de MT5 muestra del comportamiento y cómo salieron las operaciones según la emoción anotada. Detecta subir el lote tras una pérdida, volver a entrar enseguida tras perder (revancha), saltar de símbolo tras perder, rachas de 3 o más pérdidas, ganadoras cerradas antes del TP y, si se da el horario del plan, operar fuera de horario. Trae también los check-ins de sesión. Leé las advertencias y los límites en voz alta: con pocas operaciones un patrón puede ser casualidad, y mover el stop no se puede detectar desde el historial. Sólo lee.',
        parameters: {
          type: 'OBJECT',
          properties: {
            dias: { type: 'NUMBER', description: 'Días hacia atrás; 30 por defecto.' },
            desde: { type: 'STRING', description: 'Inicio AAAA-MM-DD; si falta se calcula desde "dias".' },
            hasta: { type: 'STRING', description: 'Fin AAAA-MM-DD; hoy por defecto.' },
            horarioDesde: { type: 'STRING', description: 'Inicio del horario del plan, HH:MM hora del bróker.' },
            horarioHasta: { type: 'STRING', description: 'Fin del horario del plan, HH:MM hora del bróker.' },
          },
          required: [],
          additionalProperties: false,
        },
      },
      {
        name: 'trader_checkin_emocional',
        description:
          'Registra cómo llega la persona a operar (momento=inicio) o cómo se va (momento=cierre): una emoción de la lista con intensidad 1 a 5, y opcionalmente energía 1 a 5 y una nota. Preguntale antes; no lo completes por tu cuenta. Sólo guarda en el equipo: no toca MT5.',
        parameters: {
          type: 'OBJECT',
          properties: {
            momento: { type: 'STRING', enum: ['inicio', 'cierre'], description: 'inicio antes de operar, cierre al terminar.' },
            emocion: {
              type: 'STRING',
              enum: ['calma', 'confianza', 'euforia', 'miedo', 'ansiedad', 'frustracion', 'impaciencia', 'venganza', 'aburrimiento', 'duda'],
              description: 'Cómo se siente.',
            },
            intensidad: { type: 'NUMBER', description: '1 (apenas) a 5 (domina).' },
            energia: { type: 'NUMBER', description: '1 (agotado) a 5 (descansado).' },
            nota: { type: 'STRING', description: 'Lo que la persona quiera agregar, con sus palabras.' },
            fecha: { type: 'STRING', description: 'AAAA-MM-DD; hoy por defecto.' },
          },
          required: ['momento', 'emocion', 'intensidad'],
          additionalProperties: false,
        },
      },
      {
        name: 'trader_cambiar_simbolo',
        description: 'Cambia el simbolo del grafico conectado en TradingView Desktop o Web.',
        parameters: {
          type: 'OBJECT',
          properties: { simbolo: { type: 'STRING', description: 'Ticker, por ejemplo BTCUSD, AAPL o ES1!.' } },
          required: ['simbolo'],
        },
      },
      {
        name: 'trader_cambiar_temporalidad',
        description: 'Cambia la temporalidad del grafico conectado: minutos numericos, D, W o M.',
        parameters: {
          type: 'OBJECT',
          properties: { temporalidad: { type: 'STRING', description: 'Ejemplos: 1, 5, 15, 60, D, W, M.' } },
          required: ['temporalidad'],
        },
      },
      {
        name: 'trader_multi_temporalidad',
        description:
          'Compara precio, maximo y minimo del simbolo conectado en varias temporalidades a la vez (ej. 5, 60 y D). El grafico va a cambiar de vista brevemente y vuelve a la temporalidad original al terminar. Requiere TradingView Desktop.',
        parameters: {
          type: 'OBJECT',
          properties: {
            temporalidades: {
              type: 'ARRAY',
              items: { type: 'STRING' },
              description: 'Hasta 5 temporalidades, por ejemplo ["5","60","D"].',
            },
          },
          required: ['temporalidades'],
        },
      },
      {
        name: 'trader_agregar_indicador',
        description:
          'Busca y agrega un indicador al grafico conectado (ej. "Bollinger Bands", "Relative Strength Index"). Usar el nombre completo en ingles. Devuelve entity_id y la lista real de parametros ajustables (id/valor); esos ids no tienen nombre fijo, hay que inferir por el valor actual y el orden convencional (fuente, periodo, desviacion) antes de llamar a trader_configurar_indicador. Requiere TradingView Desktop.',
        parameters: {
          type: 'OBJECT',
          properties: {
            nombre: { type: 'STRING', description: 'Nombre completo del indicador en ingles.' },
          },
          required: ['nombre'],
        },
      },
      {
        name: 'trader_configurar_indicador',
        description:
          'Ajusta parametros de un indicador ya agregado, usando los ids reales que devolvio trader_agregar_indicador (ej. in_1). Nunca inventar un id que no vino en esa respuesta.',
        parameters: {
          type: 'OBJECT',
          properties: {
            entityId: { type: 'STRING', description: 'entity_id devuelto por trader_agregar_indicador.' },
            inputs: {
              type: 'OBJECT',
              description: 'Mapa id->valor numerico, con ids reales del indicador (ej. {"in_1": 7}).',
            },
          },
          required: ['entityId', 'inputs'],
        },
      },
      {
        name: 'trader_eliminar_indicador',
        description:
          'Elimina un indicador real por su nombre visible o entity_id y comprueba que desaparecio. Para pedidos naturales como "borra Sessions", preferir nombre. No afirmar exito salvo que devuelva success=true y verificado=true. Requiere TradingView Desktop.',
        parameters: {
          type: 'OBJECT',
          properties: {
            nombre: { type: 'STRING', description: 'Nombre visible del indicador, por ejemplo Sessions, MBB o Bollinger Bands.' },
            entityId: { type: 'STRING', description: 'entity_id real, si ya se conoce.' },
          },
        },
      },
      {
        name: 'trader_mostrar_indicador',
        description:
          'Muestra un indicador que estaba oculto, por su entity_id. Requiere TradingView Desktop.',
        parameters: {
          type: 'OBJECT',
          properties: {
            entityId: { type: 'STRING', description: 'entity_id del indicador a mostrar.' },
          },
          required: ['entityId'],
        },
      },
      {
        name: 'trader_ocultar_indicador',
        description:
          'Oculta un indicador del grafico sin eliminarlo, por su entity_id. Util para comparar con y sin el indicador. Requiere TradingView Desktop.',
        parameters: {
          type: 'OBJECT',
          properties: {
            entityId: { type: 'STRING', description: 'entity_id del indicador a ocultar.' },
          },
          required: ['entityId'],
        },
      },
      {
        name: 'trader_buscar_en_pantalla',
        description:
          'Lee la estructura accesible de TradingView Desktop y numera lo interactivo: diálogos abiertos, casilleros de estilo, botones sin API pública. Usar antes de trader_clickear_en_pantalla, y sólo cuando no exista una herramienta trader_* específica para la acción pedida. Requiere TradingView Desktop.',
        parameters: { type: 'OBJECT', properties: {} },
      },
      {
        name: 'trader_clickear_en_pantalla',
        description:
          'Hace clic en un control devuelto por trader_buscar_en_pantalla. SIEMPRE mandar tambien "texto" con la etiqueta exacta que devolvio trader_buscar_en_pantalla para ese control, como respaldo si el identificador cambio. Para una accion sensible (comprar, borrar, confirmar, etc.) primero hay que pedir confirmacion al usuario y luego enviar confirmado=true. Requiere TradingView Desktop.',
        parameters: {
          type: 'OBJECT',
          properties: {
            control: { type: 'STRING', description: 'Identificador exacto del control, por ejemplo qh-3.' },
            texto: { type: 'STRING', description: 'La etiqueta de ese control tal como aparecio en trader_buscar_en_pantalla.' },
            confirmado: { type: 'BOOLEAN', description: 'Verdadero solamente si el usuario confirmo expresamente la accion sensible.' },
          },
          required: ['control', 'texto'],
        },
      },
      {
        name: 'trader_dibujar_nivel',
        description:
          'Dibuja un nivel en el TradingView conectado localmente. No crea ninguna orden ni requiere una URL del usuario.',
        parameters: {
          type: 'OBJECT',
          properties: {
            precio: { type: 'NUMBER', description: 'Precio positivo del nivel.' },
            etiqueta: { type: 'STRING', description: 'Nombre visible del nivel.' },
            color: { type: 'STRING', description: 'Color solicitado; por defecto amarillo.' },
          },
          required: ['precio', 'etiqueta'],
        },
      },
      {
        name: 'trader_dibujar_linea_vertical',
        description:
          'Traza una línea vertical sobre el tiempo de una vela del gráfico (último máximo, último mínimo o precio actual de las últimas 30 velas). Útil para marcar un momento concreto del precio. Requiere TradingView Desktop; si el dibujo no llega a crearse devuelve success:false en vez de dar por hecho que quedó marcado.',
        parameters: {
          type: 'OBJECT',
          properties: {
            tiempo: { type: 'STRING', enum: ['ultimo_maximo', 'ultimo_minimo', 'precio_actual'], description: 'Sobre qué momento de las últimas 30 velas cae la línea.' },
            etiqueta: { type: 'STRING', description: 'Nombre visible de la línea.' },
            color: { type: 'STRING', description: 'Color solicitado; por defecto amarillo.' },
          },
          required: ['tiempo', 'etiqueta'],
        },
      },
      {
        name: 'trader_dibujar_tendencia',
        description:
          'Traza una linea de tendencia real (dos puntos, con pendiente) entre el ultimo maximo, el ultimo minimo o el precio actual de las ultimas 30 velas. Nunca inventa fechas: lee los puntos reales del grafico. Requiere TradingView Desktop.',
        parameters: {
          type: 'OBJECT',
          properties: {
            desde: { type: 'STRING', enum: ['ultimo_maximo', 'ultimo_minimo', 'precio_actual'], description: 'Punto de inicio de la linea.' },
            hasta: { type: 'STRING', enum: ['ultimo_maximo', 'ultimo_minimo', 'precio_actual'], description: 'Punto final de la linea.' },
            etiqueta: { type: 'STRING', description: 'Nombre visible de la linea.' },
            color: { type: 'STRING', description: 'Color solicitado; por defecto amarillo.' },
          },
          required: ['desde', 'hasta', 'etiqueta'],
        },
      },
      {
        name: 'trader_dibujar_fibonacci',
        description:
          'Traza un retroceso de Fibonacci real (dos puntos) entre el ultimo maximo, el ultimo minimo o el precio actual de las ultimas 30 velas. Nunca inventa fechas: lee los puntos reales del grafico. Requiere TradingView Desktop.',
        parameters: {
          type: 'OBJECT',
          properties: {
            desde: { type: 'STRING', enum: ['ultimo_maximo', 'ultimo_minimo', 'precio_actual'], description: 'Punto de inicio del retroceso.' },
            hasta: { type: 'STRING', enum: ['ultimo_maximo', 'ultimo_minimo', 'precio_actual'], description: 'Punto final del retroceso.' },
            etiqueta: { type: 'STRING', description: 'Nombre visible del retroceso.' },
            desde_precio: { type: 'NUMBER', description: 'Opcional: precio exacto del inicio del tramo (de trader_estructura_precio). Con los dos precios se ignoran desde y hasta.' },
            hasta_precio: { type: 'NUMBER', description: 'Opcional: precio exacto del final del tramo.' },
          },
          required: ['desde', 'hasta'],
        },
      },
      {
        name: 'trader_dibujar_rectangulo',
        description:
          'Dibuja un rectángulo real (dos puntos opuestos) entre el ultimo maximo, el ultimo minimo o el precio actual de las ultimas 30 velas. Para marcar una zona o rango de precios, no una linea. Nunca inventa fechas: lee los puntos reales del grafico. Requiere TradingView Desktop.',
        parameters: {
          type: 'OBJECT',
          properties: {
            desde: { type: 'STRING', enum: ['ultimo_maximo', 'ultimo_minimo', 'precio_actual'], description: 'Primera esquina del rectangulo.' },
            hasta: { type: 'STRING', enum: ['ultimo_maximo', 'ultimo_minimo', 'precio_actual'], description: 'Esquina opuesta del rectangulo.' },
            etiqueta: { type: 'STRING', description: 'Nombre visible del rectangulo.' },
          },
          required: ['desde', 'hasta'],
        },
      },
      {
        name: 'trader_listar_pestanas',
        description: 'Lista las pestañas abiertas en TradingView Desktop: id real, título visible y cuál está activa. Requiere TradingView Desktop.',
        parameters: { type: 'OBJECT', properties: {} },
      },
      {
        name: 'trader_cambiar_pestana',
        description: 'Activa una pestaña ya abierta en TradingView Desktop, por el id que devolvió trader_listar_pestanas. Requiere TradingView Desktop.',
        parameters: {
          type: 'OBJECT',
          properties: { id: { type: 'STRING', description: 'Id de la pestaña, tal como aparece en trader_listar_pestanas.' } },
          required: ['id'],
        },
      },
      {
        name: 'trader_nueva_pestana',
        description: 'Abre una pestaña nueva en TradingView Desktop (queda vacía, sin símbolo cargado). Requiere TradingView Desktop.',
        parameters: { type: 'OBJECT', properties: {} },
      },
      {
        name: 'trader_cerrar_pestana',
        description: 'Cierra una pestaña de TradingView Desktop por el id que devolvió trader_listar_pestanas. Requiere TradingView Desktop.',
        parameters: {
          type: 'OBJECT',
          properties: { id: { type: 'STRING', description: 'Id de la pestaña a cerrar.' } },
          required: ['id'],
        },
      },
      {
        name: 'trader_cambiar_layout',
        description:
          'Cambia el layout de paneles del workspace de TradingView Desktop. Valores: 1 (un gráfico), 2 (dos paneles), 3 (tres paneles), 4 (cuadrícula 2×2). Opcionalmente agregar sufijo h (horizontal) o v (vertical), ej. 2v = dos paneles verticales. Útil para preparar un workspace de análisis multi-panel.',
        parameters: {
          type: 'OBJECT',
          properties: {
            layout: {
              type: 'STRING',
              description: 'Layout deseado: 1, 2, 3, 4 (opcionalmente con h/v, ej. 2v, 3h).',
            },
          },
          required: ['layout'],
        },
      },
      {
        name: 'trader_leer_watchlist',
        description:
          'Lee los símbolos visibles en el panel de Watchlist de TradingView Desktop. El panel debe estar abierto. Devuelve la lista de símbolos detectados. Útil para escanear activos o verificar qué hay en la watchlist actual.',
        parameters: { type: 'OBJECT', properties: {} },
      },
      {
        name: 'trader_obtener_ohlcv',
        description: 'Lee hasta 500 velas OHLCV reales del gráfico actual. Usar como fuente para análisis técnico; nunca inventar precios.',
        parameters: { type: 'OBJECT', properties: { limite: { type: 'NUMBER', description: 'Cantidad de velas, entre 1 y 500.' } } },
      },
      {
        name: 'trader_obtener_quote',
        description: 'Lee una cotización real desde TradingView. Si se indica otro símbolo, restaura el gráfico original al terminar.',
        parameters: { type: 'OBJECT', properties: { simbolo: { type: 'STRING', description: 'Símbolo opcional; vacío usa el gráfico actual.' } } },
      },
      {
        name: 'trader_valores_indicadores',
        description: 'Lee los valores numéricos reales de los indicadores visibles en el gráfico actual.',
        parameters: { type: 'OBJECT', properties: {} },
      },
      {
        name: 'trader_listar_alertas',
        description: 'Lista las alertas reales de la cuenta conectada a TradingView, con id, símbolo, condición y estado.',
        parameters: { type: 'OBJECT', properties: {} },
      },
      {
        name: 'trader_eliminar_alertas',
        description: 'Borra alertas y comprueba que desaparecieron. Requiere confirmación expresa del usuario.',
        parameters: {
          type: 'OBJECT',
          properties: {
            alert_ids: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Ids devueltos por trader_listar_alertas.' },
            delete_all: { type: 'BOOLEAN', description: 'Verdadero para borrar todas las alertas.' },
            confirmado: { type: 'BOOLEAN', description: 'Verdadero sólo tras confirmación expresa.' },
          },
          required: ['confirmado'],
        },
      },
      {
        name: 'trader_pine_leer',
        description: 'Abre el Editor Pine y lee el código fuente real actualmente visible.',
        parameters: { type: 'OBJECT', properties: {} },
      },
      {
        name: 'trader_pine_establecer',
        description: 'Reemplaza el código del Editor Pine y lo relee para verificarlo. Requiere confirmación expresa porque sobrescribe el editor.',
        parameters: {
          type: 'OBJECT',
          properties: { source: { type: 'STRING', description: 'Código Pine completo.' }, confirmado: { type: 'BOOLEAN', description: 'Confirmación expresa.' } },
          required: ['source', 'confirmado'],
        },
      },
      {
        name: 'trader_pine_errores',
        description: 'Lee los marcadores reales de error del modelo Monaco del Editor Pine.',
        parameters: { type: 'OBJECT', properties: {} },
      },
      {
        name: 'trader_pine_compilar',
        description: 'Compila o agrega el Pine al gráfico y relee los errores; no afirmar éxito si compiled=false.',
        parameters: { type: 'OBJECT', properties: {} },
      },
      {
        name: 'trader_listar_paneles',
        description: 'Lista los paneles del layout actual, su símbolo, temporalidad y panel activo.',
        parameters: { type: 'OBJECT', properties: {} },
      },
      {
        name: 'trader_enfocar_panel',
        description: 'Enfoca un panel por índice y relee el panel activo para verificarlo.',
        parameters: { type: 'OBJECT', properties: { index: { type: 'NUMBER', description: 'Índice desde 0.' } }, required: ['index'] },
      },
      {
        name: 'trader_simbolo_panel',
        description: 'Cambia el símbolo de un panel específico y relee el símbolo real para verificarlo.',
        parameters: { type: 'OBJECT', properties: { index: { type: 'NUMBER' }, simbolo: { type: 'STRING' } }, required: ['index', 'simbolo'] },
      },
      {
        name: 'trader_watchlist_agregar',
        description: 'Agrega hasta 30 símbolos al Watchlist y comprueba cuáles aparecieron. Requiere confirmación expresa.',
        parameters: { type: 'OBJECT', properties: { simbolos: { type: 'ARRAY', items: { type: 'STRING' } }, confirmado: { type: 'BOOLEAN' } }, required: ['simbolos', 'confirmado'] },
      },
      {
        name: 'trader_watchlist_quitar',
        description: 'Quita símbolos del Watchlist y comprueba cuáles desaparecieron. Requiere confirmación expresa.',
        parameters: { type: 'OBJECT', properties: { simbolos: { type: 'ARRAY', items: { type: 'STRING' } }, confirmado: { type: 'BOOLEAN' } }, required: ['simbolos', 'confirmado'] },
      },
      {
        name: 'trader_replay_estado',
        description: 'Lee el estado real de Bar Replay sin ejecutar operaciones.',
        parameters: { type: 'OBJECT', properties: {} },
      },
      {
        name: 'trader_replay_iniciar',
        description: 'Inicia Bar Replay visual y espera que TradingView confirme una fecha activa. No compra ni vende.',
        parameters: { type: 'OBJECT', properties: { fecha: { type: 'STRING', description: 'Fecha opcional YYYY-MM-DD.' } } },
      },
      {
        name: 'trader_replay_avanzar',
        description: 'Avanza una vela de Bar Replay y comprueba que cambió la fecha.',
        parameters: { type: 'OBJECT', properties: {} },
      },
      {
        name: 'trader_replay_autoplay',
        description: 'Activa o pausa autoplay visual con una demora segura admitida por TradingView.',
        parameters: { type: 'OBJECT', properties: { demora_ms: { type: 'NUMBER', description: 'Opcional: 100, 143, 200, 300, 1000, 2000, 3000, 5000 o 10000.' } } },
      },
      {
        name: 'trader_replay_detener',
        description: 'Detiene Bar Replay y relee el estado para verificarlo.',
        parameters: { type: 'OBJECT', properties: {} },
      },
      {
        name: 'trader_strategy_resultados',
        description: 'Abre Strategy Tester y lee métricas reales del reporte calculado. Es sólo lectura.',
        parameters: { type: 'OBJECT', properties: {} },
      },
      {
        name: 'trader_strategy_operaciones',
        description: 'Lee las operaciones recientes calculadas por la estrategia del gráfico. No ejecuta ninguna orden.',
        parameters: { type: 'OBJECT', properties: { max_trades: { type: 'NUMBER', description: 'Entre 1 y 100.' } } },
      },
      {
        name: 'trader_eliminar_dibujo',
        description:
          'Elimina un dibujo (línea, nivel, tendencia) del gráfico por su entity_id (el que devolvieron trader_dibujar_nivel o trader_dibujar_tendencia). Requiere TradingView Desktop.',
        parameters: {
          type: 'OBJECT',
          properties: {
            entityId: { type: 'STRING', description: 'entity_id del dibujo a eliminar.' },
          },
          required: ['entityId'],
        },
      },
      {
        name: 'trader_eliminar_todos_dibujos',
        description:
          'Elimina TODOS los dibujos del gráfico de una vez (líneas, niveles, tendencias). Acción irreversible. Requiere TradingView Desktop.',
        parameters: { type: 'OBJECT', properties: {} },
      },
      {
        name: 'trader_dibujar_long_position',
        description:
          'Dibuja una posición Long en el gráfico con Entry, Stop Loss y Take Profit usando la herramienta nativa de TradingView. CANDADO: sólo funciona si en esta sesión ya analiste el símbolo del gráfico con trader_multi_temporalidad Y con trader_obtener_ohlcv o trader_valores_indicadores; si no, devuelve el error con las llamadas que faltan y no dibuja nada — primero mostrale al usuario los números y recién después marcales la entrada. Mandá "tp" si el usuario dio un precio de take profit explícito, o "ratio" (ej. 2 para una relación riesgo/beneficio de 1:2) si dio una relación en vez de un precio -- el take profit se calcula solo, nunca lo calcules vos mentalmente. Devuelve el entity_id para eliminar después.',
        parameters: {
          type: 'OBJECT',
          properties: {
            entrada: { type: 'NUMBER', description: 'Precio de entrada.' },
            sl: { type: 'NUMBER', description: 'Precio de Stop Loss.' },
            tp: { type: 'NUMBER', description: 'Precio de Take Profit. Opcional si se manda "ratio".' },
            ratio: { type: 'NUMBER', description: 'Relación riesgo/beneficio (ej. 2 para 1:2, 3 para 1:3). Se usa solo si no se manda "tp".' },
            etiqueta: { type: 'STRING', description: 'Etiqueta opcional (max 60 chars).' },
          },
          required: ['entrada', 'sl'],
        },
      },
      {
        name: 'trader_dibujar_short_position',
        description:
          'Dibuja una posición Short en el gráfico con Entry, Stop Loss y Take Profit usando la herramienta nativa de TradingView. CANDADO: sólo funciona si en esta sesión ya analiste el símbolo del gráfico con trader_multi_temporalidad Y con trader_obtener_ohlcv o trader_valores_indicadores; si no, devuelve el error con las llamadas que faltan y no dibuja nada — primero mostrale al usuario los números y recién después marcales la entrada. Mandá "tp" si el usuario dio un precio de take profit explícito, o "ratio" (ej. 2 para una relación riesgo/beneficio de 1:2) si dio una relación en vez de un precio -- el take profit se calcula solo, nunca lo calcules vos mentalmente. Devuelve el entity_id para eliminar después.',
        parameters: {
          type: 'OBJECT',
          properties: {
            entrada: { type: 'NUMBER', description: 'Precio de entrada.' },
            sl: { type: 'NUMBER', description: 'Precio de Stop Loss.' },
            tp: { type: 'NUMBER', description: 'Precio de Take Profit. Opcional si se manda "ratio".' },
            ratio: { type: 'NUMBER', description: 'Relación riesgo/beneficio (ej. 2 para 1:2, 3 para 1:3). Se usa solo si no se manda "tp".' },
            etiqueta: { type: 'STRING', description: 'Etiqueta opcional (max 60 chars).' },
          },
          required: ['entrada', 'sl'],
        },
      },
      {
        name: 'trader_crear_alerta',
        description:
          'Configura una alerta en el TradingView conectado localmente. Antes debe repetir simbolo y condicion y obtener confirmacion explicita del usuario.',
        parameters: {
          type: 'OBJECT',
          properties: {
            simbolo: { type: 'STRING' },
            condicion: { type: 'STRING' },
            mensaje: { type: 'STRING' },
            confirmado: {
              type: 'BOOLEAN',
              description: 'True solo si el usuario confirmo expresamente simbolo y condicion.',
            },
          },
          required: ['simbolo', 'condicion', 'confirmado'],
        },
      },
      {
        name: 'trader_preparar_orden',
        description:
          'Prepara y valida una orden pero NO la envia: devuelve un id y una vista previa que deben mostrarse al usuario. Con MT5 conectado la validacion la hace el propio broker contra la cuenta de MT5; sin MT5 se previsualiza contra TradingView. Nunca afirmes que quedo enviada o ejecutada: eso solo puede decirlo trader_confirmar_orden cuando vuelva con el resultado. Si el usuario dio una relación riesgo/beneficio (ej. "1 a 2") en vez de un take profit explícito, mandá "ratioRiesgoBeneficio" junto con "precio" y "stopLoss" -- el take profit se calcula solo. Ninguna orden sale sin stopLoss y take profit (o ratio), ni sin una estrategia activa: si faltan, pedíselos a la persona, no los inventes.',
        parameters: {
          type: 'OBJECT',
          properties: {
            simbolo: { type: 'STRING' },
            lado: { type: 'STRING', enum: ['compra', 'venta'] },
            tipo: { type: 'STRING', enum: ['mercado', 'limite', 'stop'] },
            cantidad: { type: 'NUMBER' },
            precio: { type: 'NUMBER' },
            stopLoss: { type: 'NUMBER', description: 'Obligatorio: queda puesto en el bróker desde el envío.' },
            takeProfit: { type: 'NUMBER', description: 'Obligatorio, salvo que se mande "ratioRiesgoBeneficio" junto con precio y stopLoss.' },
            ratioRiesgoBeneficio: { type: 'NUMBER', description: 'Relación riesgo/beneficio (ej. 2 para 1:2). Se usa solo si no se manda "takeProfit".' },
          },
          required: ['simbolo', 'lado', 'tipo', 'cantidad', 'stopLoss'],
        },
      },
      {
        name: 'trader_confirmar_orden',
        description:
          'Envia la orden que preparo trader_preparar_orden, sin cartel de confirmacion, a la cuenta abierta en MetaTrader (demo o real; el campo cuenta dice cual). Antes la mide contra los limites de la estrategia activa y el guardian de la cuenta: si vuelve estado bloqueada_por_estrategia NO salio, y hay que decir cada motivo. Solo salio si vuelve ejecutada=true. Sin MT5 se envia por TradingView.',
        parameters: {
          type: 'OBJECT',
          properties: { id: { type: 'STRING', description: 'Id devuelto por trader_preparar_orden.' } },
          required: ['id'],
        },
      },
      {
        name: 'trader_perfil',
        description:
          'Dice el perfil del trader de esta instalacion (con su nombre se guardan su memoria, sus estrategias, su estrategia activa y su bitacora), la estrategia activa y las estrategias guardadas. Solo lectura: el perfil se cambia desde el Centro de control y se aplica al reiniciar la app.',
        parameters: { type: 'OBJECT', properties: {} },
      },
      {
        name: 'trader_activar_estrategia',
        description:
          'Elige la estrategia guardada cuyos limites de riesgo el codigo hace cumplir antes de cada orden: activos, horario, lote maximo, riesgo por operacion, perdida diaria, drawdown, stop obligatorio y beneficio/riesgo minimo. Solo se activa si tiene riesgo por operacion (o lote maximo) y perdida diaria maxima, definidos por la persona. Nunca ofrezcas ni armes una estrategia, regla o ajuste para saltear un limite o un bloqueo. Devuelve la estrategia activa y sus limites.',
        parameters: {
          type: 'OBJECT',
          properties: { nombre: { type: 'STRING', description: 'Nombre exacto de la estrategia guardada. Vacio la desactiva.' } },
          required: ['nombre'],
        },
      },
      {
        name: 'trader_cerrar_posicion',
        description:
          'Cierra una posicion abierta en MetaTrader 5, entera o una parte, en la cuenta abierta (demo o real), sin cartel de confirmacion. positionId es el ticket que da get_trading_open_positions o trader_estado_mt5; cantidad (lotes) es opcional y sin ella cierra todo. Solo esta cerrada si vuelve ejecutada=true; si no, deci el retcode y que no se cerro.',
        parameters: {
          type: 'OBJECT',
          properties: {
            positionId: { type: 'STRING', description: 'Ticket de la posicion abierta.' },
            cantidad: { type: 'NUMBER', description: 'Lotes a cerrar. Sin esto cierra la posicion entera.' },
          },
          required: ['positionId'],
        },
      },
      {
        name: 'trader_modificar_posicion',
        description:
          'Mueve el stop loss y/o el take profit de una posicion abierta en MetaTrader 5 (demo o real), sin cartel de confirmacion. Pedi positionId y simbolo tal como figuran en get_trading_open_positions, y el precio nuevo de stopLoss, takeProfit o ambos. El que no mandes queda como esta. Solo se movio si vuelve ejecutada=true; si no, deci el retcode.',
        parameters: {
          type: 'OBJECT',
          properties: {
            positionId: { type: 'STRING', description: 'Ticket de la posicion abierta.' },
            simbolo: { type: 'STRING', description: 'Simbolo de la posicion, tal como figura en MT5.' },
            stopLoss: { type: 'NUMBER', description: 'Precio nuevo del stop loss.' },
            takeProfit: { type: 'NUMBER', description: 'Precio nuevo del take profit.' },
          },
          required: ['positionId', 'simbolo'],
        },
      },
      {
        name: 'trader_consultar_memoria',
        description:
          'Busca reglas de estrategia, preferencias, lecciones y notas del diario del usuario actual.',
        parameters: {
          type: 'OBJECT',
          properties: {
            consulta: { type: 'STRING' },
            limite: { type: 'NUMBER' },
          },
        },
      },
      {
        name: 'trader_recordar',
        description:
          'Guarda memoria local del usuario. Solo usar cuando la persona pide recordar algo o confirma expresamente la regla o leccion propuesta. Nunca guardar secretos.',
        parameters: {
          type: 'OBJECT',
          properties: {
            categoria: { type: 'STRING', enum: ['estrategia', 'preferencia', 'leccion', 'diario', 'perfil', 'regla'] },
            contenido: { type: 'STRING' },
            etiquetas: { type: 'ARRAY', items: { type: 'STRING' } },
          },
          required: ['categoria', 'contenido'],
        },
      },
      {
        name: 'trader_guardar_estrategia',
        description:
          'Guarda una estrategia estructurada solo después de que la persona confirma expresamente el nombre y el guardado. Los campos que la persona no dijo deben quedar vacíos o null; nunca inventarlos.',
        parameters: {
          type: 'OBJECT',
          properties: {
            nombre: { type: 'STRING', description: 'Nombre obligatorio elegido por la persona.' },
            activos: { type: 'ARRAY', items: { type: 'STRING' } },
            temporalidad: { type: 'STRING' },
            indicadores: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  nombre: { type: 'STRING' },
                  parametros: { type: 'OBJECT', properties: {} },
                },
                required: ['nombre', 'parametros'],
              },
            },
            entrada: {
              type: 'OBJECT',
              properties: {
                descripcion: { type: 'STRING' },
                condiciones: { type: 'ARRAY', items: { type: 'STRING' } },
              },
            },
            filtros: { type: 'ARRAY', items: { type: 'STRING' } },
            salida: {
              type: 'OBJECT',
              properties: {
                stop: { type: 'STRING', description: 'Vacío si la persona no lo indicó.' },
                objetivo: { type: 'STRING', description: 'Vacío si la persona no lo indicó.' },
              },
            },
            limites: LIMITES_ESTRATEGIA,
            limitesPorActivo: {
              type: 'ARRAY',
              description: 'Lo que cambia en un activo: activo y los mismos campos de limites.',
              items: { ...LIMITES_ESTRATEGIA, properties: { activo: { type: 'STRING' }, ...LIMITES_ESTRATEGIA.properties }, required: ['activo'] },
            },
            ejemplos: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  cuando: { type: 'STRING' },
                  que_paso: { type: 'STRING' },
                  valida: { type: 'BOOLEAN' },
                },
              },
            },
            notas: { type: 'STRING' },
          },
          required: ['nombre', 'indicadores'],
        },
      },
      {
        name: 'trader_consultar_conocimiento',
        description:
          'Carga conocimiento de trading bajo demanda. Temas: psicologia, disciplina, gestion_riesgo, estructura_mercado, accion_precio, indicadores, sesiones, errores_comunes, multi_temporalidad, volumen, glosario.',
        parameters: {
          type: 'OBJECT',
          properties: {
            tema: { type: 'STRING', description: 'Tema de conocimiento a cargar.' },
          },
          required: ['tema'],
        },
      },
      {
        name: 'trader_consultar_habilidad',
        description:
          'Carga una habilidad (procedimiento paso a paso). Habilidades: analizar_grafico, preparar_operacion, supervisar_disciplina.',
        parameters: {
          type: 'OBJECT',
          properties: {
            nombre: { type: 'STRING', description: 'Nombre de la habilidad a cargar.' },
          },
          required: ['nombre'],
        },
      },
      {
        name: 'trader_cargar_estrategia',
        description:
          'Carga la estrategia activa del usuario. Devuelve mercados, temporalidades, setups, reglas de entrada/salida, gestión de riesgo.',
        parameters: {
          type: 'OBJECT',
          properties: {
            nombre: { type: 'STRING', description: 'Nombre de la estrategia (default: ejemplo).' },
          },
        },
      },
    ],
  },
] as const;

export function textoRequerido(valor: unknown, nombre: string, maximo = 500): string {
  if (typeof valor !== 'string' || !valor.trim()) throw new Error(`falta ${nombre}`);
  const texto = valor.trim();
  if (texto.length > maximo) throw new Error(`${nombre} es demasiado largo`);
  return texto;
}

export function normalizarUrl(valor: unknown): string {
  const texto = textoRequerido(valor, 'url', 2048);
  const conEsquema = /^[a-z][a-z0-9+.-]*:\/\//i.test(texto) ? texto : `https://${texto}`;
  const url = new URL(conEsquema);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('sólo se permiten direcciones http o https');
  }
  if (!url.hostname) throw new Error('la dirección no tiene un dominio');
  if (url.username || url.password) throw new Error('la dirección no puede incluir credenciales');
  return url.toString();
}

export function urlDeBusqueda(valor: unknown): string {
  const consulta = textoRequerido(valor, 'consulta');
  return `https://www.google.com/search?q=${encodeURIComponent(consulta)}`;
}

export function esAplicacionPermitida(valor: unknown): valor is AplicacionPermitida {
  return typeof valor === 'string' && APLICACIONES_PERMITIDAS.includes(valor as AplicacionPermitida);
}

export function esCarpetaPermitida(valor: unknown): valor is CarpetaPermitida {
  return typeof valor === 'string' && CARPETAS_PERMITIDAS.includes(valor as CarpetaPermitida);
}

export function esDireccionDesplazamiento(valor: unknown): valor is DireccionDesplazamiento {
  return (
    typeof valor === 'string' &&
    DIRECCIONES_DESPLAZAMIENTO.includes(valor as DireccionDesplazamiento)
  );
}

export function esAccionNavegacion(valor: unknown): valor is AccionNavegacion {
  return typeof valor === 'string' && ACCIONES_NAVEGACION.includes(valor as AccionNavegacion);
}

export function indiceDeControl(valor: unknown): number {
  const control = textoRequerido(valor, 'control', 20);
  const coincidencia = /^qh-([1-9]\d{0,2})$/.exec(control);
  if (!coincidencia) throw new Error('el identificador de control no es valido');
  return Number(coincidencia[1]) - 1;
}

export function esEtiquetaSensible(valor: unknown): boolean {
  if (typeof valor !== 'string') return false;
  return /\b(comprar|pagar|purchase|buy|checkout|place order|borrar|eliminar|delete|remove|publicar|publish|enviar|send|submit|confirmar|confirm|autorizar|authorize)\b/i.test(
    valor,
  );
}
