/**
 * Validación del HTML de un dashboard antes de publicarlo.
 *
 * Se ejecuta en el servidor MCP (antes de hacer commit) y otra vez en el build del sitio,
 * de modo que un archivo editado a mano en el repo tampoco puede saltarse las reglas.
 */
import { parse } from "parse5";
import { isAllowedAssetUrl, LIMITS, ALLOWED_ASSET_HOSTS } from "./policy.js";
import { findBlockedTerms, findPersonalDataWarnings, findSecrets, type Finding } from "./sensitive.js";

export interface ValidationResult {
  ok: boolean;
  errors: Finding[];
  warnings: Finding[];
  stats: { bytes: number; inlineScripts: number; externalScripts: string[] };
}

export interface ValidationOptions {
  /** Términos que nunca deben aparecer (nombres reales de empresas, clientes, personas...). */
  blockedTerms?: readonly string[];
}

interface P5Attr {
  name: string;
  value: string;
}
interface P5Node {
  nodeName: string;
  tagName?: string;
  attrs?: P5Attr[];
  childNodes?: P5Node[];
  content?: P5Node; // <template>
  value?: string; // #text / #comment
}

const FORBIDDEN_ELEMENTS = new Set(["iframe", "frame", "frameset", "object", "embed", "applet", "portal", "base"]);
const MEDIA_SRC_ELEMENTS = new Set(["img", "source", "video", "audio", "track", "input"]);

const NETWORK_API_RE = /\b(?:fetch\s*\(|XMLHttpRequest|new\s+WebSocket|EventSource\s*\(|sendBeacon\s*\(|importScripts\s*\()/;
const STORAGE_API_RE = /\b(?:localStorage|sessionStorage|indexedDB|document\.cookie)\b/;
const TOP_NAV_RE = /\b(?:top|parent)\.(?:location|document)\b|window\.open\s*\(/;

export function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

function attr(node: P5Node, name: string): string | undefined {
  return node.attrs?.find((a) => a.name === name)?.value;
}

function walk(node: P5Node, visit: (n: P5Node) => void): void {
  visit(node);
  for (const child of node.childNodes ?? []) walk(child, visit);
  if (node.content) walk(node.content, visit);
}

function textOf(node: P5Node): string {
  let out = "";
  for (const c of node.childNodes ?? []) if (c.nodeName === "#text") out += c.value ?? "";
  return out;
}

export function validateDashboardHtml(html: string, options: ValidationOptions = {}): ValidationResult {
  const errors: Finding[] = [];
  const warnings: Finding[] = [];
  const bytes = byteLength(html);
  const externalScripts: string[] = [];
  let inlineScripts = 0;

  if (bytes === 0 || html.trim() === "") {
    errors.push({ rule: "html.empty", message: "El HTML está vacío." });
    return { ok: false, errors, warnings, stats: { bytes, inlineScripts, externalScripts } };
  }
  if (bytes > LIMITS.maxHtmlBytes) {
    errors.push({
      rule: "html.too-large",
      message: `El HTML pesa ${(bytes / 1024 / 1024).toFixed(2)} MB; el máximo es ${LIMITS.maxHtmlBytes / 1024 / 1024} MB. Agrega los datos (p. ej. por mes) en vez de incrustar cada fila.`
    });
  }

  const doc = parse(html) as unknown as P5Node;
  let hasTitle = false;
  let scriptText = "";
  const seen = new Set<string>();
  const once = (list: Finding[], f: Finding) => {
    const key = `${f.rule}|${f.sample ?? ""}`;
    if (!seen.has(key)) {
      seen.add(key);
      list.push(f);
    }
  };

  walk(doc, (node) => {
    const tag = node.tagName;
    if (!tag) return;

    if (tag === "title" && textOf(node).trim()) hasTitle = true;

    if (FORBIDDEN_ELEMENTS.has(tag)) {
      once(errors, {
        rule: `html.forbidden-element.${tag}`,
        message: `No se permite <${tag}>. Un dashboard debe ser autocontenido (sin marcos, objetos incrustados ni <base>).`
      });
      return;
    }

    if (tag === "meta") {
      const equiv = (attr(node, "http-equiv") ?? "").toLowerCase();
      if (equiv === "refresh") {
        once(errors, { rule: "html.meta-refresh", message: "No se permite <meta http-equiv=\"refresh\"> (redirecciones automáticas)." });
      }
    }

    if (tag === "script") {
      const src = attr(node, "src");
      if (src !== undefined) {
        if (isAllowedAssetUrl(src, "script")) externalScripts.push(src);
        else
          once(errors, {
            rule: "html.script-src",
            message: `Script externo no permitido: ${src}. Usa solo https://${ALLOWED_ASSET_HOSTS.join(", https://")} o incrusta el código.`,
            sample: src.slice(0, 120)
          });
      } else {
        inlineScripts++;
        scriptText += `\n${textOf(node)}`;
      }
    }

    if (tag === "link") {
      const rel = (attr(node, "rel") ?? "").toLowerCase();
      const href = attr(node, "href") ?? "";
      if (rel.includes("stylesheet")) {
        if (!isAllowedAssetUrl(href, "style"))
          once(errors, { rule: "html.stylesheet-href", message: `Hoja de estilos externa no permitida: ${href}`, sample: href.slice(0, 120) });
      } else if (rel.includes("preconnect") || rel.includes("dns-prefetch") || rel.includes("preload")) {
        // Inofensivo: la CSP decide qué se carga.
      } else if (href && !/^data:/i.test(href) && !href.startsWith("#")) {
        once(warnings, { rule: "html.link-href", message: `<link rel="${rel}"> hacia ${href} será ignorado por el visor.`, sample: href.slice(0, 120) });
      }
    }

    if (MEDIA_SRC_ELEMENTS.has(tag)) {
      for (const name of ["src", "srcset", "poster"]) {
        const v = attr(node, name);
        if (v === undefined || v === "") continue;
        const urls = name === "srcset" ? v.split(",").map((s) => s.trim().split(/\s+/)[0] ?? "") : [v];
        for (const u of urls) {
          if (!isAllowedAssetUrl(u, "image"))
            once(errors, {
              rule: "html.media-src",
              message: `Recurso externo no permitido en <${tag} ${name}>: ${u.slice(0, 80)}. Incrusta la imagen como data: URI o SVG.`,
              sample: u.slice(0, 120)
            });
        }
      }
    }

    if (tag === "form") {
      const action = (attr(node, "action") ?? "").trim();
      if (action && action !== "#")
        once(errors, { rule: "html.form-action", message: "Los formularios no pueden enviar datos a otra dirección (action)." });
    }

    for (const a of node.attrs ?? []) {
      const value = a.value.trim().toLowerCase();
      if ((a.name === "href" || a.name === "src" || a.name === "action" || a.name === "formaction") && value.startsWith("javascript:")) {
        once(errors, { rule: "html.javascript-url", message: `No se permiten URLs javascript: (atributo ${a.name}). Usa addEventListener.` });
      }
    }

    if (tag === "a") {
      const href = attr(node, "href") ?? "";
      if (/^https?:\/\//i.test(href))
        once(warnings, {
          rule: "html.external-link",
          message: "Hay enlaces externos; dentro del visor aislado no se abren. Muestra la URL como texto si es necesaria."
        });
    }

    if (tag === "style") {
      const css = textOf(node);
      if (/@import\s+(?:url\()?["']?(?!https:\/\/(?:cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|unpkg\.com|fonts\.googleapis\.com)\/)/i.test(css))
        once(warnings, { rule: "css.import", message: "@import de una hoja externa no permitida; el visor la bloqueará." });
      if (/url\(\s*["']?https?:\/\/(?!fonts\.gstatic\.com|cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|unpkg\.com)/i.test(css))
        once(warnings, { rule: "css.external-url", message: "El CSS referencia recursos externos (url(...)); el visor los bloqueará." });
    }
  });

  if (!hasTitle) warnings.push({ rule: "html.no-title", message: "Falta <title>. Agrega uno con el nombre del dashboard." });

  if (NETWORK_API_RE.test(scriptText))
    warnings.push({
      rule: "js.network",
      message: "El código intenta usar la red (fetch/XHR/WebSocket). El visor bloquea toda conexión: incrusta los datos en el HTML."
    });
  if (STORAGE_API_RE.test(scriptText))
    warnings.push({
      rule: "js.storage",
      message: "El código usa localStorage/cookies. En el visor aislado no están disponibles: envuelve su uso en try/catch."
    });
  if (TOP_NAV_RE.test(scriptText))
    warnings.push({ rule: "js.navigation", message: "El código intenta abrir ventanas o navegar la página principal; el visor lo bloquea." });

  // Reglas de contenido sobre el documento completo (texto + scripts + atributos).
  for (const f of findSecrets(html)) once(errors, f);
  for (const f of findBlockedTerms(html, options.blockedTerms ?? [])) once(errors, f);
  for (const f of findPersonalDataWarnings(html)) once(warnings, f);

  return { ok: errors.length === 0, errors, warnings, stats: { bytes, inlineScripts, externalScripts } };
}

/** Valida textos de metadatos (título, cliente, descripción, etiquetas) contra secretos y términos bloqueados. */
export function validateMetadataText(fields: Record<string, string | readonly string[] | undefined>, options: ValidationOptions = {}): Finding[] {
  const text = Object.values(fields)
    .flatMap((v) => (v === undefined ? [] : Array.isArray(v) ? v : [v as string]))
    .join("\n");
  return [...findSecrets(text), ...findBlockedTerms(text, options.blockedTerms ?? [])];
}

export function formatFindings(result: Pick<ValidationResult, "errors" | "warnings">): string {
  const lines: string[] = [];
  for (const e of result.errors) lines.push(`✖ [${e.rule}] ${e.message}${e.sample ? ` (${e.sample})` : ""}`);
  for (const w of result.warnings) lines.push(`⚠ [${w.rule}] ${w.message}${w.sample ? ` (${w.sample})` : ""}`);
  return lines.join("\n");
}
