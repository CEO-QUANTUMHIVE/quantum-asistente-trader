export type EvaluarPine = (expresion: string, awaitPromise?: boolean) => Promise<unknown>;
export type EnviarCdpPine = (metodo: string, parametros: Record<string, unknown>) => Promise<unknown>;
export type EsperarPine = (milisegundos: number) => Promise<void>;

export type MarcadorPine = {
  line: number;
  column: number;
  message: string;
  severity: number;
};

export type FuentePine = {
  success: true;
  source: string;
  line_count: number;
  char_count: number;
};

export type FuentePineEstablecida = {
  success: true;
  verified: true;
  lines_set: number;
};

export type ErroresPine = {
  success: true;
  has_errors: boolean;
  error_count: number;
  errors: MarcadorPine[];
};

export type CompilacionPine = {
  success: boolean;
  compiled: boolean;
  button_clicked: string;
  has_errors: boolean;
  error_count: number;
  errors: MarcadorPine[];
  study_added: boolean | null;
};

const esperarReal: EsperarPine = (milisegundos) => new Promise((resolver) => setTimeout(resolver, milisegundos));

// Adaptado de tmp-repos/tradingview-mcp/src/core/pine.js. El editor Monaco se
// obtiene desde el árbol React porque TradingView no lo expone públicamente.
const ENCONTRAR_MONACO = `
  (function findMonacoEditor() {
    var container = document.querySelector('.monaco-editor.pine-editor-monaco');
    if (!container) return null;
    var el = container;
    var fiberKey;
    for (var i = 0; i < 20; i++) {
      if (!el) break;
      fiberKey = Object.keys(el).find(function(k) { return k.startsWith('__reactFiber$'); });
      if (fiberKey) break;
      el = el.parentElement;
    }
    if (!fiberKey) return null;
    var current = el[fiberKey];
    for (var d = 0; d < 15; d++) {
      if (!current) break;
      if (current.memoizedProps && current.memoizedProps.value && current.memoizedProps.value.monacoEnv) {
        var env = current.memoizedProps.value.monacoEnv;
        if (env.editor && typeof env.editor.getEditors === 'function') {
          var editors = env.editor.getEditors();
          if (editors.length > 0) return { editor: editors[0], env: env };
        }
      }
      current = current.return;
    }
    return null;
  })()
`;

export async function asegurarEditorPineAbierto(
  evaluar: EvaluarPine,
  esperar: EsperarPine = esperarReal,
): Promise<boolean> {
  const yaDisponible = await evaluar(`
    (function() {
      var m = ${ENCONTRAR_MONACO};
      return m !== null;
    })()
  `);
  if (yaDisponible) return true;

  await evaluar(`
    (function() {
      var bwb = window.TradingView && window.TradingView.bottomWidgetBar;
      if (!bwb) return;
      if (typeof bwb.activateScriptEditorTab === 'function') bwb.activateScriptEditorTab();
      else if (typeof bwb.showWidget === 'function') bwb.showWidget('pine-editor');
    })()
  `);

  await evaluar(`
    (function() {
      var btn = document.querySelector('[aria-label="Pine"]')
        || document.querySelector('[data-name="pine-dialog-button"]');
      if (btn) btn.click();
    })()
  `);

  for (let intento = 0; intento < 50; intento++) {
    await esperar(200);
    const listo = await evaluar(`(function() { return ${ENCONTRAR_MONACO} !== null; })()`);
    if (listo) return true;
  }
  return false;
}

export async function obtenerFuentePine(
  evaluar: EvaluarPine,
  esperar: EsperarPine = esperarReal,
): Promise<FuentePine> {
  const editorDisponible = await asegurarEditorPineAbierto(evaluar, esperar);
  if (!editorDisponible) throw new Error('No se pudo abrir el Editor Pine o encontrar Monaco en el árbol React.');

  const source = await evaluar(`
    (function() {
      var m = ${ENCONTRAR_MONACO};
      if (!m) return null;
      return m.editor.getValue();
    })()
  `);

  if (typeof source !== 'string') {
    throw new Error('Se encontró Monaco, pero getValue() no devolvió el código fuente.');
  }

  return { success: true, source, line_count: source.split('\n').length, char_count: source.length };
}

export async function establecerFuentePine(
  evaluar: EvaluarPine,
  source: string,
  esperar: EsperarPine = esperarReal,
): Promise<FuentePineEstablecida> {
  const editorDisponible = await asegurarEditorPineAbierto(evaluar, esperar);
  if (!editorDisponible) throw new Error('No se pudo abrir el Editor Pine.');

  const fuenteLeida = await evaluar(`
    (function() {
      var m = ${ENCONTRAR_MONACO};
      if (!m) return null;
      m.editor.setValue(${JSON.stringify(source)});
      return m.editor.getValue();
    })()
  `);

  if (fuenteLeida !== source) {
    throw new Error('TradingView no confirmó que el código fuente Pine haya quedado establecido.');
  }

  return { success: true, verified: true, lines_set: source.split('\n').length };
}

async function leerMarcadoresConfirmados(evaluar: EvaluarPine): Promise<MarcadorPine[]> {
  const marcadores = await evaluar(`
    (function() {
      var m = ${ENCONTRAR_MONACO};
      if (!m) return null;
      var model = m.editor.getModel();
      if (!model || !m.env.editor || typeof m.env.editor.getModelMarkers !== 'function') return null;
      return m.env.editor.getModelMarkers({ resource: model.uri }).map(function(mk) {
        return { line: mk.startLineNumber, column: mk.startColumn, message: mk.message, severity: mk.severity };
      });
    })()
  `);

  if (!Array.isArray(marcadores)) {
    throw new Error('TradingView no permitió confirmar los errores de compilación de Pine.');
  }
  return marcadores as MarcadorPine[];
}

export async function obtenerErroresPine(
  evaluar: EvaluarPine,
  esperar: EsperarPine = esperarReal,
): Promise<ErroresPine> {
  const editorDisponible = await asegurarEditorPineAbierto(evaluar, esperar);
  if (!editorDisponible) throw new Error('No se pudo abrir el Editor Pine.');

  const errors = await leerMarcadoresConfirmados(evaluar);
  return {
    success: true,
    has_errors: errors.length > 0,
    error_count: errors.length,
    errors,
  };
}

export async function compilarPine(
  evaluar: EvaluarPine,
  enviarCdp: EnviarCdpPine,
  esperar: EsperarPine = esperarReal,
): Promise<CompilacionPine> {
  const editorDisponible = await asegurarEditorPineAbierto(evaluar, esperar);
  if (!editorDisponible) throw new Error('No se pudo abrir el Editor Pine.');

  const estudiosAntes = await evaluar(`
    (function() {
      try {
        var chart = window.TradingViewApi._activeChartWidgetWV.value();
        if (chart && typeof chart.getAllStudies === 'function') return chart.getAllStudies().length;
      } catch(e) {}
      return null;
    })()
  `);

  const botonPulsado = await evaluar(`
    (function() {
      var btns = document.querySelectorAll('button');
      var addBtn = null;
      var updateBtn = null;
      var saveBtn = null;
      for (var i = 0; i < btns.length; i++) {
        var text = btns[i].textContent.trim();
        if (/save and add to chart/i.test(text)) {
          btns[i].click();
          return 'Save and add to chart';
        }
        if (!addBtn && /^add to chart$/i.test(text)) addBtn = btns[i];
        if (!updateBtn && /^update on chart$/i.test(text)) updateBtn = btns[i];
        if (!saveBtn && btns[i].className.indexOf('saveButton') !== -1 && btns[i].offsetParent !== null) saveBtn = btns[i];
      }
      if (addBtn) { addBtn.click(); return 'Add to chart'; }
      if (updateBtn) { updateBtn.click(); return 'Update on chart'; }
      if (saveBtn) { saveBtn.click(); return 'Pine Save'; }
      return null;
    })()
  `);

  if (!botonPulsado) {
    await enviarCdp('Input.dispatchKeyEvent', {
      type: 'keyDown', modifiers: 2, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13,
    });
    await enviarCdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter' });
  }

  await esperar(2500);
  const errors = await leerMarcadoresConfirmados(evaluar);

  const estudiosDespues = await evaluar(`
    (function() {
      try {
        var chart = window.TradingViewApi._activeChartWidgetWV.value();
        if (chart && typeof chart.getAllStudies === 'function') return chart.getAllStudies().length;
      } catch(e) {}
      return null;
    })()
  `);

  const antes = typeof estudiosAntes === 'number' ? estudiosAntes : null;
  const despues = typeof estudiosDespues === 'number' ? estudiosDespues : null;
  const studyAdded = antes !== null && despues !== null ? despues > antes : null;
  const compiled = errors.length === 0;

  return {
    success: compiled,
    compiled,
    button_clicked: typeof botonPulsado === 'string' ? botonPulsado : 'keyboard_shortcut',
    has_errors: !compiled,
    error_count: errors.length,
    errors,
    study_added: studyAdded,
  };
}
