# Matriz de Capacidades y Prioridades (ARCH-0)

## Módulo Base y CDP
| Capacidad | Origen | Destino | Prioridad | Agente | Comentarios |
|-----------|--------|---------|-----------|--------|-------------|
| **Fallback MSIX/Windows** | upstream (`health.js`) | `cdp/cliente.ts` | P0 | Infra CDP | Crítico para que funcione en Win11 sin permisos extra. |
| **Registro Canónico** | Nueva abstracción | `registro/manifiesto.ts` | P0 | Registro | Evita triplicar la declaración de herramientas. |

## Capacidades de Escritorio (TradingView / CDP)
| Capacidad | Origen | Destino | Prioridad | Agente | Comentarios |
|-----------|--------|---------|-----------|--------|-------------|
| **Navegación Gráfico (Símbolo/TF)** | upstream (`chart.js`) | `capacidades/chart.ts` | P0 | Chart/Datos | Ya existía en QT, mejorar usando el código upstream. |
| **OHLCV y Quotes** | upstream (`data.js`) | `capacidades/datos.ts` | P0 | Chart/Datos | Extraer values puros (sin inventar precios). |
| **Indicadores (Gestión)** | upstream (`indicators.js`) | `capacidades/indicadores.ts` | P0 | Indicadores | Mostrar, ocultar, eliminar, inputs. Verificar eliminación. |
| **Dibujos (Líneas, texto)** | upstream (`drawing.js`) | `capacidades/dibujos.ts` | P0 | Dibujos | Fundamental para el feedback visual del LLM. |
| **Pine Script (Compilación/Errores)** | upstream (`pine.js`) | `capacidades/pine.ts` | P1 | Pine | Gran valor para depurar código en pantalla. |
| **Workspace (Tabs, Layouts)** | upstream (`tab.js`, `pane.js`) | `capacidades/workspace.ts` | P1 | Workspace | Permite multi-pantalla y navegación de la UI. |
| **Alertas** | upstream (`alerts.js`) | `capacidades/alertas.ts` | P1 | Alertas | Con confirmación obligatoria. |
| **Replay / Backtest Visual** | upstream (`replay.js`) | `capacidades/replay.ts` | P2 | Replay | No lanzar órdenes reales desde el Replay. |
| **Scraping No-Display** | - | - | Descartada | - | Peligro de licencia. |

## Capacidades Motor (Python)
| Capacidad | Origen | Destino | Prioridad | Agente | Comentarios |
|-----------|--------|---------|-----------|--------|-------------|
| **Cálculo Técnico Ligero** | technical-mcp | `motor_de_voz/.../analisis/` | P0 | Analista Técnico | Adaptar a Python puro sin Pandas. |
| **Patrones de Velas** | technical-mcp | `motor_de_voz/.../analisis/` | P0 | Analista Técnico | Doji, Engulfing, Estrellas, Squeeze. |
| **Morning Briefing** | jackson-mcp | `motor_de_voz/skills/` | P1 | Workflow | Usando la MemoriaTrader nativa, descartando JSON local. |
| **Trading Autónomo (Scalper)** | jackson-mcp | - | Descartada | - | Prohibido por reglas de producto (Requiere confirmación). |
