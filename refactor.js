const fs = require('fs');
const ts = require('typescript');

const file = fs.readFileSync('apps/desktop/electron/main/trader/tradingview-desktop.ts', 'utf8');
const sf = ts.createSourceFile('tradingview-desktop.ts', file, ts.ScriptTarget.Latest, true);

let classDecl = null;
ts.forEachChild(sf, node => {
    if (ts.isClassDeclaration(node) && node.name.text === 'TradingViewDesktop') {
        classDecl = node;
    }
});

const methods = {};
classDecl.members.forEach(member => {
    if (ts.isMethodDeclaration(member)) {
        const name = member.name.getText(sf);
        methods[name] = member;
    }
});

function getMethodText(name) {
    if (!methods[name]) return '';
    let start = methods[name].getStart(sf);
    const ranges = ts.getLeadingCommentRanges(file, methods[name].pos);
    if (ranges && ranges.length > 0) {
        start = ranges[0].pos;
    }
    return file.substring(start, methods[name].end);
}

function transformMethod(name, prefixType) {
    let text = getMethodText(name);
    if (!text) return '';
    
    // Convert signature
    text = text.replace(/^(?:\/\*\*[\s\S]*?\*\/[\s]*?)?(?:private\s+)?(?:async\s+)?(\w+)\s*\(/, 
        (match, p1) => {
            if (prefixType === 'cliente') {
                return `export async function ${p1}(cliente: ClienteCdp, `;
            } else if (prefixType === 'cliente_evaluar') {
                return `export async function ${p1}(cliente: ClienteCdp, `;
            } else if (prefixType === 'fetch') {
                return `export async function ${p1}(cliente: ClienteCdp, fetchImpl: typeof fetch, `;
            }
            return `export async function ${p1}(`;
        });
    
    text = text.replace(/,\s*\)/, ')');
    
    // Replace state refs
    text = text.replace(/this\.enviar\(/g, 'cliente.enviar(');
    text = text.replace(/this\.evaluarTabs\(/g, 'evaluarEnCliente(clienteTabs, '); // specific
    text = text.replace(/this\.evaluar\(/g, 'evaluarEnCliente(cliente, ');
    
    // Interface logic
    text = text.replace(/this\.mundoAislado/g, 'mundoAislado');
    text = text.replace(/this\.candidatosAX/g, 'candidatosAX');
    text = text.replace(/this\.armarControl/g, 'armarControl');
    text = text.replace(/this\.resolverEnMundoAislado/g, 'resolverEnMundoAislado');
    text = text.replace(/this\.detalleDe/g, 'detalleDe');
    text = text.replace(/this\.buscarControlPorTexto/g, 'buscarControlPorTexto');
    
    // Drawing references
    text = text.replace(/this\.dibujarFigura2Puntos/g, 'dibujarFigura2Puntos');

    return text;
}

// Generate the files
function writeCap(name, imports, methodSpecs) {
    let content = imports + "\n\n";
    for (const spec of methodSpecs) {
        content += transformMethod(spec.name, spec.type) + "\n\n";
    }
    fs.writeFileSync(`apps/desktop/electron/main/trader/capacidades/${name}.ts`, content);
}

const cdpImports = `import { ClienteCdp } from '../cdp/cliente.js';\nimport { evaluarEnCliente } from '../cdp/evaluacion.js';`;

// grafico
writeCap("grafico", cdpImports, [
    {name: "estadoGrafico", type: "cliente_evaluar"},
    {name: "estadoMultiTemporalidad", type: "cliente_evaluar"},
    {name: "cambiarSimbolo", type: "cliente_evaluar"},
    {name: "cambiarTemporalidad", type: "cliente_evaluar"},
    {name: "cambiarLayout", type: "cliente_evaluar"}
]);

// indicadores
writeCap("indicadores", cdpImports, [
    {name: "agregarIndicador", type: "cliente_evaluar"},
    {name: "configurarIndicador", type: "cliente_evaluar"},
    {name: "eliminarIndicador", type: "cliente_evaluar"},
    {name: "alternarIndicador", type: "cliente_evaluar"}
]);

// dibujos
writeCap("dibujos", cdpImports, [
    {name: "dibujarFigura2Puntos", type: "cliente_evaluar"},
    {name: "dibujarNivel", type: "cliente_evaluar"},
    {name: "dibujarTendencia", type: "cliente_evaluar"},
    {name: "dibujarFibonacci", type: "cliente_evaluar"},
    {name: "dibujarRectangulo", type: "cliente_evaluar"},
    {name: "dibujarLongPosition", type: "cliente_evaluar"},
    {name: "dibujarShortPosition", type: "cliente_evaluar"},
    {name: "eliminarDibujo", type: "cliente_evaluar"},
    {name: "eliminarTodosLosDibujos", type: "cliente_evaluar"}
]);

// alertas
writeCap("alertas", cdpImports, [
    {name: "crearAlerta", type: "cliente_evaluar"}
]);

// watchlist
writeCap("watchlist", cdpImports, [
    {name: "leerWatchlist", type: "cliente"} // uses enviar directly
]);

// pestanas
const pestanasImports = `import { ClienteCdp } from '../cdp/cliente.js';\nimport { evaluarEnCliente } from '../cdp/evaluacion.js';\nimport { ObjetivoCdp } from '../cdp/tipos.js';\nimport WebSocket from 'ws';`;
writeCap("pestanas", pestanasImports, [
    {name: "listarPestanas", type: "cliente_evaluar"}, // wait, they need clienteTabs
    {name: "cambiarPestana", type: "cliente_evaluar"},
    {name: "nuevaPestana", type: "fetch"}, // uses fetchImpl and evaluateTabs
    {name: "cerrarPestana", type: "cliente_evaluar"}
]);

// interfaz
const interfazImports = `import { ClienteCdp } from '../cdp/cliente.js';\nimport { esEtiquetaSensible, indiceDeControl } from '../herramientas-definicion.js';\n\nconst ROLES_INTERACTIVOS = new Set(['button', 'link', 'textbox', 'searchbox', 'combobox', 'checkbox', 'radio', 'switch', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'tab', 'option', 'slider', 'spinbutton']);\nconst MAXIMO_CONTROLES = 80;\nconst MAXIMO_CANDIDATOS = 200;\nconst LOTE_CONCURRENTE = 10;\nconst MUNDO_AISLADO_NOMBRE = 'quantum-tradingview-aislado';\nconst PATRON_SENSIBLE = '\\\\b(comprar|pagar|purchase|buy|checkout|place order|borrar|eliminar|delete|remove|publicar|publish|enviar|send|submit|confirmar|confirm|autorizar|authorize)\\\\b';\n\ninterface ControlPantalla { id: string; tipo: string; etiqueta: string; sensible: boolean; }\ninterface ControlInternoTv { tipo: string; etiqueta: string; sensible: boolean; backendNodeId: number; }\ninterface NodoAX { nodeId: string; ignored: boolean; role?: { value?: string }; name?: { value?: string }; backendDOMNodeId?: number; properties?: Array<{ name: string; value?: { value?: unknown } }>; }\ninterface DetalleElementoTv { tipo: string; etiqueta: string; sensible: boolean; }\n\nfunction esFocuseable(nodo: NodoAX): boolean { return nodo.properties?.some((p) => p.name === 'focusable' && p.value?.value === true) === true; }\n\nconst FUNCION_DETALLE = \`function() {\n  const limpiar = (v, max) => String(v || '').replace(/\\\\s+/g, ' ').trim().slice(0, max || 180);\n  const attr = (nombre) => (this.getAttribute ? this.getAttribute(nombre) : null);\n  const etiqueta = limpiar(attr('aria-label') || this.innerText || attr('title') || attr('alt') || attr('name') || attr('value'));\n  const sensible = new RegExp('\${PATRON_SENSIBLE}', 'i').test(etiqueta);\n  return {\n    tipo: (this.tagName || '').toLowerCase() + (attr('type') ? ':' + attr('type') : ''),\n    etiqueta,\n    sensible,\n  };\n}\`;\n\nconst FUNCION_CLIC = \`function() {\n  this.scrollIntoView({ block: 'center', inline: 'center' });\n  this.focus();\n  this.click();\n  return true;\n}\`;\n`;

writeCap("interfaz", interfazImports, [
    {name: "mundoAislado", type: "cliente"},
    {name: "resolverEnMundoAislado", type: "cliente"},
    {name: "detalleDe", type: "cliente"},
    {name: "candidatosAX", type: "cliente"},
    {name: "armarControl", type: "cliente"},
    {name: "buscarControlPorTexto", type: "cliente"},
    {name: "buscarEnPantalla", type: "cliente"},
    {name: "clickearEnPantalla", type: "cliente"} // wait, clickearEnPantalla uses this.controlesPantalla
]);

console.log("Done refactoring");
