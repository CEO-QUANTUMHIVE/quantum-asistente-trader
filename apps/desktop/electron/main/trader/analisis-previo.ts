/**
 * Candado de análisis previo para marcar entradas.
 *
 * ## Por qué existe
 *
 * El asistente marcó una entrada de scalping (entrada + stop + objetivo) en el
 * Dow con el gráfico en tendencia bajista y sin haber leído una sola vela de
 * la temporalidad de entrada. Cuando le preguntaron en qué se basó, contestó
 * "en nada sólido". Eso no es un problema de disciplina del modelo: el manual
 * de herramientas decía, textual, que "dibujar o eliminar un nivel/tendencia/
 * posición" entra en la lista de cosas que hay que hacer sin preguntar, y no
 * existía regla alguna que pidiera análisis antes de marcar.
 *
 * Una instrucción no puede frenar nada. Este módulo sí: mientras no haya un
 * análisis registrado para el símbolo del gráfico, `dibujarLongPosition` y
 * `dibujarShortPosition` se niegan y devuelven, en el mismo error, qué llamada
 * falta. La ventana no es un castigo: es que un análisis de hace dos horas de
 * otra sesión no sirve para el precio de ahora.
 *
 * ## Qué cuenta como análisis
 *
 * Dos cosas, las dos sobre datos reales del gráfico:
 *
 * - **contexto**: `trader_multi_temporalidad` — qué hace el precio en cada
 *   temporalidad, que es exactamente lo que no miró (marcó un long habiendo
 *   visto bajista en 30 minutos).
 * - **técnico**: `trader_obtener_ohlcv` o `trader_valores_indicadores` —
 *   velas e indicadores de la temporalidad de entrada, de donde salen los
 *   niveles, el ATR del stop y las señales de rechazo.
 *
 * `trader_estado_grafico` a propósito no cuenta: devuelve símbolo, temporalidad
 * y último precio. Mirar el precio no es analizarlo.
 */

/** Cuánto dura un análisis antes de tener que hacerlo de nuevo. */
export const VENTANA_ANALISIS_MS = 10 * 60_000;

/** Lee el contexto multi-temporalidad. */
export const HERRAMIENTAS_CONTEXTO = ['trader_multi_temporalidad'] as const;

/** Lee la estructura y los indicadores de la temporalidad de entrada. */
export const HERRAMIENTAS_TECNICO = ['trader_obtener_ohlcv', 'trader_valores_indicadores'] as const;

export type MotivoBloqueo = 'ok' | 'sin-analisis' | 'vencido' | 'incompleto';

export interface VeredictoAnalisis {
  motivo: MotivoBloqueo;
  /** Categorías que faltan, en humano, para pegarlas en el error. */
  faltan: string[];
  /** Minutos desde el último análisis registrado, si lo hay. */
  minutosDesde: number | null;
}

const CATEGORIAS = [
  { clave: 'contexto', etiqueta: 'contexto multi-temporalidad (trader_multi_temporalidad)', herramientas: HERRAMIENTAS_CONTEXTO as readonly string[] },
  { clave: 'tecnico', etiqueta: 'análisis técnico de la temporalidad de entrada (trader_obtener_ohlcv o trader_valores_indicadores)', herramientas: HERRAMIENTAS_TECNICO as readonly string[] },
];

function claveDe(simbolo: string): string {
  return simbolo.trim().toUpperCase();
}

/**
 * Recuerda qué se analizó y para qué símbolo.
 *
 * Va por símbolo a propósito: analizar EURUSD no habilita a marcar una
 * entrada en US30, que era justamente el salto que se mandó.
 */
export class RegistroAnalisis {
  private readonly registros = new Map<string, { cuando: number; herramientas: Set<string> }>();

  constructor(
    private readonly ventanaMs: number = VENTANA_ANALISIS_MS,
    private readonly ahora: () => number = () => Date.now(),
  ) {}

  /** Anota que una herramienta de análisis corrió sobre un símbolo. */
  registrar(herramienta: string, simbolo: string | null): void {
    const limpio = claveDe(simbolo ?? '');
    const momento = this.ahora();

    // Tira lo que quedó viejo de más: nadie analiza hace seis horas y sigue
    // esperando que eso sirva, y el mapa no tiene que crecer sin límite.
    for (const [clave, registro] of this.registros) {
      if (momento - registro.cuando > Math.max(this.ventanaMs * 6, 60 * 60_000)) {
        this.registros.delete(clave);
      }
    }

    const previo = this.registros.get(limpio);
    const herramientas = previo ? previo.herramientas : new Set<string>();
    herramientas.add(herramienta);
    this.registros.set(limpio, { cuando: momento, herramientas });
  }

  /** Dice si se puede marcar una entrada en ese símbolo y, si no, qué falta. */
  veredicto(simbolo: string): VeredictoAnalisis {
    const registro = this.registros.get(claveDe(simbolo));
    const sinAnalizar = registro === undefined;
    const minutosDesde = registro
      ? Math.max(0, Math.round((this.ahora() - registro.cuando) / 60_000))
      : null;
    const vencido = registro !== undefined && this.ahora() - registro.cuando > this.ventanaMs;

    if (sinAnalizar || vencido) {
      return {
        motivo: sinAnalizar ? 'sin-analisis' : 'vencido',
        faltan: CATEGORIAS.map((c) => c.etiqueta),
        minutosDesde,
      };
    }

    const faltan = CATEGORIAS.filter(
      (c) => !c.herramientas.some((h) => registro.herramientas.has(h)),
    ).map((c) => c.etiqueta);

    return {
      motivo: faltan.length === 0 ? 'ok' : 'incompleto',
      faltan,
      minutosDesde,
    };
  }
}

/**
 * El error que ve el modelo cuando se le niega una entrada.
 *
 * No alcanza con decir "no": tiene que decir qué llamada falta y en qué orden,
 * si no el modelo va a probar otra cosa hasta que se cansa y vuelve a inventar.
 */
export function mensajeDeBloqueo(simbolo: string, veredicto: VeredictoAnalisis): string {
  const cabezal =
    veredicto.motivo === 'sin-analisis'
      ? `No marco ninguna entrada en ${sym(simbolo)} porque todavía no analicé ese símbolo en esta sesión.`
      : veredicto.motivo === 'vencido'
        ? `El análisis de ${sym(simbolo)} quedó viejo (hace ${veredicto.minutosDesde} min; la ventana es de ${Math.round(VENTANA_ANALISIS_MS / 60_000)}).`
        : `Para marcar la entrada en ${sym(simbolo)} me falta el análisis de ${veredicto.faltan.join(' y ')}.`;

  return (
    `${cabezal} ` +
    'Hacé, en este orden: (1) trader_multi_temporalidad con la temporalidad de entrada y las mayores, ' +
    'para ver la tendencia de cada una; (2) trader_obtener_ohlcv o trader_valores_indicadores en la temporalidad de entrada, ' +
    'para los niveles, el ATR y las señales de rechazo. ' +
    'Mostrale al usuario los números que salieron de ahí —nivel, tendencia de contexto, por qué la entrada va a favor— y recién entonces volvé a marcar. ' +
    'Sin eso, decile que no hay setup: una entrada marcada al voleo es el peor error que puede cometer este asistente.'
  );
}

function sym(simbolo: string): string {
  const limpio = simbolo.trim();
  return limpio || 'este símbolo';
}
