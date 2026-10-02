type Evaluar = (expr: string, awaitPromise?: boolean) => Promise<unknown>;
type IdAlerta = string | number;

export interface EliminarAlertasOpciones {
  delete_all?: boolean;
  alert_ids?: IdAlerta[];
  alert_id?: IdAlerta;
}

interface AlertaListada {
  alert_id?: IdAlerta;
  [clave: string]: unknown;
}

interface ResultadoAlertas {
  success?: boolean;
  error?: unknown;
  alerts?: AlertaListada[];
  alert_id?: IdAlerta | null;
  [clave: string]: unknown;
}

const TIPOS_CONDICION: Record<string, 'cross' | 'greater' | 'less'> = {
  crossing: 'cross',
  cross: 'cross',
  cruce: 'cross',
  cruza: 'cross',
  greater_than: 'greater',
  greater: 'greater',
  above: 'greater',
  mayor: 'greater',
  encima: 'greater',
  '>': 'greater',
  less_than: 'less',
  less: 'less',
  below: 'less',
  menor: 'less',
  debajo: 'less',
  '<': 'less',
};

function precioFinito(precio: number): number {
  if (!Number.isFinite(precio)) throw new Error('precio debe ser un número finito.');
  return precio;
}

function tipoCondicion(condicion: string): 'cross' | 'greater' | 'less' {
  const normalizada = String(condicion || 'crossing').trim().toLowerCase();
  const directa = TIPOS_CONDICION[normalizada];
  if (directa) return directa;
  if (/menor|debajo|less|below|</i.test(normalizada)) return 'less';
  if (/mayor|encima|greater|above|>/i.test(normalizada)) return 'greater';
  return 'cross';
}

function resultado(valor: unknown): ResultadoAlertas {
  return valor && typeof valor === 'object' ? valor as ResultadoAlertas : {};
}

function mismoId(izquierda: IdAlerta | null | undefined, derecha: IdAlerta | null | undefined): boolean {
  return izquierda != null && derecha != null && String(izquierda) === String(derecha);
}

export async function listarAlertas(evaluar: Evaluar): Promise<unknown> {
  const lectura = resultado(await evaluar(`
    fetch('https://pricealerts.tradingview.com/list_alerts', { credentials: 'include' })
      .then(function(r) { return r.json(); })
      .then(function(data) {
        if (data.s !== 'ok' || !Array.isArray(data.r)) {
          return { alerts: [], error: data.errmsg || 'Respuesta inesperada al listar alertas.' };
        }
        return {
          alerts: data.r.map(function(a) {
            var sym = '';
            try { sym = JSON.parse(a.symbol.replace(/^=/, '')).symbol || a.symbol; }
            catch (e) { sym = a.symbol; }
            return {
              alert_id: a.alert_id,
              symbol: sym,
              type: a.type,
              message: a.message,
              active: a.active,
              condition: a.condition,
              resolution: a.resolution,
              created: a.create_time,
              last_fired: a.last_fire_time,
              expiration: a.expiration
            };
          })
        };
      })
      .catch(function(e) { return { alerts: [], error: e.message }; })
  `, true));

  const alerts = Array.isArray(lectura.alerts) ? lectura.alerts : [];
  return {
    success: !lectura.error,
    alert_count: alerts.length,
    source: 'internal_api',
    alerts,
    ...(lectura.error ? { error: lectura.error } : {}),
  };
}

export async function crearAlerta(
  evaluar: Evaluar,
  condicion: string,
  precio: number,
  mensaje: string
): Promise<unknown> {
  const p = precioFinito(precio);
  const tipo = tipoCondicion(condicion);
  const creado = resultado(await evaluar(`(function() {
    try {
      var ms = window.TradingViewApi._activeChartWidgetWV.value()._chartWidget.model().mainSeries();
      var sym = (ms.proSymbol && ms.proSymbol()) || (ms.symbol && ms.symbol());
      if (!sym) return { success: false, source: 'internal_api', error: 'No pude leer el símbolo actual de TradingView.' };
      var price = ${JSON.stringify(p)};
      var condType = ${JSON.stringify(tipo)};
      var msg = ${JSON.stringify(mensaje || '')};
      if (!msg) {
        var verb = condType === 'greater' ? 'por encima de' : (condType === 'less' ? 'por debajo de' : 'cruzando');
        msg = sym.split(':').pop() + ' ' + verb + ' ' + price;
      }
      var cond = {
        type: condType,
        frequency: 'on_first_fire',
        series: [{ type: 'barset' }, { type: 'value', value: price }],
        resolution: '1'
      };
      var payload = {
        conditions: [cond],
        symbol: '={"symbol":"' + sym + '"}',
        resolution: '1',
        message: msg,
        sound_file: 'alert/fired', sound_duration: 0,
        popup: true, auto_deactivate: true,
        email: false, sms_over_email: false, mobile_push: true,
        web_hook: null, name: null,
        expiration: new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString(),
        active: true, ignore_warnings: true
      };
      var x = new XMLHttpRequest();
      x.open('POST', 'https://pricealerts.tradingview.com/create_alert', false);
      x.withCredentials = true;
      x.setRequestHeader('Content-Type', 'text/plain;charset=UTF-8');
      x.send(JSON.stringify({ payload: payload }));
      var data = {};
      try { data = JSON.parse(x.responseText); } catch (e) {}
      if (data.s === 'ok') {
        return {
          success: true,
          source: 'internal_api',
          symbol: sym,
          price: price,
          condition: condType,
          message: msg,
          alert_id: (data.r && data.r.alert_id) || null
        };
      }
      return {
        success: false,
        source: 'internal_api',
        error: (data.err && data.err.code) || data.errmsg || ('HTTP ' + x.status),
        response: (x.responseText || '').slice(0, 200)
      };
    } catch (e) {
      return { success: false, source: 'internal_api', error: e.message };
    }
  })()`));

  if (!creado.success) return creado;
  if (creado.alert_id == null) {
    return {
      ...creado,
      success: false,
      verificado: false,
      error: 'TradingView aceptó la creación, pero no devolvió un identificador para verificarla.',
    };
  }

  const lectura = resultado(await listarAlertas(evaluar));
  const alerts = Array.isArray(lectura.alerts) ? lectura.alerts : [];
  const confirmada = !lectura.error && alerts.some((alerta) => mismoId(alerta.alert_id, creado.alert_id));
  if (!confirmada) {
    return {
      ...creado,
      success: false,
      verificado: false,
      error: lectura.error
        ? `TradingView aceptó la creación, pero no se pudo verificar: ${String(lectura.error)}`
        : 'TradingView aceptó la creación, pero la alerta no apareció en la lectura inmediata.',
    };
  }

  return { ...creado, success: true, verificado: true };
}

export async function eliminarAlertas(
  evaluar: Evaluar,
  { delete_all = false, alert_ids = [], alert_id }: EliminarAlertasOpciones = {}
): Promise<unknown> {
  let ids: IdAlerta[] = [...alert_ids];
  if (alert_id != null) ids.push(alert_id);

  if (delete_all) {
    const lecturaInicial = resultado(await listarAlertas(evaluar));
    if (lecturaInicial.error) {
      return {
        success: false,
        source: 'internal_api',
        verificado: false,
        error: `No se pudieron listar las alertas antes de borrarlas: ${String(lecturaInicial.error)}`,
      };
    }
    ids = (lecturaInicial.alerts ?? [])
      .map((alerta) => alerta.alert_id)
      .filter((id): id is IdAlerta => id != null);
  }

  ids = ids.filter((id, indice) => id != null && ids.findIndex((otro) => mismoId(otro, id)) === indice);
  if (ids.length === 0) {
    return {
      success: false,
      source: 'internal_api',
      verificado: false,
      error: delete_all ? 'No hay alertas para borrar.' : 'Indicá delete_all: true o al menos un alert_id para borrar.',
    };
  }

  const borrado = resultado(await evaluar(`(function() {
    try {
      var x = new XMLHttpRequest();
      x.open('POST', 'https://pricealerts.tradingview.com/delete_alerts', false);
      x.withCredentials = true;
      x.setRequestHeader('Content-Type', 'text/plain;charset=UTF-8');
      x.send(JSON.stringify({ payload: { alert_ids: ${JSON.stringify(ids)} } }));
      var data = {};
      try { data = JSON.parse(x.responseText); } catch (e) {}
      return {
        ok: data.s === 'ok',
        status: x.status,
        response: (x.responseText || '').slice(0, 200)
      };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  })()`));

  if (!borrado.ok) {
    return {
      success: false,
      source: 'internal_api',
      verificado: false,
      alert_ids: ids,
      error: borrado.error || borrado.response || 'No se pudieron borrar las alertas.',
    };
  }

  const lecturaFinal = resultado(await listarAlertas(evaluar));
  if (lecturaFinal.error) {
    return {
      success: false,
      source: 'internal_api',
      verificado: false,
      alert_ids: ids,
      error: `TradingView aceptó el borrado, pero no se pudo verificar: ${String(lecturaFinal.error)}`,
    };
  }
  const restantes = (lecturaFinal.alerts ?? []).filter((alerta) =>
    ids.some((id) => mismoId(alerta.alert_id, id))
  );
  if (restantes.length > 0) {
    return {
      success: false,
      source: 'internal_api',
      verificado: false,
      alert_ids: ids,
      alert_ids_restantes: restantes.map((alerta) => alerta.alert_id),
      error: 'TradingView aceptó el pedido, pero una o más alertas siguen presentes.',
    };
  }

  return {
    success: true,
    verificado: true,
    source: 'internal_api',
    deleted_count: ids.length,
    alert_ids: ids,
  };
}

