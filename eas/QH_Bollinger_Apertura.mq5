//+------------------------------------------------------------------+
//| QH_Bollinger_Apertura.mq5
//| Quantum Asistente Trader - estrategia de Sergio. NO es consejo
//| financiero. Probalo primero en el probador y en una cuenta demo.
//|
//| Reglas de Sergio (llamada del 19/12/2026):
//|   - Bandas de Bollinger de 30 periodos, desviacion 3 (confirmado).
//|   - En la apertura, mirar si una vela deja una mecha fuera de la banda:
//|     su maximo por encima de la superior o su minimo por debajo de la
//|     inferior.
//|   - Bandas planas = lateral: se opera de la banda para adentro (mecha
//|     arriba: venta; mecha abajo: compra).
//|   - Bandas que se expanden = ruptura: se opera a favor de la banda
//|     (mecha arriba: compra; mecha abajo: venta).
//|   Todo con datos de MT5, sin vision.
//|
//| Los inputs marcados [A CONFIRMAR] no los definio Sergio: tienen un valor
//| por defecto para poder probar, no son parte de la estrategia.
//+------------------------------------------------------------------+
#property copyright "QuantumHive"
#property version   "1.00"
#property description "Bollinger 30/3 en la apertura de NY: lateral hacia adentro, expansion a favor."

#include <Trade/Trade.mqh>

input int             InpPeriodoBB       = 30;        // confirmado
input double          InpDesvioBB        = 3.0;       // confirmado
input ENUM_TIMEFRAMES InpTemporalidad    = PERIOD_M5; // [A CONFIRMAR]
input int             InpAperturaHora    = 16;        // [A CONFIRMAR] hora del SERVIDOR de la apertura de NY (16:30 = 9:30 NY con GMT+2/+3)
input int             InpAperturaMinuto  = 30;
input int             InpVentanaMinutos  = 30;        // [A CONFIRMAR] cuanto despues de la apertura se busca la mecha
input int             InpVelasAncho      = 20;        // [A CONFIRMAR] media del ancho de bandas contra la que se compara
input double          InpFactorExpansion = 1.2;       // [A CONFIRMAR] ancho / su media >= esto = expansion; menos = lateral
input double          InpStopATR         = 1.0;       // [A CONFIRMAR] stop en ATR(14) de la temporalidad
input double          InpObjetivoATR     = 1.5;       // [A CONFIRMAR] objetivo en ATR(14); 0 = sin objetivo
input int             InpMaxOperacionesDia = 1;       // [A CONFIRMAR]
input int             InpDuracionMinutos = 390;       // sesion regular de NY
input bool            InpCerrarFinSesion = true;      // [A CONFIRMAR] intradia: nada abierto al cierre
input double          InpRiesgoPct       = 0.5;       // [A CONFIRMAR]
input int             InpSpreadMaxPuntos = 0;         // [A CONFIRMAR] 0 = sin filtro
input long            InpMagic           = 26121910;
input bool            InpSoloDemo        = true;      // se niega a operar en cuenta real

CTrade   trade;
datetime ultimaVela = 0;
datetime diaContado = 0;
int      operacionesHoy = 0;
int hBB = INVALID_HANDLE, hATR = INVALID_HANDLE;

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
   return(NormalizarLote(AccountInfoDouble(ACCOUNT_EQUITY) * InpRiesgoPct / 100.0 / perdidaPorLote));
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

datetime Medianoche(datetime t)
{
   MqlDateTime s;
   TimeToStruct(t, s);
   s.hour = 0;
   s.min = 0;
   s.sec = 0;
   return(StructToTime(s));
}

void OnTick()
{
   if(!CuentaPermitida())
      return;
   datetime ahora = TimeCurrent();
   datetime hoy = Medianoche(ahora);
   datetime apertura = hoy + InpAperturaHora * 3600 + InpAperturaMinuto * 60;
   datetime finSesion = apertura + InpDuracionMinutos * 60;
   if(diaContado != hoy)
   {
      diaContado = hoy;
      operacionesHoy = 0;
   }

   ulong ticket = MiPosicion();
   if(ticket != 0 && InpCerrarFinSesion && (ahora >= finSesion - 5 * 60 || ahora < apertura))
   {
      if(!trade.PositionClose(ticket))
         PrintFormat("BollApertura: no pude cerrar %I64u: %u %s", ticket,
                     trade.ResultRetcode(), trade.ResultRetcodeDescription());
      return;
   }

   datetime vela = iTime(_Symbol, InpTemporalidad, 0);
   if(vela == 0 || vela == ultimaVela)
      return;
   // Solo velas cerradas que empezaron dentro de la ventana de la apertura.
   datetime inicioCerrada = iTime(_Symbol, InpTemporalidad, 1);
   if(inicioCerrada < apertura || inicioCerrada >= apertura + InpVentanaMinutos * 60)
   {
      ultimaVela = vela;
      return;
   }
   if(ticket != 0 || operacionesHoy >= InpMaxOperacionesDia)
   {
      ultimaVela = vela;
      return;
   }

   // Buffers de iBands: 0 = media, 1 = superior, 2 = inferior.
   int n = InpVelasAncho + 1;
   double medio[], sup[], inf[], atr[];
   if(CopyBuffer(hBB, 0, 1, n, medio) != n || CopyBuffer(hBB, 1, 1, n, sup) != n ||
      CopyBuffer(hBB, 2, 1, n, inf) != n || CopyBuffer(hATR, 0, 1, 1, atr) != 1)
      return;   // sin datos todavia: se reintenta en el proximo tick
   ultimaVela = vela;
   ArraySetAsSeries(medio, true);
   ArraySetAsSeries(sup, true);
   ArraySetAsSeries(inf, true);

   double ancho = (sup[0] - inf[0]) / medio[0];
   double suma = 0.0;
   for(int i = 1; i <= InpVelasAncho; i++)
      suma += (sup[i] - inf[i]) / medio[i];
   double anchoMedio = suma / InpVelasAncho;
   if(anchoMedio <= 0.0)
      return;
   bool expansion = ancho / anchoMedio >= InpFactorExpansion;

   double maximo = iHigh(_Symbol, InpTemporalidad, 1);
   double minimo = iLow(_Symbol, InpTemporalidad, 1);
   bool mechaArriba = maximo > sup[0];
   bool mechaAbajo  = minimo < inf[0];
   if(mechaArriba == mechaAbajo)
      return;   // ninguna mecha afuera, o las dos (vela ambigua): no se opera

   // Lateral: hacia adentro. Expansion: a favor de la banda tocada.
   bool compra = expansion ? mechaArriba : mechaAbajo;

   long spread = SymbolInfoInteger(_Symbol, SYMBOL_SPREAD);
   if(InpSpreadMaxPuntos > 0 && spread > InpSpreadMaxPuntos)
   {
      PrintFormat("BollApertura: spread %d > maximo %d. No se entra.", spread, InpSpreadMaxPuntos);
      return;
   }
   double precio = compra ? SymbolInfoDouble(_Symbol, SYMBOL_ASK) : SymbolInfoDouble(_Symbol, SYMBOL_BID);
   double distStop = InpStopATR * atr[0];
   double lote = LotePorRiesgo(distStop);
   if(lote <= 0.0)
   {
      PrintFormat("BollApertura: el lote por riesgo queda bajo el minimo (riesgo %.2f%%). No se opera.", InpRiesgoPct);
      return;
   }
   double sl = compra ? precio - distStop : precio + distStop;
   double tp = 0.0;
   if(InpObjetivoATR > 0.0)
      tp = compra ? precio + InpObjetivoATR * atr[0] : precio - InpObjetivoATR * atr[0];
   string motivo = StringFormat("%s, mecha %s", expansion ? "expansion" : "lateral", mechaArriba ? "arriba" : "abajo");
   bool ok = compra
             ? trade.Buy(lote, _Symbol, 0.0, NormalizeDouble(sl, _Digits), tp > 0 ? NormalizeDouble(tp, _Digits) : 0.0, motivo)
             : trade.Sell(lote, _Symbol, 0.0, NormalizeDouble(sl, _Digits), tp > 0 ? NormalizeDouble(tp, _Digits) : 0.0, motivo);
   if(ok)
      operacionesHoy++;
   else
      PrintFormat("BollApertura: orden rechazada (%s): %u %s", motivo, trade.ResultRetcode(), trade.ResultRetcodeDescription());
}

int OnInit()
{
   if(!CuentaPermitida())
   {
      Print("BollApertura: cuenta real y InpSoloDemo = true. El EA no opera.");
      return(INIT_FAILED);
   }
   if(InpVelasAncho < 2 || InpAperturaHora * 60 + InpAperturaMinuto + InpDuracionMinutos >= 24 * 60)
   {
      Print("BollApertura: parametros invalidos (InpVelasAncho < 2 o sesion pasada de medianoche).");
      return(INIT_PARAMETERS_INCORRECT);
   }
   trade.SetExpertMagicNumber(InpMagic);
   hBB  = iBands(_Symbol, InpTemporalidad, InpPeriodoBB, 0, InpDesvioBB, PRICE_CLOSE);
   hATR = iATR(_Symbol, InpTemporalidad, 14);
   if(hBB == INVALID_HANDLE || hATR == INVALID_HANDLE)
   {
      PrintFormat("BollApertura: no pude crear los indicadores (error %d).", GetLastError());
      return(INIT_FAILED);
   }
   return(INIT_SUCCEEDED);
}

void OnDeinit(const int reason)
{
   if(hBB != INVALID_HANDLE)  IndicatorRelease(hBB);
   if(hATR != INVALID_HANDLE) IndicatorRelease(hATR);
}
