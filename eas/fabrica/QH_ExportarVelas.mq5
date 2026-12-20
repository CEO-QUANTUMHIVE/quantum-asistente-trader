//+------------------------------------------------------------------+
//| QH_ExportarVelas.mq5 (script)
//| Exporta velas con el spread real de cada una para la fabrica de
//| estrategias. Correrlo en el MetaTrader del broker (ej. Exness).
//| Salida: Common/Files/QuantumTrader/datos/<simbolo>_<temporalidad>.csv
//| Lo lee apps/motor-voz/src/motor_de_voz/fabrica/datos.py (leer_csv).
//| SIN COMPILAR fuera de Windows: lo compila y prueba la PC.
//+------------------------------------------------------------------+
#property copyright "QuantumHive"
#property version   "1.00"
#property script_show_inputs

input string          InpSimbolo = "";            // vacio = el del grafico
input ENUM_TIMEFRAMES InpTemporalidad = PERIOD_M1;
input datetime        InpDesde = D'2025.01.01';
input datetime        InpHasta = 0;                // 0 = ahora

void OnStart()
{
   string simbolo = InpSimbolo == "" ? _Symbol : InpSimbolo;
   if(!SymbolSelect(simbolo, true))
   {
      PrintFormat("QH_ExportarVelas: no existe el simbolo %s", simbolo);
      return;
   }
   datetime hasta = InpHasta == 0 ? TimeCurrent() : InpHasta;
   MqlRates velas[];
   ArraySetAsSeries(velas, false);
   int n = CopyRates(simbolo, InpTemporalidad, InpDesde, hasta, velas);
   if(n <= 0)
   {
      PrintFormat("QH_ExportarVelas: MT5 no devolvio velas (error %d). Abri el grafico y deja que baje el historial.",
                  GetLastError());
      return;
   }
   string tf = StringSubstr(EnumToString(InpTemporalidad), 7);
   string archivo = "QuantumTrader\\datos\\" + simbolo + "_" + tf + ".csv";
   int f = FileOpen(archivo, FILE_WRITE | FILE_TXT | FILE_ANSI | FILE_COMMON, 0, CP_UTF8);
   if(f == INVALID_HANDLE)
   {
      PrintFormat("QH_ExportarVelas: no pude escribir %s (error %d)", archivo, GetLastError());
      return;
   }
   FileWriteString(f, StringFormat("#symbol=%s\n", simbolo));
   FileWriteString(f, StringFormat("#timeframe=%s\n", tf));
   FileWriteString(f, StringFormat("#point=%s\n", DoubleToString(SymbolInfoDouble(simbolo, SYMBOL_POINT), 10)));
   FileWriteString(f, StringFormat("#server=%s\n", AccountInfoString(ACCOUNT_SERVER)));
   FileWriteString(f, "#hora=servidor\n");
   FileWriteString(f, "time,open,high,low,close,tick_volume,spread\n");
   int digitos = (int)SymbolInfoInteger(simbolo, SYMBOL_DIGITS);
   for(int i = 0; i < n; i++)
   {
      FileWriteString(f, StringFormat("%s,%s,%s,%s,%s,%I64d,%d\n",
         TimeToString(velas[i].time, TIME_DATE | TIME_MINUTES),
         DoubleToString(velas[i].open, digitos), DoubleToString(velas[i].high, digitos),
         DoubleToString(velas[i].low, digitos), DoubleToString(velas[i].close, digitos),
         velas[i].tick_volume, velas[i].spread));
   }
   FileClose(f);
   PrintFormat("QH_ExportarVelas: %d velas en %s", n, archivo);
}
