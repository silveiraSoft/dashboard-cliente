/**
 * Política de seguridad del contenido de los dashboards.
 *
 * Un dashboard es HTML+JS generado (normalmente por Claude a partir de un Excel). Para
 * publicarlo en internet sin riesgo se aplican tres capas:
 *  1. Validación antes de publicar (este paquete, ejecutado por el MCP y por el build).
 *  2. Aislamiento al mostrarlo: iframe con `sandbox="allow-scripts"` (origen opaco), sin
 *     acceso a cookies, almacenamiento ni al DOM del portal.
 *  3. CSP del visor: solo scripts inline o de CDNs públicos conocidos, sin red (`connect-src 'none'`),
 *     sin formularios ni navegación base.
 */

/** CDNs desde los que un dashboard puede cargar librerías (Chart.js, D3, ECharts, etc.). */
export const ALLOWED_ASSET_HOSTS = ["cdn.jsdelivr.net", "cdnjs.cloudflare.com", "unpkg.com"] as const;

/** Hojas de estilo y fuentes web permitidas además de los CDNs. */
export const ALLOWED_FONT_HOSTS = ["fonts.googleapis.com", "fonts.gstatic.com"] as const;

export const LIMITS = {
  /** Tamaño máximo del HTML de un dashboard (bytes, UTF-8). */
  maxHtmlBytes: 3 * 1024 * 1024,
  /** Máximo de dashboards en el catálogo. */
  maxDashboards: 500
} as const;

const hosts = (list: readonly string[]) => list.map((h) => `https://${h}`).join(" ");

/**
 * CSP del documento visor (`viewer.html`). El HTML del dashboard se renderiza dentro de un
 * iframe `srcdoc` del visor y hereda esta política.
 */
export const VIEWER_CSP = [
  "default-src 'none'",
  `script-src 'unsafe-inline' ${hosts(ALLOWED_ASSET_HOSTS)}`,
  `style-src 'unsafe-inline' ${hosts(ALLOWED_ASSET_HOSTS)} https://fonts.googleapis.com`,
  `font-src data: ${hosts(ALLOWED_ASSET_HOSTS)} https://fonts.gstatic.com`,
  "img-src data: blob:",
  "media-src data: blob:",
  "worker-src blob:",
  "connect-src 'none'",
  "frame-src 'self'",
  "form-action 'none'",
  "base-uri 'none'",
  "object-src 'none'"
].join("; ");

/** CSP del portal: solo recursos propios. */
export const PORTAL_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "frame-src 'self'",
  "manifest-src 'self'",
  "form-action 'none'",
  "base-uri 'none'",
  "object-src 'none'"
].join("; ");

export function isAllowedAssetUrl(raw: string, kind: "script" | "style" | "font" | "image"): boolean {
  const value = raw.trim();
  if (value === "") return false;
  // Recursos embebidos: data: solo para imágenes y fuentes (no para scripts).
  if (/^data:/i.test(value)) return kind === "image" || kind === "font";
  if (/^blob:/i.test(value)) return kind === "image";
  // Fragmentos internos (#id) son inofensivos.
  if (value.startsWith("#")) return kind === "image";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    // URLs relativas no tienen sentido: el dashboard se muestra en un documento srcdoc.
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  if ((ALLOWED_ASSET_HOSTS as readonly string[]).includes(host)) return true;
  if (kind === "style" && host === "fonts.googleapis.com") return true;
  if (kind === "font" && host === "fonts.gstatic.com") return true;
  return false;
}
