//+------------------------------------------------------------------+
//| QH_RSI2_Indices.mq5
//| Quantum Asistente Trader - estrategia de la comunidad, NO es consejo
//| financiero. Probalo primero en el probador y en una cuenta demo.
//|
//| Origen: RSI(2) de Larry Connors y Cesar Alvarez ("Short Term Trading
//| Strategies That Work", 2008). Reglas publicas, sin codigo propietario.
//|   - Filtro de tendencia: cierre por encima de la SMA(200) diaria.
//|   - Entrada: RSI(2) diario por debajo de 10 (Connors usaba 5 a 10).
//|   - Salida: primer cierre por encima de la SMA(5) diaria.
//|   - Solo compras. Connors no usaba stop.
//|
//| Diferencias con el original, a proposito:
//|   - Connors compra al cierre; aca se compra al abrir la vela siguiente
//|     (un EA ve el cierre recien cuando abre la vela nueva).
//|   - Salida por tiempo a los InpMaxDias (lo usan varias replicas).
//|   - Stop de emergencia en InpStopATR x ATR(14). Ponelo en 0 para
//|     replicar el original sin stop (no recomendado en CFD apalancado).
//|
//| Instrumentos pensados: US30, US500, US100, GER40 (CFD de indice), D1.
//| Ojo con el swap: los CFD de indice cobran financiacion por noche y
//| muchos backtests la omiten.
//+------------------------------------------------------------------+
#property copyright "QuantumHive"
#property version   "1.00"
#property description "RSI(2) de Connors en indices, solo compras, D1."

#include <Trade/Trade.mqh>

input ENUM_TIMEFRAMES InpTemporalidad = PERIOD_D1;
input int    InpPeriodoRSI   = 2;
input double InpUmbralRSI    = 10.0;
input int    InpSMATendencia = 200;
input int    InpSMASalida    = 5;
input int    InpMaxDias      = 10;    // 0 = sin salida por tiempo
input double InpStopATR      = 3.0;   // 0 = sin stop (como Connors)
input int    InpPeriodoATR   = 14;
input double InpRiesgoPct    = 0.5;   // % del capital que se pierde si toca el stop
input double InpLoteFijo     = 0.0;   // >0 usa este lote (obligatorio si InpStopATR = 0)
input long   InpMagic        = 26121901;
input bool   InpSoloDemo     = true;  // se niega a operar en cuenta real

CTrade   trade;
datetime ultimaVela = 0;
int hRSI = INVALID_HANDLE, hTendencia = INVALID_HANDLE, hSalida = INVALID_HANDLE, hATR = INVALID_HANDLE;

bool CuentaPermitida()
{
   if(MQLInfoInteger(MQL_TESTER))
      return(true);
   if(!InpSoloDemo)
      return(true);
   return(AccountInfoInteger(ACCOUNT_TRADE_MODE) == ACCOUNT_TRADE_MODE_DEMO);
}

double NormalizarLote(double lote)
{
   double minimo = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MIN);
   double maximo = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_MAX);
   double paso   = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_STEP);
   if(paso <= 0.0)
      paso = minimo;
   lote = MathFloor(lote / paso) * paso;
   if(lote < minimo)
      return(0.0);   // no se fuerza el minimo: arriesgaria mas de lo pedido
   return(MathMin(lote, maximo));
}

double LotePorRiesgo(double distanciaPrecio)
{
   if(InpLoteFijo > 0.0)
      return(NormalizarLote(InpLoteFijo));
   double valorTick  = SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_VALUE_LOSS);
   double tamanoTick = SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_SIZE);
   if(valorTick <= 0.0 || tamanoTick <= 0.0 || distanciaPrecio <= 0.0)
      return(0.0);
   double perdidaPorLote = distanciaPrecio / tamanoTick * valorTick;
   double riesgo = AccountInfoDouble(ACCOUNT_EQUITY) * InpRiesgoPct / 100.0;
   return(NormalizarLote(riesgo / perdidaPorLote));
}

ulong MiPosicion()
{
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0)
         continue;
      if(PositionGetString(POSITION_SYMBOL) == _Symbol &&
         PositionGetInteger(POSITION_MAGIC) == InpMagic)
         return(ticket);
   }
   return(0);
}

bool Leer(int handle, int shift, double &valor)
{
   double buf[];
   if(CopyBuffer(handle, 0, shift, 1, buf) != 1)
      return(false);
   valor = buf[0];
   return(true);
}

void OnTick()
{
   datetime vela = iTime(_Symbol, InpTemporalidad, 0);
   if(vela == 0 || vela == ultimaVela)
      return;
   if(!CuentaPermitida())
      return;

   double rsi, smaTendencia, smaSalida, atr;
   if(!Leer(hRSI, 1, rsi) || !Leer(hTendencia, 1, smaTendencia) ||
      !Leer(hSalida, 1, smaSalida) || !Leer(hATR, 1, atr))
      return;   // indicadores sin datos todavia: se reintenta en el proximo tick
   double cierre = iClose(_Symbol, InpTemporalidad, 1);
   if(cierre <= 0.0)
      return;
   ultimaVela = vela;

   ulong ticket = MiPosicion();
   if(ticket != 0)
   {
      if(!PositionSelectByTicket(ticket))
         return;
      datetime abierta = (datetime)PositionGetInteger(POSITION_TIME);
      int dias = iBarShift(_Symbol, InpTemporalidad, abierta);
      bool porMedia  = cierre > smaSalida;
      bool porTiempo = InpMaxDias > 0 && dias >= InpMaxDias;
      if(porMedia || porTiempo)
      {
         if(!trade.PositionClose(ticket))
            PrintFormat("RSI2: no pude cerrar %I64u (%s): %u %s", ticket,
                        porMedia ? "cierre sobre SMA" : "tiempo",
                        trade.ResultRetcode(), trade.ResultRetcodeDescription());
      }
      return;
   }

   if(!(cierre > smaTendencia && rsi < InpUmbralRSI))
      return;

   double ask = SymbolInfoDouble(_Symbol, SYMBOL_ASK);
   double sl = 0.0;
   double lote;
   if(InpStopATR > 0.0)
   {
      double distancia = InpStopATR * atr;
      sl = NormalizeDouble(ask - distancia, _Digits);
      lote = LotePorRiesgo(distancia);
   }
   else
   {
      if(InpLoteFijo <= 0.0)
      {
         Print("RSI2: sin stop hace falta InpLoteFijo > 0; no se opera.");
         return;
      }
      lote = NormalizarLote(InpLoteFijo);
   }
   if(lote <= 0.0)
   {
      PrintFormat("RSI2: el lote por riesgo queda bajo el minimo del simbolo (riesgo %.2f%%, ATR %.5f). No se opera.",
                  InpRiesgoPct, atr);
      return;
   }
   if(!trade.Buy(lote, _Symbol, 0.0, sl, 0.0, "RSI2 Connors"))
      PrintFormat("RSI2: compra rechazada: %u %s", trade.ResultRetcode(), trade.ResultRetcodeDescription());
}

int OnInit()
{
   if(!CuentaPermitida())
   {
      Print("RSI2: cuenta real y InpSoloDemo = true. El EA no opera.");
      return(INIT_FAILED);
   }
   trade.SetExpertMagicNumber(InpMagic);
   hRSI       = iRSI(_Symbol, InpTemporalidad, InpPeriodoRSI, PRICE_CLOSE);
   hTendencia = iMA(_Symbol, InpTemporalidad, InpSMATendencia, 0, MODE_SMA, PRICE_CLOSE);
   hSalida    = iMA(_Symbol, InpTemporalidad, InpSMASalida, 0, MODE_SMA, PRICE_CLOSE);
   hATR       = iATR(_Symbol, InpTemporalidad, InpPeriodoATR);
   if(hRSI == INVALID_HANDLE || hTendencia == INVALID_HANDLE ||
      hSalida == INVALID_HANDLE || hATR == INVALID_HANDLE)
   {
      PrintFormat("RSI2: no pude crear los indicadores (error %d).", GetLastError());
      return(INIT_FAILED);
   }
   return(INIT_SUCCEEDED);
}

void OnDeinit(const int reason)
{
   if(hRSI != INVALID_HANDLE)       IndicatorRelease(hRSI);
   if(hTendencia != INVALID_HANDLE) IndicatorRelease(hTendencia);
   if(hSalida != INVALID_HANDLE)    IndicatorRelease(hSalida);
   if(hATR != INVALID_HANDLE)       IndicatorRelease(hATR);
}
