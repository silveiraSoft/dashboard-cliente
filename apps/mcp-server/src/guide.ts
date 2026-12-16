import { ALLOWED_ASSET_HOSTS, LIMITS } from "@dashboards/core";

/** Guía que el modelo consulta antes de generar o modificar el HTML de un dashboard. */
export const AUTHORING_GUIDE = `# Guía para crear dashboards del portal

## Flujo principal: una carpeta por dashboard
- Cada dashboard se trabaja como una CARPETA dentro de la carpeta de trabajo, con un archivo principal
  index.html y, si hace falta, sus archivos (estilos.css, app.js, imágenes, datos.json/datos.csv).
- La carpeta de trabajo está ordenada: borradores/<nombre> (en preparación), dashboards/<slug> (una por card
  publicada, sin repetidos), fuentes/<slug> (Excel/CSV) e historial/<slug>/<fecha> (versiones anteriores).
- Para guardar lo que generes en el chat: dashboards_save_draft(folder, html) → borradores/<folder>. Para
  editar uno publicado: dashboards_export_to_folder(slug) → dashboards/<slug>.
- Publicar como card nueva: dashboards_create_from_folder — primero dry_run=true. ANTES pregunta al usuario
  el nombre de la card (y en inglés si lo quiere), una descripción breve, la fecha de corte de los datos y
  etiquetas opcionales. No inventes estos datos. El cliente lo fija la credencial; la fecha de
  actualización es automática.
- Reemplazar el contenido de una card: dashboards_update_from_folder(slug, folder) — primero dry_run=true.
- Al publicar, la carpeta pasa a dashboards/<slug>; la versión anterior va a historial/. Nada se borra.
- No se crean duplicados: si ya existe una card con el mismo nombre y cliente, o el mismo contenido,
  actualiza esa card.
- El conector incrusta CSS, JS, imágenes y los datos que el código lee con fetch("archivo.json"/".csv"),
  así que se puede trabajar con archivos separados. No uses módulos ES que importen otros archivos locales.
- Cada card registra quién la publicó. Cada publicador solo puede modificar sus propias cards.

## Flujo con HTML directo (alternativo)
1. Si el usuario da un Excel/CSV: léelo (dashboards_read_spreadsheet) o usa el archivo adjunto al chat. Resume columnas y periodos antes de diseñar.
2. Si va a ACTUALIZAR un dashboard: dashboards_get con include_html=true para partir del HTML actual y conservar su diseño; cambia solo los datos.
3. Genera UN documento HTML completo y autocontenido (<!doctype html> … </html>) con <title>.
4. Valida con dashboards_validate_html. Corrige todos los errores (✖). Revisa las advertencias (⚠).
5. Muestra al usuario un resumen (título, cliente, qué cambió) y pide confirmación antes de publicar.
6. Publica con dashboards_create o dashboards_update. El sitio se actualiza en 1–3 minutos (dashboards_publish_status).

## Actualizar con un Excel nuevo (lo más común)
- Si el dashboard es de plantilla (tiene <script id="dashboard-spec" type="application/json">), NO regeneres el HTML:
  usa dashboards_update_data con el archivo (path) o con la tabla del Excel adjunto (table). Primero dry_run=true,
  muestra el resumen al usuario y publica con dry_run=false cuando confirme.
- La estructura esperada (columnas mes, segmento y una por medida) la da dashboards_get_data_template.

## Idiomas (español e inglés)
- El portal tiene selector ES/EN y lo pasa al dashboard como window.PORTAL_LANG ("es" | "en").
- Todo texto visible del dashboard debe existir en ambos idiomas, p. ej. const I18N = { es: {...}, en: {...} };
  const LANG = window.PORTAL_LANG === "en" ? "en" : "es"; formatea números y fechas con Intl usando ese idioma.
- En dashboards_create/update envía lang (idioma de title/description) y translations.en (o .es) con título y descripción.
- Recomendado: usar la estructura de plantilla (datos en <script id="dashboard-spec" type="application/json">) para
  que luego se pueda actualizar desde Excel con dashboards_update_data.

## Reglas técnicas (las impone el visor; si no se cumplen, el dashboard no funciona)
- Datos INCRUSTADOS en el HTML (p. ej. const DATA = [...]). Sin fetch/XHR/WebSocket: el visor bloquea la red.
- Librerías solo desde: ${ALLOWED_ASSET_HOSTS.map((h) => `https://${h}`).join(", ")} (Chart.js, D3, ECharts, Plotly básico...). Mejor aún: SVG/JS propio sin dependencias.
- Fuentes: Google Fonts permitido; o fuentes del sistema.
- Imágenes: solo data: URIs o SVG inline. Nada de <img src="https://...">.
- Prohibido: <iframe>, <object>, <embed>, <base>, <meta http-equiv="refresh">, formularios con action, URLs javascript:.
- localStorage/sessionStorage/cookies NO existen en el visor: si los usas, envuélvelos en try/catch.
- No hay ventanas emergentes ni enlaces externos funcionales.
- Tamaño máximo: ${LIMITS.maxHtmlBytes / 1024 / 1024} MB. Agrega datos (por mes, por segmento) en vez de incrustar cada transacción.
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
`;
