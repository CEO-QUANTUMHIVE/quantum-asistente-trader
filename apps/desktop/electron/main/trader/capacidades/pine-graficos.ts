import { ClienteCdp } from '../cdp/cliente.js';

export async function leerLineasPine(evaluar: (expr: string, awaitPromise?: boolean) => Promise<unknown>, filtroEstudio?: string, verbose?: boolean): Promise<unknown> {
  const filtroSeguro = JSON.stringify(filtroEstudio || '');
  return evaluar(`(function(){
    var chart = window.TradingViewApi._activeChartWidgetWV.value()._chartWidget;
    var model = chart.model();
    var sources = model.model().dataSources();
    var results = [];
    var filter = ${filtroSeguro};
    for (var si = 0; si < sources.length; si++) {
      var s = sources[si];
      if (!s.metaInfo) continue;
      try {
        var meta = s.metaInfo();
        var name = meta.description || meta.shortDescription || '';
        if (!name) continue;
        if (filter && name.indexOf(filter) === -1) continue;
        var g = s._graphics;
        if (!g || !g._primitivesCollection) continue;
        var pc = g._primitivesCollection;
        var items = [];
        try {
          var outer = pc.dwglines;
          if (outer) {
            var inner = outer.get('lines');
            if (inner) {
              var coll = inner.get(false);
              if (coll && coll._primitivesDataById && coll._primitivesDataById.size > 0) {
                coll._primitivesDataById.forEach(function(v, id) { items.push({id: id, raw: v}); });
              }
            }
          }
        } catch(e) {}
        if (items.length > 0) results.push({name: name, count: items.length, items: items});
      } catch(e) {}
    }
    
    var verbose = ${verbose ? 'true' : 'false'};
    var roundPrice = function(v) { return v == null ? null : Math.round(v * 1e8) / 1e8; };
    return results.map(function(s) {
      var hLevels = [];
      var seen = {};
      var allLines = [];
      for (var i = 0; i < s.items.length; i++) {
        var item = s.items[i];
        var v = item.raw;
        var y1 = roundPrice(v.y1);
        var y2 = roundPrice(v.y2);
        if (verbose) allLines.push({ id: item.id, y1: y1, y2: y2, x1: v.x1, x2: v.x2, horizontal: v.y1 === v.y2, style: v.st, width: v.w, color: v.ci });
        if (y1 != null && v.y1 === v.y2 && !seen[y1]) { hLevels.push(y1); seen[y1] = true; }
      }
      hLevels.sort(function(a, b) { return b - a; });
      var res = { name: s.name, total_lines: s.count, horizontal_levels: hLevels };
      if (verbose) res.all_lines = allLines;
      return res;
    });
  })()`);
}

export async function leerEtiquetasPine(evaluar: (expr: string, awaitPromise?: boolean) => Promise<unknown>, filtroEstudio?: string, maxLabels?: number, verbose?: boolean): Promise<unknown> {
  const filtroSeguro = JSON.stringify(filtroEstudio || '');
  const limit = maxLabels || 50;
  return evaluar(`(function(){
    var chart = window.TradingViewApi._activeChartWidgetWV.value()._chartWidget;
    var model = chart.model();
    var sources = model.model().dataSources();
    var results = [];
    var filter = ${filtroSeguro};
    for (var si = 0; si < sources.length; si++) {
      var s = sources[si];
      if (!s.metaInfo) continue;
      try {
        var meta = s.metaInfo();
        var name = meta.description || meta.shortDescription || '';
        if (!name) continue;
        if (filter && name.indexOf(filter) === -1) continue;
        var g = s._graphics;
        if (!g || !g._primitivesCollection) continue;
        var pc = g._primitivesCollection;
        var items = [];
        try {
          var outer = pc.dwglabels;
          if (outer) {
            var inner = outer.get('labels');
            if (inner) {
              var coll = inner.get(false);
              if (coll && coll._primitivesDataById && coll._primitivesDataById.size > 0) {
                coll._primitivesDataById.forEach(function(v, id) { items.push({id: id, raw: v}); });
              }
            }
          }
        } catch(e) {}
        if (items.length > 0) results.push({name: name, count: items.length, items: items});
      } catch(e) {}
    }
    
    var verbose = ${verbose ? 'true' : 'false'};
    var limit = ${limit};
    var roundPrice = function(v) { return v == null ? null : Math.round(v * 1e8) / 1e8; };
    return results.map(function(s) {
      var labels = [];
      for (var i = 0; i < s.items.length; i++) {
        var item = s.items[i];
        var v = item.raw;
        var text = v.t || '';
        var price = roundPrice(v.y);
        if (verbose) {
          if (text || price != null) labels.push({ id: item.id, text: text, price: price, x: v.x, yloc: v.yl, size: v.sz, textColor: v.tci, color: v.ci });
        } else {
          if (text || price != null) labels.push({ text: text, price: price });
        }
      }
      if (labels.length > limit) labels = labels.slice(-limit);
      return { name: s.name, total_labels: s.count, showing: labels.length, labels: labels };
    });
  })()`);
}

export async function leerTablasPine(evaluar: (expr: string, awaitPromise?: boolean) => Promise<unknown>, filtroEstudio?: string): Promise<unknown> {
  const filtroSeguro = JSON.stringify(filtroEstudio || '');
  return evaluar(`(function(){
    var chart = window.TradingViewApi._activeChartWidgetWV.value()._chartWidget;
    var model = chart.model();
    var sources = model.model().dataSources();
    var results = [];
    var filter = ${filtroSeguro};
    for (var si = 0; si < sources.length; si++) {
      var s = sources[si];
      if (!s.metaInfo) continue;
      try {
        var meta = s.metaInfo();
        var name = meta.description || meta.shortDescription || '';
        if (!name) continue;
        if (filter && name.indexOf(filter) === -1) continue;
        var g = s._graphics;
        if (!g || !g._primitivesCollection) continue;
        var pc = g._primitivesCollection;
        var items = [];
        try {
          var tcOuter = pc.dwgtablecells;
          if (tcOuter) {
            var tcColl = tcOuter.get('tableCells');
            if (tcColl && tcColl._primitivesDataById && tcColl._primitivesDataById.size > 0) {
              tcColl._primitivesDataById.forEach(function(v, id) { items.push({id: id, raw: v}); });
            }
          }
        } catch(e) {}
        if (items.length > 0) results.push({name: name, count: items.length, items: items});
      } catch(e) {}
    }
    
    return results.map(function(s) {
      var tables = {};
      for (var i = 0; i < s.items.length; i++) {
        var v = s.items[i].raw;
        var tid = v.tid || 0;
        if (!tables[tid]) tables[tid] = {};
        if (!tables[tid][v.row]) tables[tid][v.row] = {};
        tables[tid][v.row][v.col] = v.t || '';
      }
      var tableList = [];
      for (var tid in tables) {
        var rows = tables[tid];
        var rowNums = Object.keys(rows).map(Number).sort(function(a, b) { return a - b; });
        var formatted = [];
        for (var r = 0; r < rowNums.length; r++) {
          var cols = rows[rowNums[r]];
          var colNums = Object.keys(cols).map(Number).sort(function(a, b) { return a - b; });
          var rowStrs = [];
          for (var c = 0; c < colNums.length; c++) {
            if (cols[colNums[c]]) rowStrs.push(cols[colNums[c]]);
          }
          if (rowStrs.length > 0) formatted.push(rowStrs.join(' | '));
        }
        tableList.push({ rows: formatted });
      }
      return { name: s.name, tables: tableList };
    });
  })()`);
}

export async function leerBoxesPine(evaluar: (expr: string, awaitPromise?: boolean) => Promise<unknown>, filtroEstudio?: string, verbose?: boolean): Promise<unknown> {
  const filtroSeguro = JSON.stringify(filtroEstudio || '');
  return evaluar(`(function(){
    var chart = window.TradingViewApi._activeChartWidgetWV.value()._chartWidget;
    var model = chart.model();
    var sources = model.model().dataSources();
    var results = [];
    var filter = ${filtroSeguro};
    for (var si = 0; si < sources.length; si++) {
      var s = sources[si];
      if (!s.metaInfo) continue;
      try {
        var meta = s.metaInfo();
        var name = meta.description || meta.shortDescription || '';
        if (!name) continue;
        if (filter && name.indexOf(filter) === -1) continue;
        var g = s._graphics;
        if (!g || !g._primitivesCollection) continue;
        var pc = g._primitivesCollection;
        var items = [];
        try {
          var outer = pc.dwgboxes;
          if (outer) {
            var inner = outer.get('boxes');
            if (inner) {
              var coll = inner.get(false);
              if (coll && coll._primitivesDataById && coll._primitivesDataById.size > 0) {
                coll._primitivesDataById.forEach(function(v, id) { items.push({id: id, raw: v}); });
              }
            }
          }
        } catch(e) {}
        if (items.length > 0) results.push({name: name, count: items.length, items: items});
      } catch(e) {}
    }
    
    var verbose = ${verbose ? 'true' : 'false'};
    var roundPrice = function(v) { return v == null ? null : Math.round(v * 1e8) / 1e8; };
    return results.map(function(s) {
      var zones = [];
      var seen = {};
      var allBoxes = [];
      for (var i = 0; i < s.items.length; i++) {
        var item = s.items[i];
        var v = item.raw;
        var high = (v.y1 != null && v.y2 != null) ? roundPrice(Math.max(v.y1, v.y2)) : null;
        var low = (v.y1 != null && v.y2 != null) ? roundPrice(Math.min(v.y1, v.y2)) : null;
        if (verbose) allBoxes.push({ id: item.id, high: high, low: low, x1: v.x1, x2: v.x2, borderColor: v.c, bgColor: v.bc });
        if (high != null && low != null) {
          var key = high + ':' + low;
          if (!seen[key]) { zones.push({ high: high, low: low }); seen[key] = true; }
        }
      }
      zones.sort(function(a, b) { return b.high - a.high; });
      var res = { name: s.name, total_boxes: s.count, zones: zones };
      if (verbose) res.all_boxes = allBoxes;
      return res;
    });
  })()`);
}
