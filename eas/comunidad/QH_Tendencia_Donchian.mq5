//+------------------------------------------------------------------+
//| QH_Tendencia_Donchian.mq5
//| Quantum Asistente Trader - estrategia de la comunidad, NO es consejo
//| financiero. Probalo primero en el probador y en una cuenta demo.
//|
//| Origen: seguimiento de tendencia por ruptura de canal de Donchian,
//| en la forma del "Sistema 2" de las reglas Turtle (publicas desde 2003).
//| La evidencia de fondo es el momentum de series temporales
//| (Moskowitz, Ooi y Pedersen 2012; Hurst, Ooi y Pedersen 2017), que
//| incluye divisas. Es la familia con mas historia real detras (CTAs).
//|   - Entrada larga: cierre por encima del maximo de las 55 velas previas.
//|   - Entrada corta: cierre por debajo del minimo de las 55 velas previas.
//|   - Salida: cierre que rompe el canal opuesto de 20 velas.
//|   - Stop: 2N desde la entrada, con N = ATR(20).
//|   - Tamano: se arriesga InpRiesgoPct del capital hasta el stop.
//|
//| Diferencias con las reglas Turtle, a proposito:
//|   - Se confirma con el cierre de la vela, no al tocar el nivel intradia.
//|   - Sin piramidacion (Turtle sumaba unidades cada 0.5N).
//|   - Un solo simbolo por EA: para cartera, se pone uno por grafico
//|     con distinto InpMagic. El riesgo total lo controla quien orquesta.
//|
//| Instrumentos pensados: EURUSD, GBPUSD, USDJPY, AUDUSD, USDCAD, USDCHF
//| en D1. Espera pocas operaciones, muchas perdedoras chicas y rachas
//| planas largas: es el perfil normal de esta familia, no un error.
//+------------------------------------------------------------------+
#property copyright "QuantumHive"
#property version   "1.00"
#property description "Ruptura de Donchian 55/20 con stop 2N, D1."

#include <Trade/Trade.mqh>

input ENUM_TIMEFRAMES InpTemporalidad = PERIOD_D1;
input int    InpCanalEntrada = 55;
input int    InpCanalSalida  = 20;
input int    InpPeriodoN     = 20;    // ATR para N
input double InpStopN        = 2.0;
input double InpRiesgoPct    = 0.5;
input bool   InpPermitirCompras = true;
input bool   InpPermitirVentas  = true;
input long   InpMagic        = 26121902;
input bool   InpSoloDemo     = true;  // se niega a operar en cuenta real

CTrade   trade;
datetime ultimaVela = 0;
int hATR = INVALID_HANDLE;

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
      return(0.0);
   return(MathMin(lote, maximo));
}

double LotePorRiesgo(double distanciaPrecio)
{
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

// Maximo y minimo de `cuantas` velas cerradas, empezando en la vela 2
// (la 1 es la que se compara contra el canal).
bool Canal(int cuantas, double &maximo, double &minimo)
{
   int iMax = iHighest(_Symbol, InpTemporalidad, MODE_HIGH, cuantas, 2);
   int iMin = iLowest(_Symbol, InpTemporalidad, MODE_LOW, cuantas, 2);
   if(iMax < 0 || iMin < 0)
      return(false);
   maximo = iHigh(_Symbol, InpTemporalidad, iMax);
   minimo = iLow(_Symbol, InpTemporalidad, iMin);
   return(maximo > 0.0 && minimo > 0.0);
}

void OnTick()
{
   datetime vela = iTime(_Symbol, InpTemporalidad, 0);
   if(vela == 0 || vela == ultimaVela)
      return;
   if(!CuentaPermitida())
      return;
   if(Bars(_Symbol, InpTemporalidad) < InpCanalEntrada + InpPeriodoN + 5)
      return;

   double maxEntrada, minEntrada, maxSalida, minSalida;
   if(!Canal(InpCanalEntrada, maxEntrada, minEntrada) || !Canal(InpCanalSalida, maxSalida, minSalida))
      return;
   double nBuf[];
   if(CopyBuffer(hATR, 0, 1, 1, nBuf) != 1)
      return;
   double n = nBuf[0];
   double cierre = iClose(_Symbol, InpTemporalidad, 1);
   if(cierre <= 0.0 || n <= 0.0)
      return;
   ultimaVela = vela;

   ulong ticket = MiPosicion();
   if(ticket != 0)
   {
      if(!PositionSelectByTicket(ticket))
         return;
      long tipo = PositionGetInteger(POSITION_TYPE);
      bool salir = (tipo == POSITION_TYPE_BUY && cierre < minSalida) ||
                   (tipo == POSITION_TYPE_SELL && cierre > maxSalida);
      if(salir && !trade.PositionClose(ticket))
         PrintFormat("Donchian: no pude cerrar %I64u: %u %s", ticket,
                     trade.ResultRetcode(), trade.ResultRetcodeDescription());
      return;
   }

   double distancia = InpStopN * n;
   double lote = LotePorRiesgo(distancia);
   bool largo = InpPermitirCompras && cierre > maxEntrada;
   bool corto = InpPermitirVentas && cierre < minEntrada;
   if(!largo && !corto)
      return;
   if(lote <= 0.0)
   {
      PrintFormat("Donchian: el lote por riesgo queda bajo el minimo (riesgo %.2f%%, N %.5f). No se opera.",
                  InpRiesgoPct, n);
      return;
   }
   if(largo)
   {
      double ask = SymbolInfoDouble(_Symbol, SYMBOL_ASK);
      if(!trade.Buy(lote, _Symbol, 0.0, NormalizeDouble(ask - distancia, _Digits), 0.0, "Donchian 55"))
         PrintFormat("Donchian: compra rechazada: %u %s", trade.ResultRetcode(), trade.ResultRetcodeDescription());
   }
   else
   {
      double bid = SymbolInfoDouble(_Symbol, SYMBOL_BID);
      if(!trade.Sell(lote, _Symbol, 0.0, NormalizeDouble(bid + distancia, _Digits), 0.0, "Donchian 55"))
         PrintFormat("Donchian: venta rechazada: %u %s", trade.ResultRetcode(), trade.ResultRetcodeDescription());
   }
}

int OnInit()
{
   if(!CuentaPermitida())
   {
      Print("Donchian: cuenta real y InpSoloDemo = true. El EA no opera.");
      return(INIT_FAILED);
   }
   if(InpCanalSalida >= InpCanalEntrada)
   {
      Print("Donchian: el canal de salida tiene que ser mas corto que el de entrada.");
      return(INIT_PARAMETERS_INCORRECT);
   }
   trade.SetExpertMagicNumber(InpMagic);
   hATR = iATR(_Symbol, InpTemporalidad, InpPeriodoN);
   if(hATR == INVALID_HANDLE)
   {
      PrintFormat("Donchian: no pude crear el ATR (error %d).", GetLastError());
      return(INIT_FAILED);
   }
   return(INIT_SUCCEEDED);
}

void OnDeinit(const int reason)
{
   if(hATR != INVALID_HANDLE)
      IndicatorRelease(hATR);
}
