import { TradingViewDesktop } from '../electron/main/trader/tradingview-desktop.js';

async function main(): Promise<void> {
  const tv = new TradingViewDesktop();
  try {
    const disponible = await tv.disponible();
    if (!disponible) throw new Error('TradingView Desktop no expone un gráfico por CDP.');
    const resultado = {
      disponible,
      estado: await tv.estadoGrafico(),
      ohlcv: await tv.ohlcvAcotado(30),
      indicadores: await tv.valoresEstudiosActuales(),
      replay: await tv.estadoReplay(),
      paneles: await tv.listarPaneles(),
    };
    process.stdout.write(`${JSON.stringify(resultado)}\n`);
  } finally {
    tv.cerrar();
  }
}

void main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  process.exitCode = 1;
});
