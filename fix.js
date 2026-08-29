const fs = require('fs');

let text = fs.readFileSync('apps/desktop/electron/main/trader/capacidades/dibujos.ts', 'utf8');
text = text.replace(/dibujarFigura2Puntos\('fib_retracement', desde, hasta, etiqueta\)/g, "dibujarFigura2Puntos(evaluar, 'fib_retracement', desde, hasta, etiqueta, {})");
text = text.replace(/dibujarFigura2Puntos\('rectangle', desde, hasta, etiqueta\)/g, "dibujarFigura2Puntos(evaluar, 'rectangle', desde, hasta, etiqueta, {})");
fs.writeFileSync('apps/desktop/electron/main/trader/capacidades/dibujos.ts', text);

let text2 = fs.readFileSync('apps/desktop/electron/main/trader/capacidades/interfaz.ts', 'utf8');
text2 = text2.replace(/cliente: ClienteCdp, cliente: ClienteCdp/g, 'cliente: ClienteCdp');
fs.writeFileSync('apps/desktop/electron/main/trader/capacidades/interfaz.ts', text2);
