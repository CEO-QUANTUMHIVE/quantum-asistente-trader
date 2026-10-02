export type EvaluarStrategyTester = (expresion: string, awaitPromise?: boolean) => Promise<unknown>;
export type EsperarStrategyTester = (milisegundos: number) => Promise<void>;

const esperarReal: EsperarStrategyTester = (milisegundos) => new Promise((resolver) => setTimeout(resolver, milisegundos));

const ENCONTRAR_ESTRATEGIA = `
  function reportOf(s){try{var rd=s.reportData();return rd&&typeof rd.value==='function'?rd.value():rd;}catch(e){return null;}}
  function findStrategies(){
    var chart=window.TradingViewApi._activeChartWidgetWV.value()._chartWidget;
    var sources=chart.model().model().dataSources(),out=[];
    for(var i=0;i<sources.length;i++){
      var s=sources[i],mi=null;try{mi=s.metaInfo?s.metaInfo():null;}catch(e){}
      var isStrategy=mi&&(mi.isTVScriptStrategy||mi.is_strategy);
      if((isStrategy||typeof s.reportData==='function')&&typeof s.reportData==='function')out.push({s:s,name:mi?mi.description:null});
    }
    return out;
  }
  function findStrategy(){
    var all=findStrategies();
    for(var i=0;i<all.length;i++){var rd=reportOf(all[i].s);if(rd&&rd.performance)return {strat:all[i].s,report:rd,name:all[i].name};}
    return all.length?{strat:all[0].s,report:null,name:all[0].name}:null;
  }
  function unhideStrategies(){
    var changed=[],all=findStrategies();
    for(var i=0;i<all.length;i++){try{var p=all[i].s.properties().visible;if(p.value()===false){p.setValue(true);changed.push(all[i].name||'strategy');}}catch(e){}}
    return changed;
  }
`;

async function asegurarListo(
  evaluar: EvaluarStrategyTester,
  esperar: EsperarStrategyTester,
  maxWaitMs = 6000,
): Promise<{ status: string; unhidden: string[] }> {
  const unhidden = await evaluar(`(function(){${ENCONTRAR_ESTRATEGIA}
    var bwb=window.TradingView&&window.TradingView.bottomWidgetBar;
    if(bwb&&typeof bwb.showWidget==='function')bwb.showWidget('backtesting');
    return unhideStrategies();
  })()` ) as string[] | undefined;
  const intentos = Math.max(1, Math.ceil(maxWaitMs / 500));
  let status = 'timeout';
  for (let intento = 0; intento < intentos; intento += 1) {
    status = String(await evaluar(`(function(){${ENCONTRAR_ESTRATEGIA}var f=findStrategy();return !f?'no-strategy':(f.report&&f.report.performance?'ready':'pending');})()`));
    if (status === 'ready' || status === 'no-strategy') break;
    await esperar(500);
  }
  return { status, unhidden: unhidden ?? [] };
}

export async function resultadosEstrategia(
  evaluar: EvaluarStrategyTester,
  esperar: EsperarStrategyTester = esperarReal,
): Promise<unknown> {
  const ready = await asegurarListo(evaluar, esperar);
  const result = await evaluar(`(function(){${ENCONTRAR_ESTRATEGIA}
    try{
      var found=findStrategy();
      if(!found)return {metrics:{},source:'internal_api',error:'No strategy found on chart'};
      var rd=found.report;if(!rd||!rd.performance)return {metrics:{},source:'internal_api',error:'Strategy report not computed'};
      var p=rd.performance,all=p.all||{};
      var raw={net_profit:all.netProfit,net_profit_percent:all.netProfitPercent,gross_profit:all.grossProfit,gross_loss:all.grossLoss,profit_factor:all.profitFactor,max_drawdown:p.maxStrategyDrawDown,max_drawdown_percent:p.maxStrategyDrawDownPercent,total_trades:(all.numberOfWiningTrades||0)+(all.numberOfLosingTrades||0),winning_trades:all.numberOfWiningTrades,losing_trades:all.numberOfLosingTrades,percent_profitable:all.percentProfitable,avg_trade:all.avgTrade,largest_win:all.largestWinTrade,largest_loss:all.largestLosTrade,commission_paid:all.commissionPaid,sharpe_ratio:p.sharpeRatio,sortino_ratio:p.sortinoRatio,buy_hold_return:p.buyHoldReturn,open_pl:p.openPL};
      var clean={};for(var k in raw)if(raw[k]!==null&&raw[k]!==undefined)clean[k]=raw[k];
      return {metrics:clean,currency:rd.currency||null,strategy:found.name,source:'internal_api'};
    }catch(e){return {metrics:{},source:'internal_api',error:e.message};}
  })()` ) as { metrics?: Record<string, unknown>; strategy?: string; currency?: string; source?: string; error?: string };
  const count = Object.keys(result.metrics ?? {}).length;
  return { success: count > 0, ready: ready.status, metric_count: count, strategy: result.strategy, currency: result.currency, source: result.source, metrics: result.metrics ?? {}, unhidden_strategies: ready.unhidden, error: result.error };
}

export async function operacionesEstrategia(
  evaluar: EvaluarStrategyTester,
  maxTrades = 20,
  esperar: EsperarStrategyTester = esperarReal,
): Promise<unknown> {
  const limite = Math.min(Math.max(Math.trunc(maxTrades), 1), 100);
  const ready = await asegurarListo(evaluar, esperar);
  const result = await evaluar(`(function(){${ENCONTRAR_ESTRATEGIA}
    try{var found=findStrategy();if(!found)return {trades:[],source:'internal_api',error:'No strategy found on chart'};
      var orders=found.strat.ordersData();if(orders&&typeof orders.value==='function')orders=orders.value();
      if(!Array.isArray(orders))return {trades:[],source:'internal_api',error:'Strategy orders not computed'};
      var start=Math.max(0,orders.length-${limite}),out=[];
      for(var i=start;i<orders.length;i++){var o=orders[i];if(o&&typeof o==='object')out.push({id:o.id,type:o.tp,side:o.b?'buy':'sell',entry:o.e,price:o.p,qty:o.q,time_index:o.tm});}
      return {trades:out,total_orders:orders.length,source:'internal_api'};
    }catch(e){return {trades:[],source:'internal_api',error:e.message};}
  })()` ) as { trades?: unknown[]; total_orders?: number; source?: string; error?: string };
  return { success: !result.error, ready: ready.status, trade_count: result.trades?.length ?? 0, total_orders: result.total_orders ?? 0, source: result.source, trades: result.trades ?? [], unhidden_strategies: ready.unhidden, error: result.error };
}
