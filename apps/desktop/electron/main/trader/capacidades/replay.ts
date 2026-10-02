export type EvaluarReplay = (expresion: string, awaitPromise?: boolean) => Promise<unknown>;
export type EsperarReplay = (milisegundos: number) => Promise<void>;

export const DEMORAS_REPLAY_VALIDAS = [100, 143, 200, 300, 1000, 2000, 3000, 5000, 10000] as const;

const esperarReal: EsperarReplay = (milisegundos) => new Promise((resolver) => setTimeout(resolver, milisegundos));
const API_REPLAY = 'window.TradingViewApi._replayApi';

function desenvolver(ruta: string): string {
  return `(function(){var v=${ruta};return v&&typeof v==='object'&&typeof v.value==='function'?v.value():v;})()`;
}

export async function estadoReplay(evaluar: EvaluarReplay): Promise<unknown> {
  const estado = await evaluar(`(function(){
    var r=${API_REPLAY};
    if(!r)return {available:false,error:'Replay API not available'};
    function unwrap(v){return v&&typeof v==='object'&&typeof v.value==='function'?v.value():v;}
    return {available:!!unwrap(r.isReplayAvailable()),started:!!unwrap(r.isReplayStarted()),autoplay:!!unwrap(r.isAutoplayStarted()),mode:unwrap(r.replayMode()),current_date:unwrap(r.currentDate()),delay_ms:unwrap(r.autoplayDelay())};
  })()` ) as Record<string, unknown> | null;
  if (!estado) throw new Error('TradingView no devolvió el estado de Replay.');
  return { success: !estado.error, source: 'internal_api', ...estado };
}

export async function iniciarReplay(
  evaluar: EvaluarReplay,
  fecha?: string,
  esperar: EsperarReplay = esperarReal,
): Promise<unknown> {
  const disponible = await evaluar(desenvolver(`${API_REPLAY}.isReplayAvailable()`));
  if (!disponible) throw new Error('Replay no está disponible para el símbolo o temporalidad actual.');
  let timestamp: number | undefined;
  if (fecha) {
    timestamp = new Date(fecha).getTime();
    if (!Number.isFinite(timestamp)) throw new Error(`Fecha de Replay inválida: "${fecha}". Usá formato YYYY-MM-DD.`);
  }
  await evaluar(`${API_REPLAY}.showReplayToolbar()`);
  if (timestamp !== undefined) {
    await evaluar(`${API_REPLAY}.selectDate(${timestamp}).then(function(){return 'ok';})`, true);
  } else {
    await evaluar(`${API_REPLAY}.selectFirstAvailableDate()`, true);
  }
  let started = false;
  let currentDate: unknown = null;
  for (let intento = 0; intento < 30; intento += 1) {
    started = Boolean(await evaluar(desenvolver(`${API_REPLAY}.isReplayStarted()`)));
    currentDate = await evaluar(desenvolver(`${API_REPLAY}.currentDate()`));
    if (started && currentDate != null) break;
    await esperar(250);
  }
  if (!started || currentDate == null) {
    try { await evaluar(`${API_REPLAY}.stopReplay()`); } catch { /* limpieza no bloqueante */ }
    throw new Error('Replay no llegó a iniciarse. Probá una fecha más reciente o una temporalidad mayor.');
  }
  return { success: true, verified: true, replay_started: true, requested_date: fecha ?? null, current_date: currentDate };
}

export async function avanzarReplay(
  evaluar: EvaluarReplay,
  esperar: EsperarReplay = esperarReal,
): Promise<unknown> {
  const started = await evaluar(desenvolver(`${API_REPLAY}.isReplayStarted()`));
  if (!started) throw new Error('Replay no está iniciado.');
  const before = await evaluar(desenvolver(`${API_REPLAY}.currentDate()`));
  await evaluar(`${API_REPLAY}.doStep()`);
  let currentDate = before;
  for (let intento = 0; intento < 12; intento += 1) {
    await esperar(250);
    currentDate = await evaluar(desenvolver(`${API_REPLAY}.currentDate()`));
    if (currentDate !== before) break;
  }
  const verified = currentDate !== before;
  return { success: verified, verified, action: 'step', previous_date: before, current_date: currentDate };
}

export async function alternarAutoplayReplay(evaluar: EvaluarReplay, demoraMs?: number): Promise<unknown> {
  if (demoraMs !== undefined && !DEMORAS_REPLAY_VALIDAS.includes(demoraMs as never)) {
    throw new Error(`Demora inválida: ${demoraMs} ms. Valores: ${DEMORAS_REPLAY_VALIDAS.join(', ')}.`);
  }
  const started = await evaluar(desenvolver(`${API_REPLAY}.isReplayStarted()`));
  if (!started) throw new Error('Replay no está iniciado.');
  const before = Boolean(await evaluar(desenvolver(`${API_REPLAY}.isAutoplayStarted()`)));
  if (demoraMs !== undefined) await evaluar(`${API_REPLAY}.changeAutoplayDelay(${demoraMs})`);
  await evaluar(`${API_REPLAY}.toggleAutoplay()`);
  const after = Boolean(await evaluar(desenvolver(`${API_REPLAY}.isAutoplayStarted()`)));
  const actualDelay = await evaluar(desenvolver(`${API_REPLAY}.autoplayDelay()`));
  const verified = after !== before && (demoraMs === undefined || actualDelay === demoraMs);
  return { success: verified, verified, autoplay_active: after, delay_ms: actualDelay };
}

export async function detenerReplay(evaluar: EvaluarReplay): Promise<unknown> {
  const started = Boolean(await evaluar(desenvolver(`${API_REPLAY}.isReplayStarted()`)));
  if (!started) return { success: true, verified: true, action: 'already_stopped' };
  await evaluar(`${API_REPLAY}.stopReplay()`);
  const after = Boolean(await evaluar(desenvolver(`${API_REPLAY}.isReplayStarted()`)));
  return { success: !after, verified: !after, action: after ? 'stop_not_verified' : 'replay_stopped' };
}
