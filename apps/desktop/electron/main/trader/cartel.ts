/**
 * Que el cartel de confirmación se vea enseguida.
 *
 * Prueba en la PC (20/12/2026): una segunda prueba del probador "tardó 5
 * minutos" porque el cartel quedó detrás de MetaTrader esperando el clic.
 * Aceptado, cerrar MT5 tardó 4,3 s y la prueba 15,9 s. La confirmación se
 * queda (protege la cuenta); lo que cambia es que no se pueda perder de vista:
 *
 * - el cartel sale atado a una ventana de la app, traída al frente y puesta
 *   encima de todo mientras espera, y la ventana titila en la barra de tareas;
 * - un aviso de Windows dice que hay un cartel esperando.
 *
 * Al terminar, la ventana vuelve a como estaba.
 */

export interface VentanaCartel {
  isDestroyed(): boolean;
  isVisible(): boolean;
  isMinimized(): boolean;
  isAlwaysOnTop(): boolean;
  restore(): void;
  show(): void;
  focus(): void;
  moveTop(): void;
  flashFrame(titilar: boolean): void;
  setAlwaysOnTop(encima: boolean, nivel?: 'screen-saver' | 'normal'): void;
}

export interface PedidoCartel {
  titulo: string;
  mensaje: string;
  detalle: string;
  aceptar: string;
  advertencia?: boolean;
}

export interface OpcionesCuadro {
  type: 'warning' | 'info';
  title: string;
  message: string;
  detail: string;
  buttons: string[];
  defaultId: number;
  cancelId: number;
  noLink: boolean;
}

export interface DependenciasCartel {
  /** dialog.showMessageBox, con o sin ventana madre. */
  mostrar: (padre: VentanaCartel | null, opciones: OpcionesCuadro) => Promise<{ response: number }>;
  /** Las ventanas de la app, en orden de preferencia. */
  ventanas: () => Array<VentanaCartel | null | undefined>;
  /** Aviso de Windows (Notification). Opcional: si falla, el cartel sale igual. */
  avisar?: (titulo: string, cuerpo: string) => void;
}

function elegirVentana(ventanas: Array<VentanaCartel | null | undefined>): VentanaCartel | null {
  const vivas = ventanas.filter((v): v is VentanaCartel => !!v && !v.isDestroyed());
  return vivas.find((v) => v.isVisible()) ?? vivas[0] ?? null;
}

export async function confirmarVisible(deps: DependenciasCartel, pedido: PedidoCartel): Promise<boolean> {
  const ventana = elegirVentana(deps.ventanas());
  const estabaEncima = ventana ? ventana.isAlwaysOnTop() : false;
  if (ventana) {
    try {
      if (ventana.isMinimized()) ventana.restore();
      ventana.show();
      ventana.setAlwaysOnTop(true, 'screen-saver');
      ventana.moveTop();
      ventana.focus();
      ventana.flashFrame(true);
    } catch {
      // Una ventana que no se deja traer al frente no impide el cartel.
    }
  }
  try {
    deps.avisar?.(pedido.titulo, `Hay un cartel esperando tu respuesta: ${pedido.mensaje}`);
  } catch {
    // El aviso es una ayuda; sin él el cartel sale igual.
  }
  try {
    const { response } = await deps.mostrar(ventana, {
      type: pedido.advertencia ? 'warning' : 'info',
      title: pedido.titulo,
      message: pedido.mensaje,
      detail: pedido.detalle,
      buttons: ['Cancelar', pedido.aceptar],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    return response === 1;
  } finally {
    if (ventana && !ventana.isDestroyed()) {
      try {
        ventana.flashFrame(false);
        if (!estabaEncima) ventana.setAlwaysOnTop(false);
      } catch {
        // nada que deshacer
      }
    }
  }
}
