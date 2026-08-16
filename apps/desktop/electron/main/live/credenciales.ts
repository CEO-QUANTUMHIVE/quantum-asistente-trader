/**
 * Token OAuth contra Vertex AI para SesionTexto.
 *
 * SesionTexto no consume audio, sigue yendo directo a Vertex con un
 * access token. El motor de voz (SesionLive) no usa nada de aca: el token
 * del usuario vive en el worker remoto (SOLO-MOTOR-DE-VOZ).
 *
 * Antes este archivo era el unico que pedia `gcloud auth print-access-token`
 * y dejaba la credencial personal en la PC del usuario. Hoy sigue haciendo lo
 * mismo para SesionTexto hasta que SesionTexto migre al motor remoto en un
 * pase posterior.
 */
import { spawn } from 'node:child_process';

const COMANDO = 'gcloud';
const ARGUMENTOS = ['auth', 'print-access-token'];
const EDAD_MAXIMA_MS = 45 * 60 * 1000;

export class SinCredencialesError extends Error {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = 'SinCredencialesError';
  }
}

let tokenCache: { valor: string; momento: number } | null = null;

function expirado(momento: number): boolean {
  return Date.now() - momento > EDAD_MAXIMA_MS;
}

function ejecutarGcloud(): Promise<string> {
  return new Promise((resolver, rechazar) => {
    const hijo = spawn(COMANDO, ARGUMENTOS, { stdio: ['ignore', 'pipe', 'pipe'] });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    hijo.stdout.on('data', (d: Buffer) => stdout.push(d));
    hijo.stderr.on('data', (d: Buffer) => stderr.push(d));
    hijo.on('error', (e) => rechazar(new SinCredencialesError(`No se pudo ejecutar gcloud: ${e.message}`)));
    hijo.on('close', (codigo) => {
      const salida = Buffer.concat(stdout).toString('utf8').trim();
      if (codigo === 0 && salida.length > 0) {
        resolver(salida);
      } else {
        const detalle = Buffer.concat(stderr).toString('utf8').trim();
        rechazar(new SinCredencialesError(`gcloud fallo (codigo ${codigo ?? 'null'}): ${detalle || 'sin detalle'}`));
      }
    });
  });
}

export async function obtenerToken(): Promise<string> {
  if (tokenCache !== null && !expirado(tokenCache.momento)) {
    return tokenCache.valor;
  }
  const valor = await ejecutarGcloud();
  tokenCache = { valor, momento: Date.now() };
  return valor;
}

export function olvidarToken(): void {
  tokenCache = null;
}
