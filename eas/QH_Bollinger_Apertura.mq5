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
//|   - Multi-temporalidad (agregado en la misma llamada): el mismo patron
//|     (mecha fuera de la banda que rechaza la banda) en M1, M5, M15 y H1.
//|     Cuantas mas temporalidades coinciden, mas probabilidad, y pesan mas
//|     las mas altas. Banda expandida: a favor; contraida: en contra.
//|   Todo con datos de MT5, sin vision.
//|
//| "Rechaza la banda" se toma como: la mecha sale y la vela cierra adentro
//| de la banda (InpExigirRechazo). Es una lectura de sus palabras: a confirmar.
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
input ENUM_TIMEFRAMES InpTemporalidad    = PERIOD_M5; // [A CONFIRMAR] la del ATR del stop/objetivo y del filtro de volatilidad
input bool            InpExigirRechazo   = true;      // [A CONFIRMAR] la vela tiene que cerrar adentro de la banda
input int             InpPesoM1          = 1;         // [A CONFIRMAR] pesos: 0 = no se mira esa temporalidad
input int             InpPesoM5          = 2;
input int             InpPesoM15         = 3;
input int             InpPesoH1          = 4;
input int             InpMinTemporalidades = 2;       // [A CONFIRMAR] cuantas tienen que coincidir
input int             InpPuntajeMinimo   = 0;         // [A CONFIRMAR] suma de pesos minima; 0 = solo cuenta temporalidades
input bool            InpCancelarSiHayContra = true;  // [A CONFIRMAR] si alguna temporalidad apunta al reves, no se opera
input int             InpATRMinPuntos    = 0;         // [A CONFIRMAR] filtro de volatilidad: 0 = sin minimo
input int             InpATRMaxPuntos    = 0;         // [A CONFIRMAR] 0 = sin maximo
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
int hATR = INVALID_HANDLE;
ENUM_TIMEFRAMES TFS[4] = {PERIOD_M1, PERIOD_M5, PERIOD_M15, PERIOD_H1};
string          NOMBRES[4] = {"M1", "M5", "M15", "H1"};
int             hBB[4] = {INVALID_HANDLE, INVALID_HANDLE, INVALID_HANDLE, INVALID_HANDLE};
int             PESOS[4];

// Patron en la ultima vela cerrada de una temporalidad.
// Devuelve +1 (compra), -1 (venta) o 0 (sin patron); falso si faltan datos.
bool Evaluar(int k, int &direccion, bool &expansion)
{
   direccion = 0;
   expansion = false;
   int n = InpVelasAncho + 1;
   double medio[], sup[], inf[];
   if(CopyBuffer(hBB[k], 0, 1, n, medio) != n || CopyBuffer(hBB[k], 1, 1, n, sup) != n ||
      CopyBuffer(hBB[k], 2, 1, n, inf) != n)
      return(false);
   ArraySetAsSeries(medio, true);
   ArraySetAsSeries(sup, true);
   ArraySetAsSeries(inf, true);
   double suma = 0.0;
   for(int i = 1; i <= InpVelasAncho; i++)
      suma += (sup[i] - inf[i]) / medio[i];
   double anchoMedio = suma / InpVelasAncho;
   if(anchoMedio <= 0.0 || medio[0] <= 0.0)
      return(false);
   expansion = ((sup[0] - inf[0]) / medio[0]) / anchoMedio >= InpFactorExpansion;

   double maximo = iHigh(_Symbol, TFS[k], 1);
   double minimo = iLow(_Symbol, TFS[k], 1);
   double cierre = iClose(_Symbol, TFS[k], 1);
   if(maximo <= 0.0 || minimo <= 0.0 || cierre <= 0.0)
      return(false);
   bool arriba = maximo > sup[0] && (!InpExigirRechazo || cierre <= sup[0]);
   bool abajo  = minimo < inf[0] && (!InpExigirRechazo || cierre >= inf[0]);
   if(arriba == abajo)
      return(true);   // ninguna mecha afuera, o las dos: sin patron
   // Contraida (lateral): en contra de la mecha, hacia adentro. Expandida: a favor.
   if(expansion)
      direccion = arriba ? 1 : -1;
   else
      direccion = arriba ? -1 : 1;
   return(true);
}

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

   // Se evalua en cada vela M1 nueva: las temporalidades mas altas se leen
   // en su ultima vela cerrada.
   datetime vela = iTime(_Symbol, PERIOD_M1, 0);
   if(vela == 0 || vela == ultimaVela)
      return;
   // Solo dentro de la ventana de la apertura.
   datetime inicioCerrada = iTime(_Symbol, PERIOD_M1, 1);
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

   double atr[];
   if(CopyBuffer(hATR, 0, 1, 1, atr) != 1)
      return;
   int puntos[2] = {0, 0}, cuantas[2] = {0, 0};   // [0] compra, [1] venta
   string detalle = "";
   for(int k = 0; k < 4; k++)
   {
      if(PESOS[k] <= 0)
         continue;
      int dir;
      bool expandida;
      if(!Evaluar(k, dir, expandida))
         return;   // sin datos de alguna temporalidad: se reintenta
      if(dir == 0)
         continue;
      int lado = dir > 0 ? 0 : 1;
      puntos[lado] += PESOS[k];
      cuantas[lado]++;
      detalle += StringFormat(" %s:%s(%s)", NOMBRES[k], dir > 0 ? "compra" : "venta", expandida ? "expansion" : "lateral");
   }
   ultimaVela = vela;
   int lado = puntos[0] >= puntos[1] ? 0 : 1;
   int contra = 1 - lado;
   if(cuantas[lado] < InpMinTemporalidades || puntos[lado] < InpPuntajeMinimo || puntos[lado] == 0)
      return;
   if(InpCancelarSiHayContra && cuantas[contra] > 0)
   {
      PrintFormat("BollApertura: temporalidades en contra, no se opera:%s", detalle);
      return;
   }
   double atrPuntos = atr[0] / _Point;
   if((InpATRMinPuntos > 0 && atrPuntos < InpATRMinPuntos) || (InpATRMaxPuntos > 0 && atrPuntos > InpATRMaxPuntos))
   {
      PrintFormat("BollApertura: ATR %.0f puntos fuera del filtro [%d, %d]. No se opera.", atrPuntos, InpATRMinPuntos, InpATRMaxPuntos);
      return;
   }
   bool compra = lado == 0;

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
   string motivo = StringFormat("BB %d/%d pts", cuantas[lado], puntos[lado]);
   PrintFormat("BollApertura: %s %s, puntaje %d:%s", compra ? "compra" : "venta", _Symbol, puntos[lado], detalle);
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
   PESOS[0] = InpPesoM1;
   PESOS[1] = InpPesoM5;
   PESOS[2] = InpPesoM15;
   PESOS[3] = InpPesoH1;
   for(int k = 0; k < 4; k++)
   {
      if(PESOS[k] <= 0)
         continue;
      hBB[k] = iBands(_Symbol, TFS[k], InpPeriodoBB, 0, InpDesvioBB, PRICE_CLOSE);
      if(hBB[k] == INVALID_HANDLE)
      {
         PrintFormat("BollApertura: no pude crear las bandas de %s (error %d).", NOMBRES[k], GetLastError());
         return(INIT_FAILED);
      }
   }
   hATR = iATR(_Symbol, InpTemporalidad, 14);
   if(hATR == INVALID_HANDLE)
   {
      PrintFormat("BollApertura: no pude crear el ATR (error %d).", GetLastError());
      return(INIT_FAILED);
   }
   return(INIT_SUCCEEDED);
}

void OnDeinit(const int reason)
{
   for(int k = 0; k < 4; k++)
      if(hBB[k] != INVALID_HANDLE)
         IndicatorRelease(hBB[k]);
   if(hATR != INVALID_HANDLE) IndicatorRelease(hATR);
}
