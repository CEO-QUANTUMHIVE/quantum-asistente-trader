# Estrategias de la comunidad StrategyQuant con historial verificado — 19/12/2026

Investigación hecha desde la sesión en la nube, sin tocar código. **No compré
nada ni me registré en nada.**

## Límite de esta investigación

La red de esta sesión bloquea strategyquant.com, mql5.com y darwinex.com. No
pude abrir ninguna página de esos sitios: todo lo que sigue sale de los
fragmentos del buscador. Los números que no pude leer los marco como **no
verificado**. Para cerrar el informe hay que abrir cada link desde un navegador
normal, por ejemplo en la sesión de la PC.

## Las 3 mejores candidatas

**Ninguna de las tres tiene un historial que yo haya podido verificar**, ni
cuenta real, ni ganancia, ni drawdown. Están ordenadas por qué tan fuerte es la
verificación que *dicen* tener, no por rentabilidad.

| # | Qué es | Mercado y temporalidad | Verificación que dice tener | Código | Lo que falta confirmar |
| --- | --- | --- | --- | --- | --- |
| 1 | **QuantMonitor, portfolio SRBT** | No lo pude leer | DarwinIA GOLD en Darwinex Zero | QuantMonitor dice que todos sus robots salen de plantillas de StrategyQuant; no sé si los vende | Retorno, drawdown desde el inicio, años y si la cuenta es real o virtual |
| 2 | **"Perfect forex portfolio"** (blog de StrategyQuant) | FX | Myfxbook desde febrero de 2015, en vivo desde agosto de 2014 | No lo pude ver | Ganancia, drawdown, operaciones y si la cuenta sigue viva |
| 3 | **Quant ML US30** (producto 122340 en el mercado de MQL5) | US30, H1 | El anuncio enlaza una señal de monitoreo en vivo | Según el anuncio, el código fuente sale de StrategyQuant; es un producto pago | Los números de la señal, el broker y si la cuenta es real |

### 1. QuantMonitor: el portfolio SRBT en Darwinex Zero

- **Qué dicen** ([blog de StrategyQuant](https://strategyquant.com/blog/how-quantmonitor-achieved-darwinia-gold-on-darwinex-zero/)):
  - SRBT llegó a DarwinIA GOLD después de unos dos años de trabajo.
  - Todos los robots salen de plantillas de StrategyQuant.
- **Por qué está primera:** Darwinex es un intermediario regulado (CNMV en
  España y FCA en el Reino Unido) que certifica el historial de cada cuenta. Es
  la verificación más seria de las que aparecieron.
- **Contras:**
  - **El dato es del propio vendedor.** QuantMonitor es del mismo grupo que
    StrategyQuant y el texto es marketing.
  - **La cuenta puede ser virtual.** Darwinex certifica historiales aunque lo
    sean ([help.darwinex](https://help.darwinex.com/what-is-a-darwin)).
  - **La curva no es la de la cuenta.** El mismo post avisa que Darwinex
    normaliza el riesgo, así que la curva que se ve puede no ser la que daría
    tu cuenta.
- **Pendiente:** hay una señal de MQL5 llamada
  ["QuantMonitor Portfolio"](https://www.mql5.com/en/signals/2229178). Según el
  fragmento del buscador tiene 95 semanas, 1130 operaciones y un 28 % de
  ganadoras, pero no está confirmado que sea SRBT.

### 2. El "perfect forex portfolio"

- **Qué dicen** ([blog de StrategyQuant](https://strategyquant.com/blog/success-story-a-perfect-forex-portfolio/)):
  - Es un portfolio de FX "en vivo desde agosto de 2014".
  - Está seguido en una cuenta real con Myfxbook desde febrero de 2015.
  - El autor aclara que lo de "perfecto" es exageración.
- **Contras:**
  - **Lo publica el vendedor de la herramienta.**
  - **Es de hace más de diez años.**
  - **Un lector preguntó en el foro** por qué la cuenta verificada en Myfxbook
    daba resultados tan distintos al backtest
    ([hilo 3390](https://strategyquant.com/forum/topic/3390-thoughts-on-article-perfect-forex-portfolio/)).
    No vi la respuesta.

### 3. Quant ML US30

- **Qué dice el anuncio** ([MQL5 Market 122340](https://mql5.com/en/market/product/122340)):
  - Opera US30 en H1.
  - Hay una señal de monitoreo en vivo enlazada.
  - La fuente de la estrategia es StrategyQuant.
- **Por qué está:** es lo más cerca de US30 que apareció, que era la prioridad.
- **Contras:**
  - **Es un producto pago** en el mercado de MQL5, donde los anuncios son
    marketing.
  - **No vi los números de la señal** ni sé si la cuenta es real o demo.

## Lo que dicen los propios usuarios de StrategyQuant (foro)

- **"¿Alguien puede mostrar resultados positivos a largo plazo?"**
  ([hilo](https://strategyquant.com/forum/topic/i-use-sq-for-2-years-can-anyone-here-report-positive-long-term-results/page/2/)):
  - El que abrió el hilo usa StrategyQuant desde 2018, sin resultados
    positivos sostenidos.
  - Otro vio que lo que ganaba se esfumó al cambiar de broker.
  - Otro dijo que en su comunidad los índices andaban mucho mejor que las
    divisas.
  - No hay una conclusión de éxito documentada.
- **Lo que se repite en otros hilos**
  ([portfolio doing well](https://strategyquant.com/forum/topic/3255-portfolio-doing-well/page/5/),
  [handling overfitting](https://strategyquant.com/forum/topic/handling-overfitting-in-strategyquant-generated-strategies/)):
  - Hay cuentas de Myfxbook que se estancan meses después de salir en vivo.
  - Los resultados reales se separan del backtest.
  - Las estrategias hay que reemplazarlas cada uno o dos años.
- **El propio manual** de StrategyQuant X dice que no hay garantía de que una
  cuenta logre resultados parecidos a los que se muestran.

## La plataforma de historial y "FX Pro"

- **La plataforma que describe Sergio es casi seguro Myfxbook**, donde uno
  conecta la cuenta y queda registrado todo el historial. Tiene dos sellos
  distintos ([Myfxbook](https://www.myfxbook.com/help/verification)):
  - **Track Record Verified:** el historial coincide con lo que informa el
    broker.
  - **Trading Privileges Verified:** quien publica tiene acceso de operación a
    esa cuenta.

  Ninguno de los dos dice qué EA operó, si hubo intervención manual ni cuánto
  riesgo se corrió.
- **Otras plataformas parecidas:** FX Blue, las Señales de MQL5 y Darwinex.
  Darwinex es la única que además es intermediario regulado.
- **"FX Pro":** FxPro es un broker. Mi duda es si Sergio quiso decir "en el
  broker FxPro" o si el reconocimiento de voz confundió el nombre de la
  plataforma. Si es el broker: una estrategia validada en otro broker puede
  dar distinto en FxPro, por spread, swap y ejecución. El foro lo menciona como
  causa de fracaso.

## Cómo filtrar cualquier candidata antes de gastar tiempo

1. **Cuenta real** con Track Record Verified en Myfxbook, o un DARWIN en
   Darwinex. Una demo no cuenta como prueba.
2. **Más de 12 meses en vivo** y más de 100 operaciones. Menos que eso puede
   ser suerte.
3. **Drawdown máximo real** contra el del backtest: si el real es mucho peor, la
   estrategia está sobreajustada.
4. **Que la curva en vivo siga la del backtest** fuera de la muestra. Si se
   aplana apenas sale en vivo, es la señal clásica de sobreajuste.
5. **Sin martingala ni grid** (subir lote tras perder). Esos sistemas muestran
   curvas lisas hasta que revientan.
6. **Probarla en el broker propio.** Si es FxPro, correrla en demo de FxPro,
   con su spread.

## Conclusión de abogado del diablo

La comunidad StrategyQuant no ofrece hoy estrategias "probadas y rentables"
listas para usar con un historial independiente que se pueda auditar. Lo que
hay son casos publicados por el propio vendedor, productos pagos y anécdotas del
foro, muchas de ellas de fracasos.

Las dos cosas más útiles son:

- **QuantMonitor/SRBT:** verificar en Darwinex los números reales.
- **El patrón del foro:** los índices rinden mejor que el FX y las carteras de
  muchas estrategias aguantan más que una sola.

Eso encaja con la prioridad en US30. Con el generador de EAs y el backtest que
ya están en esta rama se pueden probar ideas propias en demo, en vez de comprar
la de otro.
