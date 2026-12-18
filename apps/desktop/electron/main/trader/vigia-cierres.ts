import type { CierreAviso } from '../../canales.js';
import type { OperacionBitacora } from './bitacora.js';

export type { CierreAviso };

/**
 * Mira cada tanto si se cerró una operación en MT5 y avisa una sola vez.
 *
 * La bitácora ya copia de MT5 cada operación cerrada con sus números; lo que
 * faltaba era la otra mitad del diseño, "cuando falta contexto humano, pregunta
 * lo mínimo necesario": nadie le avisaba al agente que se había cerrado una, y
 * las operaciones quedaban sin setup ni emoción.
 *
 * La primera lectura que funciona sólo aprende qué había: las operaciones
 * cerradas antes de abrir la app no se anuncian, si no la primera sesión del
 * día arrancaría con un interrogatorio.
 *
 * `leer` devuelve null cuando MT5 no está disponible: así no se consulta (ni
 * se lanza) un terminal que el usuario no abrió.
 */
export class VigiaCierres {
  private conocidas: Set<string> | null = null;
  private reloj: ReturnType<typeof setInterval> | null = null;
  private revisando = false;
  /** El motivo de la última lectura fallida, para el diagnóstico. */
  ultimoFallo: string | null = null;

  constructor(
    private readonly leer: () => Promise<OperacionBitacora[] | null>,
    private readonly avisar: (cierres: CierreAviso[]) => void,
    private readonly intervaloMs = 60_000,
  ) {}

  iniciar(): void {
    if (this.reloj) return;
    this.reloj = setInterval(() => void this.revisar(), this.intervaloMs);
    void this.revisar();
  }

  detener(): void {
    if (this.reloj) clearInterval(this.reloj);
    this.reloj = null;
  }

  async revisar(): Promise<CierreAviso[]> {
    if (this.revisando) return [];
    this.revisando = true;
    try {
      let operaciones: OperacionBitacora[] | null;
      try {
        operaciones = await this.leer();
      } catch (error) {
        this.ultimoFallo = error instanceof Error ? error.message : String(error);
        return [];
      }
      if (!operaciones) return [];
      this.ultimoFallo = null;

      if (this.conocidas === null) {
        this.conocidas = new Set(operaciones.map((op) => op.positionId));
        return [];
      }
      const nuevas = operaciones.filter((op) => !this.conocidas!.has(op.positionId));
      for (const op of nuevas) this.conocidas.add(op.positionId);

      const cierres = nuevas
        .filter((op) => !op.anotacion)
        .sort((a, b) => a.cerradaEn.localeCompare(b.cerradaEn))
        .map(
          (op): CierreAviso => ({
            positionId: op.positionId,
            simbolo: op.simbolo,
            lado: op.lado,
            volumen: op.volumen,
            profit: op.profit,
            ...(op.motivoCierre ? { motivoCierre: op.motivoCierre } : {}),
            cerradaEn: op.cerradaEn,
          }),
        );
      if (cierres.length > 0) this.avisar(cierres);
      return cierres;
    } finally {
      this.revisando = false;
    }
  }
}
