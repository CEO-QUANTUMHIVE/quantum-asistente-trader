/**
 * Smoke manual contra el motor de voz remoto.
 *
 * Requisitos previos:
 *   - livekit-server --dev corriendo local (o uno remoto).
 *   - Worker remoto con MOTOR=openai y credenciales Azure GPT.
 *   - .env con QH_MOTOR_URL y QH_CLAVE_PRODUCTO.
 *
 * Ejecutar:
 *   corepack pnpm exec tsx scripts/probar-sesion-motor-voz.ts
 */
import {
  SesionLive,
} from '../electron/main/live/sesion-motor-voz.js';
import {
  cargarConfiguracion,
  FaltaMotorUrlError,
  FaltaClaveProductoError,
} from '../electron/main/live/configuracion.js';

async function main(): Promise<void> {
  let cfg;
  try {
    cfg = cargarConfiguracion();
  } catch (e) {
    if (e instanceof FaltaMotorUrlError || e instanceof FaltaClaveProductoError) {
      console.error(e.message);
      process.exit(1);
    }
    throw e;
  }

  const sesion = new SesionLive({
    motorUrl: cfg.motorUrl,
    claveProducto: cfg.claveProducto,
    usuario: cfg.usuario,
  });

  let recibioTexto = false;
  let recibioTurnoFin = false;
  const errores: string[] = [];

  sesion.on('estado', (e: string) => console.log('[estado]', e));
  sesion.on('texto', (d: { texto: string; completo: boolean }) => {
    console.log('[texto]', d);
    if (d.completo) recibioTexto = true;
  });
  sesion.on('error', (m: string) => {
    errores.push(m);
    console.error('[error]', m);
  });
  sesion.on('turno-fin', () => {
    recibioTurnoFin = true;
    console.log('[turno-fin]');
  });

  console.log('Conectando al motor:', cfg.motorUrl);
  await sesion.conectar();
  console.log('Conectado. Enviando saludo...');
  sesion.enviarTexto('Decime hola y contame que podes hacer.');

  await new Promise((r) => setTimeout(r, 8000));
  await sesion.desconectar();

  if (!recibioTexto) {
    console.error('FAIL: no se recibio ningun mensaje de texto.');
    process.exit(2);
  }
  if (!recibioTurnoFin) {
    console.error('FAIL: no se recibio turno-fin.');
    process.exit(3);
  }
  if (errores.length > 0) {
    console.error('FAIL: hubo errores.', errores);
    process.exit(4);
  }
  console.log('OK: sesion completada.');
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
