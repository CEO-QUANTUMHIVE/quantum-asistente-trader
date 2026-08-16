# Quantum Asistente Trader

Aplicacion de escritorio para Windows basada en Quantum Asistente GPT. Habla y
responde por texto, maneja el Navegador Quantum, lee controles accesibles de
Windows y agrega control local de TradingView Desktop y MetaTrader 5.

## Estado de la beta

- Voz y texto mediante el worker `SOLO-MOTOR-DE-VOZ`.
- Navegador propio con inspeccion DOM y acciones acotadas.
- Percepcion local con Windows UI Automation: no hay video continuo ni vision
  del modelo.
- Botones guiados para TradingView Web, TradingView Desktop y MetaTrader 5.
- TradingView Desktop se abre con un canal local: permite leer el grafico,
  cambiar simbolo/temporalidad, dibujar niveles y crear alertas.
- MT5 usa un acompanante local incluido en el instalador. Toma la cuenta que ya
  esta abierta en el terminal y nunca pide ni guarda la clave del broker.
- Memoria local por usuario para estrategia, preferencias, lecciones y diario.
- Ordenes limitadas a PAPER. Preparar y enviar son pasos distintos y el envio
  siempre abre una confirmacion nativa de Windows.
- El modo de dinero real esta bloqueado por codigo.

## Configuracion de infraestructura

El instalador incorpora solo la URL publica del motor y la clave limitada del
producto. Las credenciales de la infraestructura y del proveedor
de trading permanecen en servicios de QuantumHive; nunca se distribuyen en la
PC del cliente.

Copiar `.env.example` a `.env` y definir:

- `QH_MOTOR_URL`
- `QH_CLAVE_PRODUCTO`
- `QH_TRADING_MODE=paper`

La URL y el token MCP son un respaldo opcional de desarrollo; no hacen falta
para las conexiones locales incluidas en el producto.

## Desarrollo y validacion

Requiere Windows 10/11 y Node.js 20 o superior.

```powershell
corepack pnpm install
corepack pnpm test
corepack pnpm typecheck
corepack pnpm build
corepack pnpm dev
```

## Instalador

```powershell
CREAR-INSTALADOR-QUANTUM-TRADER.cmd
```

El instalador se genera en `apps/desktop/release/` con el nombre
`Quantum-Asistente-Trader-Setup-<version>.exe`.

Antes de publicarlo hay que desplegar un worker dedicado con
`HERRAMIENTAS_ESCRITORIO=1` y `HERRAMIENTAS_TRADER=1` y asignarle una clave de
producto propia. Cada PC o VM debe tener TradingView o MT5 instalado y la sesion
iniciada por el usuario.

## Limites de seguridad

El modelo no recibe credenciales ni conexion directa a un broker. Las acciones
financieras pasan por herramientas tipadas y un puente que escucha solo en la PC.
No se permite automatizacion autonoma, confirmacion solo por voz ni ejecucion
con capital real durante la beta.
