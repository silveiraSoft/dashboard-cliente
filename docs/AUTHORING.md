# Guía para crear dashboards del portal

## Flujo recomendado
1. Si el usuario da un Excel/CSV: léelo (dashboards_read_spreadsheet) o usa el archivo adjunto al chat. Resume columnas y periodos antes de diseñar.
2. Si va a ACTUALIZAR un dashboard: dashboards_get con include_html=true para partir del HTML actual y conservar su diseño; cambia solo los datos.
3. Genera UN documento HTML completo y autocontenido (<!doctype html> … </html>) con <title>.
4. Valida con dashboards_validate_html. Corrige todos los errores (✖). Revisa las advertencias (⚠).
5. Muestra al usuario un resumen (título, cliente, qué cambió) y pide confirmación antes de publicar.
6. Publica con dashboards_create o dashboards_update. El sitio se actualiza en 1–3 minutos (dashboards_publish_status).

## Reglas técnicas (las impone el visor; si no se cumplen, el dashboard no funciona)
- Datos INCRUSTADOS en el HTML (p. ej. const DATA = [...]). Sin fetch/XHR/WebSocket: el visor bloquea la red.
- Librerías solo desde: https://cdn.jsdelivr.net, https://cdnjs.cloudflare.com, https://unpkg.com (Chart.js, D3, ECharts, Plotly básico...). Mejor aún: SVG/JS propio sin dependencias.
- Fuentes: Google Fonts permitido; o fuentes del sistema.
- Imágenes: solo data: URIs o SVG inline. Nada de <img src="https://...">.
- Prohibido: <iframe>, <object>, <embed>, <base>, <meta http-equiv="refresh">, formularios con action, URLs javascript:.
- localStorage/sessionStorage/cookies NO existen en el visor: si los usas, envuélvelos en try/catch.
- No hay ventanas emergentes ni enlaces externos funcionales.
- Tamaño máximo: 3 MB. Agrega datos (por mes, por segmento) en vez de incrustar cada transacción.
- Usa React solo si va precompilado; no uses Babel en el navegador (necesita eval y la CSP lo bloquea).

## Protección de datos (el portal es PÚBLICO en internet)
- Nunca incluyas credenciales, tokens, contraseñas, números de tarjeta, documentos de identidad, correos o teléfonos personales.
- Usa datos agregados. Evita nombres de personas.
- El conector rechaza automáticamente secretos y los términos bloqueados configurados (BLOCKED_TERMS).

## Diseño
- Responsive (funciona desde 360 px), modo claro y oscuro (prefers-color-scheme).
- Título claro, fecha de corte de los datos visible, unidades en cada KPI.
- Gráficos con leyenda cuando hay 2+ series, tooltip al pasar el mouse y alternativa en tabla.
- Nunca dos ejes Y en un mismo gráfico. Colores categóricos en orden fijo.
- Interactividad útil: filtros por segmento/periodo, orden en tablas, exportar CSV (descargas permitidas).

## Metadatos
- title: nombre corto del tablero (≤120). client: nombre del cliente (≤80).
- description: una o dos frases (≤400). tags: hasta 8 etiquetas cortas.
- data_as_of: fecha de corte AAAA-MM-DD.

---

> Esta guía es la misma que devuelve la herramienta `dashboards_get_authoring_guide`
> (fuente: `apps/mcp-server/src/guide.ts`). Los tableros de demostración (`scripts/demo/`) son un
> ejemplo de tablero autocontenido: SVG + JS propio, modo claro/oscuro, filtros, tooltip, tabla y CSV.
