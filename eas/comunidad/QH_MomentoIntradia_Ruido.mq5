//+------------------------------------------------------------------+
//| QH_MomentoIntradia_Ruido.mq5
//| Quantum Asistente Trader - estrategia de la comunidad, NO es consejo
//| financiero. Probalo primero en el probador y en una cuenta demo.
//|
//| Origen: Zarattini, Aziz y Barbon, "Beat the Market: An Effective
//| Intraday Momentum Strategy for S&P500 ETF (SPY)", Swiss Finance
//| Institute WP 24-97 (2024, revisado 2025). 4to puesto Quantpedia 2025.
//| Las reglas de abajo salen de resumenes del paper y de sus slides; NO
//| pude abrir el PDF desde la nube: verificalas contra el paper.
//|   - "Zona de ruido": para cada hora del dia, sigma = promedio de los
//|     ultimos 14 dias de |cierre a esa hora / apertura del dia - 1|.
//|   - Banda superior = max(apertura, cierre de ayer) * (1 + sigma)
//|     Banda inferior = min(apertura, cierre de ayer) * (1 - sigma)
//|   - Se mira solo cada 30 minutos (velas M30 de la sesion).
//|   - Cierre por encima de la banda superior: compra. Por debajo de la
//|     inferior: venta.
//|   - Salida: largo si cierra bajo max(banda superior, VWAP); corto si
//|     cierra sobre min(banda inferior, VWAP). Todo cerrado al final.
//|   - Tamano: objetivo de volatilidad diaria (2%), tope de apalancamiento.
//|
//| Diferencias con el paper, a proposito:
//|   - Opera CFD de indice, no el ETF SPY. El VWAP usa volumen de ticks
//|     (un CFD no tiene volumen real): es una aproximacion.
//|   - Apalancamiento maximo 1 por defecto (el paper usaba hasta 4).
//|   - Stop de emergencia en el servidor, por si hay un hueco entre velas.
//|
//| HORARIO: la sesion se configura en hora del SERVIDOR del broker.
//| Con servidor GMT+2/+3 (lo mas comun), 16:30 = 9:30 de Nueva York.
//| Hay semanas de marzo y noviembre en que el cambio de hora de EE.UU.
//| y el del servidor no coinciden: esas semanas la sesion queda corrida
//| una hora. Revisalo antes de sacar conclusiones del probador.
//+------------------------------------------------------------------+
#property copyright "QuantumHive"
#property version   "1.00"
#property description "Momentum intradia por zona de ruido (Zarattini-Aziz-Barbon), M30."

#include <Trade/Trade.mqh>

input int    InpAperturaHora       = 16;   // hora del servidor = 9:30 NY
input int    InpAperturaMinuto     = 30;
input int    InpDuracionMinutos    = 390;  // 6.5 horas de sesion regular
input int    InpMinutosAntesCierre = 5;    // cierra todo este tiempo antes del final
input int    InpDiasRuido          = 14;
input int    InpDiasMinimosValidos = 10;
input double InpVolObjetivoDiaria  = 0.02; // 2% diario, como el paper
input double InpApalancamientoMax  = 1.0;  // el paper usaba 4
input double InpStopEmergenciaSigma = 2.0; // stop en el servidor, en sigmas mas alla de la banda
input bool   InpPermitirCompras    = true;
input bool   InpPermitirVentas     = true;
input int    InpSpreadMaxPuntos    = 0;    // 0 = sin filtro; ajustalo al spread normal del broker
input long   InpMagic              = 26121903;
input bool   InpSoloDemo           = true; // se niega a operar en cuenta real

const ENUM_TIMEFRAMES TF = PERIOD_M30;
const int SEGUNDOS_VELA = 1800;

CTrade   trade;
datetime ultimaVela = 0;
datetime ultimoAviso = 0;

bool CuentaPermitida()
{
   if(MQLInfoInteger(MQL_TESTER))
      return(true);
   if(!InpSoloDemo)
      return(true);
   return(AccountInfoInteger(ACCOUNT_TRADE_MODE) == ACCOUNT_TRADE_MODE_DEMO);
}

void Avisar(string texto)
{
   // un aviso por vela, para no llenar el diario
   datetime vela = iTime(_Symbol, TF, 0);
   if(vela == ultimoAviso)
      return;
   ultimoAviso = vela;
   Print("Ruido: ", texto);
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

datetime AperturaDe(datetime medianoche)
{
   return(medianoche + InpAperturaHora * 3600 + InpAperturaMinuto * 60);
}

// Vela M30 que empieza exactamente en `t`. Falso si no existe (feriado, hueco).
bool VelaEn(datetime t, double &apertura, double &cierre)
{
   int shift = iBarShift(_Symbol, TF, t, true);
   if(shift < 0)
      return(false);
   apertura = iOpen(_Symbol, TF, shift);
   cierre = iClose(_Symbol, TF, shift);
   return(apertura > 0.0 && cierre > 0.0);
}

// Volatilidad diaria: desvio de los retornos de cierre a cierre en D1.
double VolatilidadDiaria(int desde, int dias)
{
   double r[];
   ArrayResize(r, dias);
   int n = 0;
   for(int k = desde; k < desde + dias; k++)
   {
      double c0 = iClose(_Symbol, PERIOD_D1, k);
      double c1 = iClose(_Symbol, PERIOD_D1, k + 1);
      if(c0 <= 0.0 || c1 <= 0.0)
         continue;
      r[n++] = c0 / c1 - 1.0;
   }
   if(n < 2)
      return(0.0);
   double media = 0.0;
   for(int i = 0; i < n; i++)
      media += r[i];
   media /= n;
   double var = 0.0;
   for(int i = 0; i < n; i++)
      var += (r[i] - media) * (r[i] - media);
   return(MathSqrt(var / (n - 1)));
}

bool Vwap(datetime desde, datetime hasta, double &vwap)
{
   MqlRates velas[];
   int n = CopyRates(_Symbol, TF, desde, hasta, velas);
   if(n <= 0)
      return(false);
   double suma = 0.0, volumen = 0.0;
   for(int i = 0; i < n; i++)
   {
      double v = (double)velas[i].tick_volume;
      if(v <= 0.0)
         v = 1.0;
      suma += (velas[i].high + velas[i].low + velas[i].close) / 3.0 * v;
      volumen += v;
   }
   vwap = suma / volumen;
   return(true);
}

void Cerrar(ulong ticket, string motivo)
{
   if(!trade.PositionClose(ticket))
      PrintFormat("Ruido: no pude cerrar %I64u (%s): %u %s", ticket, motivo,
                  trade.ResultRetcode(), trade.ResultRetcodeDescription());
}

void OnTick()
{
   if(!CuentaPermitida())
      return;

   datetime ahora = TimeCurrent();
   datetime hoy = Medianoche(ahora);
   datetime apertura = AperturaDe(hoy);
   datetime finSesion = apertura + InpDuracionMinutos * 60;
   datetime limite = finSesion - InpMinutosAntesCierre * 60;

   // Fuera de la sesion no queda nada abierto: tampoco una posicion de ayer.
   ulong ticket = MiPosicion();
   if(ticket != 0 && (ahora >= limite || ahora < apertura))
   {
      Cerrar(ticket, "fin de sesion");
      return;
   }

   datetime vela = iTime(_Symbol, TF, 0);
   if(vela == 0 || vela == ultimaVela)
      return;

   datetime inicioUltima = iTime(_Symbol, TF, 1);
   datetime finUltima = inicioUltima + SEGUNDOS_VELA;
   if(inicioUltima < apertura || finUltima > limite)
   {
      ultimaVela = vela;   // vela fuera de la sesion: nada que evaluar
      return;
   }

   double aperturaHoy, ignorado;
   if(!VelaEn(apertura, aperturaHoy, ignorado))
   {
      Avisar("no hay vela M30 en la apertura configurada; revisa InpAperturaHora/Minuto contra la hora del servidor.");
      ultimaVela = vela;
      return;
   }
   int transcurrido = (int)(finUltima - apertura);

   // Zona de ruido: mismo momento del dia en los dias anteriores.
   int diaHoy = iBarShift(_Symbol, PERIOD_D1, hoy, false);
   if(diaHoy < 0)
      return;
   double suma = 0.0;
   int validos = 0;
   double cierreAyer = 0.0;
   for(int k = diaHoy + 1; k <= diaHoy + 2 * InpDiasRuido && validos < InpDiasRuido; k++)
   {
      datetime dia = iTime(_Symbol, PERIOD_D1, k);
      if(dia == 0)
         break;
      datetime ap = AperturaDe(dia);
      double o, c, o2, c2;
      if(!VelaEn(ap, o, c))
         continue;
      if(cierreAyer == 0.0 && VelaEn(ap + InpDuracionMinutos * 60 - SEGUNDOS_VELA, o2, c2))
         cierreAyer = c2;
      if(!VelaEn(ap + transcurrido - SEGUNDOS_VELA, o2, c2))
         continue;
      suma += MathAbs(c2 / o - 1.0);
      validos++;
   }
   if(validos < InpDiasMinimosValidos)
   {
      Avisar(StringFormat("solo %d dias validos para la zona de ruido (minimo %d). Falta historial M30.",
                          validos, InpDiasMinimosValidos));
      ultimaVela = vela;
      return;
   }
   if(cierreAyer <= 0.0)
      cierreAyer = aperturaHoy;
   double sigma = suma / validos;
   double bandaSup = MathMax(aperturaHoy, cierreAyer) * (1.0 + sigma);
   double bandaInf = MathMin(aperturaHoy, cierreAyer) * (1.0 - sigma);

   double vwap;
   if(!Vwap(apertura, inicioUltima, vwap))
      return;
   double cierre = iClose(_Symbol, TF, 1);
   if(cierre <= 0.0)
      return;
   ultimaVela = vela;

   if(ticket != 0)
   {
      if(!PositionSelectByTicket(ticket))
         return;
      long tipo = PositionGetInteger(POSITION_TYPE);
      if(tipo == POSITION_TYPE_BUY && cierre < MathMax(bandaSup, vwap))
         Cerrar(ticket, "volvio bajo banda/VWAP");
      else if(tipo == POSITION_TYPE_SELL && cierre > MathMin(bandaInf, vwap))
         Cerrar(ticket, "volvio sobre banda/VWAP");
      return;
   }

   bool largo = InpPermitirCompras && cierre > bandaSup;
   bool corto = InpPermitirVentas && cierre < bandaInf;
   if(!largo && !corto)
      return;
   long spread = SymbolInfoInteger(_Symbol, SYMBOL_SPREAD);
   if(InpSpreadMaxPuntos > 0 && spread > InpSpreadMaxPuntos)
   {
      Avisar(StringFormat("spread %d puntos > maximo %d. No se entra.", spread, InpSpreadMaxPuntos));
      return;
   }

   double vol = VolatilidadDiaria(diaHoy + 1, InpDiasRuido);
   if(vol <= 0.0)
   {
      Avisar("no pude medir la volatilidad diaria (falta historial D1).");
      return;
   }
   double apalancamiento = MathMin(InpApalancamientoMax, InpVolObjetivoDiaria / vol);
   double valorTick  = SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_VALUE);
   double tamanoTick = SymbolInfoDouble(_Symbol, SYMBOL_TRADE_TICK_SIZE);
   if(valorTick <= 0.0 || tamanoTick <= 0.0)
      return;
   double valorPorLote = cierre / tamanoTick * valorTick;   // nocional de 1 lote en moneda de la cuenta
   double lote = NormalizarLote(AccountInfoDouble(ACCOUNT_EQUITY) * apalancamiento / valorPorLote);
   if(lote <= 0.0)
   {
      Avisar(StringFormat("el lote queda bajo el minimo (apalancamiento %.2f, nocional por lote %.2f).",
                          apalancamiento, valorPorLote));
      return;
   }

   if(largo)
   {
      double sl = NormalizeDouble(bandaSup * (1.0 - InpStopEmergenciaSigma * sigma), _Digits);
      if(!trade.Buy(lote, _Symbol, 0.0, sl, 0.0, "Ruido largo"))
         PrintFormat("Ruido: compra rechazada: %u %s", trade.ResultRetcode(), trade.ResultRetcodeDescription());
   }
   else
   {
      double sl = NormalizeDouble(bandaInf * (1.0 + InpStopEmergenciaSigma * sigma), _Digits);
      if(!trade.Sell(lote, _Symbol, 0.0, sl, 0.0, "Ruido corto"))
         PrintFormat("Ruido: venta rechazada: %u %s", trade.ResultRetcode(), trade.ResultRetcodeDescription());
   }
}

int OnInit()
{
   if(!CuentaPermitida())
   {
      Print("Ruido: cuenta real y InpSoloDemo = true. El EA no opera.");
      return(INIT_FAILED);
   }
   int finMinutos = InpAperturaHora * 60 + InpAperturaMinuto + InpDuracionMinutos;
   if(finMinutos >= 24 * 60 || InpAperturaMinuto % 30 != 0)
   {
      Print("Ruido: la sesion tiene que empezar en :00 o :30 y terminar antes de medianoche (hora del servidor).");
      return(INIT_PARAMETERS_INCORRECT);
   }
   trade.SetExpertMagicNumber(InpMagic);
   return(INIT_SUCCEEDED);
}

void OnDeinit(const int reason)
{
}
