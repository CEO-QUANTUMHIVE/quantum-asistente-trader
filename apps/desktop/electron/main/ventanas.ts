/**
 * La ventana del orbe.
 *
 * Una sola: colapsada es el orbe, expandida muestra el chat abajo. Dos
 * ventanas separadas obligarían a sincronizar estado entre ellas para que la
 * conversación se vea igual en las dos, y no hay ninguna razón para pagar eso.
 *
 * Postura de seguridad, sin excepciones: sin `nodeIntegration`, con
 * `contextIsolation`. `sandbox` queda apagado a propósito y está explicado
 * abajo.
 */

import { app, BrowserWindow, screen, shell } from 'electron';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  expandirDesde,
  leerPosicion,
  limitarAlArea,
  posicionPorDefecto,
  rectanguloEn,
  restaurarPosicion,
  serializarPosicion,
  type Area,
  type Rectangulo,
} from './orbe-posicion.js';

const PRECARGA = join(__dirname, '../preload/index.js');

// 108px de logo más lugar para el aura y las chispas de "mirando": si la
// ventana mide justo lo del logo, el sistema operativo recorta esa capa en
// un cuadrado apenas se pasa del borde.
export const ORBE_COLAPSADO = { width: 180, height: 180 };
export const ORBE_EXPANDIDO = { width: 420, height: 640 };

/** Última posición conocida del orbe: donde el usuario lo dejó. */
let posicionCasa: Rectangulo | null = null;
/** El próximo 'moved' viene de un setBounds nuestro, no del usuario. */
let moverProgramatico = false;
let guardadoPendiente: ReturnType<typeof setTimeout> | null = null;

function areasConectadas(): Area[] {
  return screen.getAllDisplays().map((display) => display.workArea);
}

function rutaPosicionOrbe(): string {
  return join(app.getPath('userData'), 'orbe-posicion.json');
}

function leerPosicionGuardada(): { x: number; y: number } | null {
  try {
    return leerPosicion(readFileSync(rutaPosicionOrbe(), 'utf8'));
  } catch {
    return null;
  }
}

function persistirPosicionOrbe(): void {
  if (posicionCasa === null) return;
  try {
    mkdirSync(app.getPath('userData'), { recursive: true });
    writeFileSync(rutaPosicionOrbe(), serializarPosicion(posicionCasa), 'utf8');
  } catch {}
}

function urlDe(nombre: string): { url?: string; archivo?: string } {
  const dev = process.env['ELECTRON_RENDERER_URL'];
  if (dev) return { url: `${dev}/${nombre}.html` };
  return { archivo: join(__dirname, `../renderer/${nombre}.html`) };
}

export function crearOrbe(): BrowserWindow {
  const area = screen.getPrimaryDisplay().workArea;

  // Vuelve a aparecer donde quedó; si esa pantalla ya no existe, nace en la
  // esquina por defecto.
  const guardada = leerPosicionGuardada();
  const inicial = (guardada && restaurarPosicion(guardada, areasConectadas(), ORBE_COLAPSADO))
    ?? rectanguloEn(posicionPorDefecto(area, ORBE_COLAPSADO), ORBE_COLAPSADO);
  posicionCasa = inicial;

  const ventana = new BrowserWindow({
    ...ORBE_COLAPSADO,
    x: inicial.x,
    y: inicial.y,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    show: false,
    webPreferences: {
      preload: PRECARGA,
      nodeIntegration: false,
      contextIsolation: true,
      // El micrófono no funciona con `sandbox: true`: el renderer sandboxeado
      // no puede pedir `getUserMedia`. Se compensa con contextIsolation, un
      // preload de superficie mínima y CSP en el documento.
      sandbox: false,
      webSecurity: true,
    },
  });

  // `screen-saver` lo mantiene encima incluso de aplicaciones en pantalla
  // completa, que es el caso de uso: el usuario está trabajando y el orbe mira.
  ventana.setAlwaysOnTop(true, 'screen-saver');
  ventana.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  const destino = urlDe('orbe');
  if (destino.url) void ventana.loadURL(destino.url);
  else if (destino.archivo) void ventana.loadFile(destino.archivo);

  ventana.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });
  ventana.webContents.on('will-navigate', (evento) => evento.preventDefault());

  // Sin esto, un renderer que explota en una ventana transparente y sin marco
  // es indistinguible de uno que todavía no arrancó: queda un rectángulo vacío
  // y nada más.
  ventana.webContents.on('console-message', (_e, nivel, mensaje, linea, origen) => {
    const etiqueta = ['log', 'warn', 'error'][nivel] ?? 'log';
    process.stdout.write(`[orbe:${etiqueta}] ${mensaje} (${origen}:${linea})\n`);
  });
  ventana.webContents.on('preload-error', (_e, ruta, error) => {
    process.stdout.write(`[orbe:preload-error] ${ruta}: ${error.message}\n`);
  });

  // El usuario lo arrastra (por la esfera o por la cabecera): anotar la
  // posición nueva y guardarla con una pausa, porque 'moved' llega en ráfaga
  // mientras la ventana se mueve.
  ventana.on('moved', () => {
    if (moverProgramatico) {
      moverProgramatico = false;
      return;
    }
    if (ventana.isDestroyed()) return;
    const bounds = ventana.getBounds();
    posicionCasa = { x: bounds.x, y: bounds.y, ...ORBE_COLAPSADO };
    if (guardadoPendiente) clearTimeout(guardadoPendiente);
    guardadoPendiente = setTimeout(persistirPosicionOrbe, 250);
  });
  ventana.on('closed', () => {
    if (guardadoPendiente) {
      clearTimeout(guardadoPendiente);
      guardadoPendiente = null;
    }
    persistirPosicionOrbe();
  });

  ventana.once('ready-to-show', () => ventana.show());
  return ventana;
}

/**
 * Al expandir, el orbe queda clavado en su esquina y el chat crece hacia
 * arriba y la izquierda desde ahí. Al colapsar, vuelve exactamente a la
 * posición que el usuario tenía guardada.
 */
export function expandirOrbe(ventana: BrowserWindow, expandido: boolean): void {
  if (ventana.isDestroyed()) return;
  const casa = posicionCasa ?? rectanguloEn(ventana.getBounds(), ORBE_COLAPSADO);
  const area = screen.getDisplayNearestPoint({ x: casa.x, y: casa.y }).workArea;
  const rectangulo = expandido
    ? expandirDesde(casa, ORBE_EXPANDIDO, area)
    : limitarAlArea(rectanguloEn(casa, ORBE_COLAPSADO), area);
  const antes = ventana.getBounds();
  moverProgramatico = true;
  ventana.setBounds(rectangulo);
  // Si no cambió nada, no va a llegar 'moved' y el flag se quedaría trabado,
  // tragándose el próximo arrastre real del usuario.
  const despues = ventana.getBounds();
  if (
    despues.x === antes.x && despues.y === antes.y &&
    despues.width === antes.width && despues.height === antes.height
  ) {
    moverProgramatico = false;
  }
}

/** Mueve el orbe a la posición que calculó el renderer, sin salir de la pantalla. */
export function moverOrbeA(ventana: BrowserWindow, x: number, y: number): void {
  if (ventana.isDestroyed()) return;
  const bounds = ventana.getBounds();
  const area = screen.getDisplayNearestPoint({ x, y }).workArea;
  const limitado = limitarAlArea({ x, y, width: bounds.width, height: bounds.height }, area);
  ventana.setBounds(limitado);
  // El arrastre pasa por acá: anotar y guardar la posición nueva sin depender
  // del evento 'moved', que para un setBounds no siempre llega en Windows.
  posicionCasa = { x: limitado.x, y: limitado.y, ...ORBE_COLAPSADO };
  if (guardadoPendiente) clearTimeout(guardadoPendiente);
  guardadoPendiente = setTimeout(persistirPosicionOrbe, 250);
}

export function crearCentroControl(): BrowserWindow {
  const area = screen.getPrimaryDisplay().workArea;

  const ventana = new BrowserWindow({
    width: Math.min(1200, area.width - 80),
    height: Math.min(800, area.height - 80),
    x: area.x + 40,
    y: area.y + 40,
    frame: true,
    resizable: true,
    maximizable: true,
    minimizable: true,
    skipTaskbar: false,
    alwaysOnTop: false,
    show: false,
    title: 'Quantum Trader — Centro de Control',
    webPreferences: {
      preload: PRECARGA,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false,
      webSecurity: true,
    },
  });

  const destino = urlDe('centro');
  if (destino.url) void ventana.loadURL(destino.url);
  else if (destino.archivo) void ventana.loadFile(destino.archivo);

  ventana.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });
  ventana.webContents.on('will-navigate', (evento) => evento.preventDefault());

  ventana.webContents.on('console-message', (_e, nivel, mensaje, linea, origen) => {
    const etiqueta = ['log', 'warn', 'error'][nivel] ?? 'log';
    process.stdout.write(`[centro:${etiqueta}] ${mensaje} (${origen}:${linea})\n`);
  });

  ventana.once('ready-to-show', () => ventana.show());
  return ventana;
}
