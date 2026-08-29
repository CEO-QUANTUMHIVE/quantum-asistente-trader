# Auditoría de Licencias y Riesgos: Integración TradingView (AUDIT-4)

## 1. Licencias de las Fuentes
Se auditaron los siguientes tres repositorios ubicados en `tmp-repos/`:
- **technical-mcp**: Licencia MIT (Copyright (c) 2025 Ahmet Taner Atila)
- **tradingview-mcp**: Licencia MIT (Copyright (c) 2026 tradesdontlie)
- **tradingview-mcp-jackson**: Licencia MIT (Copyright (c) 2026 tradesdontlie)

## 2. Avisos que deben conservarse (Notices)
Para cumplir con las licencias MIT y evitar problemas legales, se deben conservar los siguientes avisos en cualquier distribución o uso del código:
- El aviso de copyright original de Ahmet Taner Atila y de tradesdontlie.
- El aviso legal de los repositorios de TradingView:
  > *ADDITIONAL NOTICE: This software is not affiliated with, endorsed by, or associated with TradingView Inc. Users are solely responsible for ensuring their use complies with TradingView's Terms of Use and all applicable laws. This license applies to the source code of this project only and does not grant any rights to TradingView's software, data, or intellectual property.*
- El aviso de marcas registradas (Trademark Notice) respecto a TradingView Inc. y Anthropic, PBC.

## 3. Revisión de Riesgos
- **APIs Internas No Documentadas**: El uso de APIs de TradingView no documentadas representa un riesgo alto. Pueden ser modificadas, limitadas o cerradas sin previo aviso, rompiendo la integración de forma abrupta.
- **Automatización de TradingView**: Las Condiciones de Uso de TradingView generalmente prohíben el scraping o la automatización no oficial de su plataforma web.
- **Datos "Non-display"**: Extraer datos del mercado a través de TradingView para uso interno sin mostrarlos visualmente al usuario puede violar los acuerdos de datos de los proveedores originales del mercado bursátil.
- **Distribución Comercial**: Incluir integraciones no oficiales en un producto comercializador (como Quantumhive) aumenta la exposición legal ante reclamos por parte de TradingView por violación de términos o uso indebido de marca.
- **Cambios de Versión de TradingView**: Las actualizaciones en el cliente web o en las estructuras DOM de TradingView romperán fácilmente las automatizaciones basadas en Puppeteer/Selenium o los webhooks no oficiales.

## 4. Separación de Funcionalidades (Control y Uso)
Para mitigar riesgos y cumplir con normativas:
- **Control Asistido Visual/Manual (Permitido)**: El asistente debe limitarse a mostrar gráficos, abrir ventanas para que el usuario confirme operaciones manualmente y ayudar en la navegación. El usuario final debe tener el control explícito de cada acción en el broker.
- **Análisis Educativo (Permitido)**: La extracción de datos debe enfocarse en fines analíticos, retrospectivos o educativos, mostrando siempre los resultados al usuario sin tomar decisiones automáticas directas.
- **Trading Autónomo Prohibido (Restringido)**: Queda estrictamente prohibido que el código ejecute operaciones de compra/venta de forma autónoma basada en señales de TradingView sin intervención humana.

## 5. Funciones que requieren decisión del propietario antes de publicación
Las siguientes características deben ser aprobadas o descartadas por el propietario (CEO) antes de integrarse en la release pública:
1. Conexión directa a cuentas de TradingView (manejo de credenciales/cookies).
2. Scraping automatizado de alertas de TradingView.
3. Extracción de datos de mercado en tiempo real sin licencia de redistribución.
4. Funciones que automaticen clics en la interfaz de TradingView.
5. Cualquier mención explícita de "TradingView" en el marketing o la UI del producto que pueda implicar asociación oficial.
