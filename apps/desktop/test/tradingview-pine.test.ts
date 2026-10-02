import { describe, expect, it, vi } from 'vitest';
import {
  asegurarEditorPineAbierto,
  compilarPine,
  establecerFuentePine,
  obtenerErroresPine,
  obtenerFuentePine,
  type EvaluarPine,
  type MarcadorPine,
} from '../electron/main/trader/capacidades/pine.js';

type BotonFalso = {
  textContent: string;
  className: string;
  offsetParent: object | null;
  click: ReturnType<typeof vi.fn>;
};

function entornoPine(opciones: {
  source?: string;
  abierto?: boolean;
  marcadores?: MarcadorPine[];
  botones?: BotonFalso[];
  estudios?: number;
  ignorarSetValue?: boolean;
} = {}) {
  let source = opciones.source ?? '//@version=6\nindicator("Prueba")';
  let abierto = opciones.abierto ?? true;
  let estudios = opciones.estudios ?? 0;
  const modelo = { uri: 'inmemory://pine/prueba' };
  const editor = {
    getValue: () => source,
    setValue: (valor: string) => { if (!opciones.ignorarSetValue) source = valor; },
    getModel: () => modelo,
  };
  const marcadores = (opciones.marcadores ?? []).map((marcador) => ({
    startLineNumber: marcador.line,
    startColumn: marcador.column,
    message: marcador.message,
    severity: marcador.severity,
  }));
  const monacoEnv = {
    editor: {
      getEditors: () => [editor],
      getModelMarkers: () => marcadores,
    },
  };
  const contenedor = {
    parentElement: null,
    '__reactFiber$pine': { memoizedProps: { value: { monacoEnv } }, return: null },
  };
  const botonAbrir = { click: vi.fn(() => { abierto = true; }) };
  const botones = opciones.botones ?? [];
  const document = {
    querySelector: (selector: string) => {
      if (selector === '.monaco-editor.pine-editor-monaco') return abierto ? contenedor : null;
      if (selector === '[aria-label="Pine"]') return botonAbrir;
      return null;
    },
    querySelectorAll: (selector: string) => selector === 'button' ? botones : [],
  };
  const chart = { getAllStudies: () => Array.from({ length: estudios }) };
  const window = {
    TradingView: { bottomWidgetBar: { activateScriptEditorTab: vi.fn(() => { abierto = true; }) } },
    TradingViewApi: { _activeChartWidgetWV: { value: () => chart } },
  };
  const evaluar: EvaluarPine = async (expresion) => {
    return new Function('window', 'document', `return (${expresion});`)(window, document) as unknown;
  };

  return {
    evaluar,
    botonAbrir,
    fuente: () => source,
    establecerEstudios: (cantidad: number) => { estudios = cantidad; },
  };
}

const sinEspera = async () => undefined;

describe('capacidades del Editor Pine ejecutadas como CDP', () => {
  it('abre el editor con la ruta de TradingView y espera hasta encontrar Monaco', async () => {
    const evaluar = vi.fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(true) as unknown as EvaluarPine;

    await expect(asegurarEditorPineAbierto(evaluar, sinEspera)).resolves.toBe(true);
    expect(evaluar).toHaveBeenCalledTimes(4);
    expect((evaluar as ReturnType<typeof vi.fn>).mock.calls[1]![0]).toContain('activateScriptEditorTab');
    expect((evaluar as ReturnType<typeof vi.fn>).mock.calls[2]![0]).toContain('pine-dialog-button');
  });

  it('lee el código fuente y devuelve sus medidas reales', async () => {
    const source = '//@version=6\nindicator("Mi script")\nplot(close)';
    const entorno = entornoPine({ source });

    await expect(obtenerFuentePine(entorno.evaluar, sinEspera)).resolves.toEqual({
      success: true,
      source,
      line_count: 3,
      char_count: source.length,
    });
  });

  it('establece la fuente escapada y relee exactamente lo escrito', async () => {
    const entorno = entornoPine();
    const source = '//@version=6\nindicator("${literal}`seguro")\nplot(close)';

    await expect(establecerFuentePine(entorno.evaluar, source, sinEspera)).resolves.toEqual({
      success: true,
      verified: true,
      lines_set: 3,
    });
    expect(entorno.fuente()).toBe(source);
  });

  it('no informa éxito si Monaco no conserva la fuente', async () => {
    const entorno = entornoPine({ ignorarSetValue: true });

    await expect(establecerFuentePine(entorno.evaluar, 'nuevo código', sinEspera)).rejects.toThrow(/no confirmó/i);
  });

  it('lee los marcadores reales del modelo Monaco', async () => {
    const errors: MarcadorPine[] = [
      { line: 4, column: 7, message: 'Undeclared identifier', severity: 8 },
    ];
    const entorno = entornoPine({ marcadores: errors });

    await expect(obtenerErroresPine(entorno.evaluar, sinEspera)).resolves.toEqual({
      success: true,
      has_errors: true,
      error_count: 1,
      errors,
    });
  });
});

describe('compilación Pine verificada', () => {
  it('pulsa Add to chart, relee marcadores y confirma el estudio agregado', async () => {
    let entorno: ReturnType<typeof entornoPine>;
    const boton: BotonFalso = {
      textContent: 'Add to chart',
      className: '',
      offsetParent: {},
      click: vi.fn(() => entorno.establecerEstudios(2)),
    };
    entorno = entornoPine({ botones: [boton], estudios: 1 });
    const enviarCdp = vi.fn();

    await expect(compilarPine(entorno.evaluar, enviarCdp, sinEspera)).resolves.toEqual({
      success: true,
      compiled: true,
      button_clicked: 'Add to chart',
      has_errors: false,
      error_count: 0,
      errors: [],
      study_added: true,
    });
    expect(boton.click).toHaveBeenCalledOnce();
    expect(enviarCdp).not.toHaveBeenCalled();
  });

  it('usa Ctrl+Enter por CDP cuando no encuentra un botón', async () => {
    const entorno = entornoPine();
    const enviarCdp = vi.fn().mockResolvedValue(undefined);

    const resultado = await compilarPine(entorno.evaluar, enviarCdp, sinEspera);

    expect(resultado).toMatchObject({ success: true, compiled: true, button_clicked: 'keyboard_shortcut' });
    expect(enviarCdp).toHaveBeenNthCalledWith(1, 'Input.dispatchKeyEvent', {
      type: 'keyDown', modifiers: 2, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13,
    });
    expect(enviarCdp).toHaveBeenNthCalledWith(2, 'Input.dispatchKeyEvent', {
      type: 'keyUp', key: 'Enter', code: 'Enter',
    });
  });

  it('devuelve fallo cuando Monaco confirma errores de compilación', async () => {
    const error = { line: 2, column: 1, message: 'Syntax error', severity: 8 };
    const entorno = entornoPine({ marcadores: [error] });

    await expect(compilarPine(entorno.evaluar, vi.fn(), sinEspera)).resolves.toMatchObject({
      success: false,
      compiled: false,
      has_errors: true,
      error_count: 1,
      errors: [error],
    });
  });
});
