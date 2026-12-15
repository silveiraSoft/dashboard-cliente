/**
 * Empaquetador de carpetas de dashboard.
 *
 * Un dashboard puede trabajarse como una carpeta con un archivo principal `index.html` y sus
 * archivos relacionados (CSS, JS, imágenes, fuentes, datos JSON/CSV). El portal muestra cada
 * dashboard en un visor aislado SIN red y sin acceso a archivos relativos, así que antes de
 * publicar se convierte la carpeta en UN solo HTML autocontenido:
 *
 *  - <link rel="stylesheet" href="x.css">     -> <style> con el CSS (y sus url() como data:)
 *  - <script src="app.js">                    -> <script> inline
 *  - <img src="logo.png">, iconos, fuentes    -> data: URIs
 *  - fetch("datos.json") / fetch("ventas.csv")  -> se sirven desde memoria con un pequeño shim
 *
 * Las URLs absolutas (https://cdn...) no se tocan: las decide la validación de seguridad.
 * Ninguna ruta puede salir de la carpeta (.. o enlaces simbólicos).
 */
import { readFile, readdir, realpath, stat } from "node:fs/promises";
import { extname, join, posix, relative, sep } from "node:path";
import { defaultTreeAdapter, parse, serialize } from "parse5";
import { byteLength, LIMITS } from "@dashboards/core";

const HTML_NS = "http://www.w3.org/1999/xhtml";
const MAX_FILES = 300;
const MAX_SOURCE_BYTES = 25 * 1024 * 1024;

const MIME: Record<string, string> = {
  ".html": "text/html",
  ".htm": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".json": "application/json",
  ".geojson": "application/json",
  ".csv": "text/csv",
  ".tsv": "text/tab-separated-values",
  ".txt": "text/plain",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf"
};
const TEXT_EXT = new Set([".html", ".htm", ".css", ".js", ".mjs", ".json", ".geojson", ".csv", ".tsv", ".txt", ".svg"]);
const DATA_EXT = new Set([".json", ".geojson", ".csv", ".tsv", ".txt"]);

export interface BundleResult {
  html: string;
  entry: string;
  inlined: { styles: string[]; scripts: string[]; assets: string[]; dataFiles: string[] };
  unused: string[];
  warnings: string[];
  sourceBytes: number;
  bytes: number;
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
  content?: P5Node;
  value?: string;
  parentNode?: P5Node | null;
}

/** Carpeta segura dentro del directorio de trabajo. */
export async function resolveFolder(workDir: string, folder: string): Promise<string> {
  const candidate = join(workDir, folder);
  let real: string;
  try {
    real = await realpath(candidate);
  } catch {
    throw new Error(`No existe la carpeta "${folder}" dentro de la carpeta de trabajo. Usa dashboards_list_local_folders para ver las disponibles.`);
  }
  const rel = relative(workDir, real);
  if (rel === "" || rel.startsWith("..") || rel.split(sep).includes("..") || /^[a-zA-Z]:/.test(rel)) {
    throw new Error("Solo se pueden publicar carpetas que estén dentro de la carpeta de trabajo configurada (DASHBOARDS_DATA_DIR).");
  }
  if (!(await stat(real)).isDirectory()) throw new Error(`"${folder}" no es una carpeta.`);
  return real;
}

/** Lista los archivos de la carpeta (sin ocultos), con límites de cantidad y tamaño. */
async function listFiles(root: string): Promise<Map<string, { abs: string; size: number }>> {
  const out = new Map<string, { abs: string; size: number }>();
  let total = 0;
  async function walk(dir: string, depth: number): Promise<void> {
    if (depth > 6) return;
    for (const e of await readdir(dir, { withFileTypes: true })) {
      if (e.name.startsWith(".") || e.name.startsWith("~$") || e.name === "node_modules") continue;
      const abs = join(dir, e.name);
      if (e.isDirectory()) await walk(abs, depth + 1);
      else if (e.isFile()) {
        const real = await realpath(abs);
        if (relative(root, real).startsWith("..")) continue; // enlace que sale de la carpeta
        const s = await stat(real);
        total += s.size;
        if (out.size >= MAX_FILES) throw new Error(`La carpeta tiene más de ${MAX_FILES} archivos. Deja solo lo que usa el dashboard.`);
        if (total > MAX_SOURCE_BYTES) throw new Error("La carpeta pesa más de 25 MB. Quita archivos que el dashboard no usa o agrega los datos.");
        out.set(relative(root, abs).split(sep).join("/"), { abs: real, size: s.size });
      }
    }
  }
  await walk(root, 0);
  return out;
}

function isRelativeRef(url: string): boolean {
  const u = url.trim();
  if (!u || u.startsWith("#") || u.startsWith("//")) return false;
  return !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(u);
}

/** Resuelve una referencia relativa (respecto al archivo que la contiene) a una clave de la carpeta. */
function resolveRef(fromFile: string, ref: string): string | null {
  const clean = decodeURIComponent(ref.trim().split(/[?#]/)[0] ?? "");
  if (!clean) return null;
  const base = clean.startsWith("/") ? "" : posix.dirname(fromFile);
  const joined = posix.normalize(posix.join(base, clean.replace(/^\/+/, "")));
  if (joined.startsWith("..") || joined.startsWith("/")) return null;
  return joined;
}

function attr(n: P5Node, name: string): string | undefined {
  return n.attrs?.find((a) => a.name === name)?.value;
}
function setAttr(n: P5Node, name: string, value: string): void {
  const a = n.attrs?.find((x) => x.name === name);
  if (a) a.value = value;
  else (n.attrs ??= []).push({ name, value });
}
function removeAttr(n: P5Node, name: string): void {
  n.attrs = (n.attrs ?? []).filter((a) => a.name !== name);
}
function textContent(n: P5Node): string {
  return (n.childNodes ?? []).map((c) => (c.nodeName === "#text" ? (c.value ?? "") : "")).join("");
}
function setText(n: P5Node, text: string): void {
  for (const c of [...(n.childNodes ?? [])]) defaultTreeAdapter.detachNode(c as never);
  defaultTreeAdapter.insertText(n as never, text);
}
function walk(n: P5Node, fn: (x: P5Node) => void): void {
  fn(n);
  for (const c of [...(n.childNodes ?? [])]) walk(c, fn);
  if (n.content) walk(n.content, fn);
}

/** Evita que el contenido inline cierre el <script> o <style> antes de tiempo. */
const safeScript = (js: string) => js.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
const safeStyle = (css: string) => css.replace(/<\/(style)/gi, "<\\/$1");

export async function bundleFolder(folderAbs: string, entryName = "index.html"): Promise<BundleResult> {
  const files = await listFiles(folderAbs);
  const entry = files.has(entryName) ? entryName : [...files.keys()].find((k) => /(^|\/)index\.html?$/i.test(k));
  if (!entry) throw new Error('La carpeta no tiene un archivo principal "index.html".');
  const used = new Set<string>([entry]);
  const warnings: string[] = [];
  const inlined = { styles: [] as string[], scripts: [] as string[], assets: [] as string[], dataFiles: [] as string[] };
  const cache = new Map<string, Buffer>();

  const read = async (key: string): Promise<Buffer> => {
    const f = files.get(key);
    if (!f) throw new Error(`missing:${key}`);
    if (!cache.has(key)) cache.set(key, await readFile(f.abs));
    return cache.get(key)!;
  };
  const mimeOf = (key: string) => MIME[extname(key).toLowerCase()] ?? "application/octet-stream";
  const dataUri = async (key: string) => `data:${mimeOf(key)};base64,${(await read(key)).toString("base64")}`;

  /** Reescribe url(...) relativos de un CSS a data: URIs, e incrusta @import relativos (1 nivel). */
  const rewriteCss = async (css: string, fromFile: string, depth = 0): Promise<string> => {
    let out = css;
    if (depth < 2) {
      const imports = [...out.matchAll(/@import\s+(?:url\()?\s*["']?([^"')\s;]+)["']?\s*\)?\s*;/gi)];
      for (const m of imports) {
        const ref = m[1] ?? "";
        if (!isRelativeRef(ref)) continue;
        const key = resolveRef(fromFile, ref);
        if (key && files.has(key)) {
          used.add(key);
          out = out.replace(m[0], await rewriteCss((await read(key)).toString("utf8"), key, depth + 1));
        } else warnings.push(`No se encontró el CSS importado "${ref}" (desde ${fromFile}).`);
      }
    }
    const urls = [...out.matchAll(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi)];
    for (const m of urls) {
      const ref = m[2] ?? "";
      if (!isRelativeRef(ref)) continue;
      const key = resolveRef(fromFile, ref);
      if (key && files.has(key)) {
        used.add(key);
        inlined.assets.push(key);
        out = out.split(m[0]).join(`url("${await dataUri(key)}")`);
      } else warnings.push(`No se encontró el recurso "${ref}" usado en el CSS de ${fromFile}.`);
    }
    return out;
  };

  const doc = parse((await read(entry)).toString("utf8")) as unknown as P5Node;
  const nodes: P5Node[] = [];
  walk(doc, (n) => {
    if (n.tagName) nodes.push(n);
  });
  let scriptText = "";

  for (const n of nodes) {
    const tag = n.tagName!;
    if (tag === "link") {
      const rel = (attr(n, "rel") ?? "").toLowerCase();
      const href = attr(n, "href") ?? "";
      if (!isRelativeRef(href)) continue;
      const key = resolveRef(entry, href);
      if (!key || !files.has(key)) {
        warnings.push(`No se encontró "${href}" (<link rel="${rel}">). Se quitó.`);
        defaultTreeAdapter.detachNode(n as never);
        continue;
      }
      used.add(key);
      if (rel.includes("stylesheet")) {
        const style = defaultTreeAdapter.createElement("style", HTML_NS as never, []) as unknown as P5Node;
        const media = attr(n, "media");
        if (media) setAttr(style, "media", media);
        setText(style, safeStyle(await rewriteCss((await read(key)).toString("utf8"), key)));
        defaultTreeAdapter.insertBefore(n.parentNode as never, style as never, n as never);
        defaultTreeAdapter.detachNode(n as never);
        inlined.styles.push(key);
      } else if (/icon|preload|manifest/.test(rel)) {
        if (rel.includes("icon")) {
          setAttr(n, "href", await dataUri(key));
          inlined.assets.push(key);
        } else defaultTreeAdapter.detachNode(n as never);
      }
    } else if (tag === "script") {
      const src = attr(n, "src");
      if (src !== undefined && isRelativeRef(src)) {
        const key = resolveRef(entry, src);
        if (!key || !files.has(key)) {
          throw new Error(`El index.html usa el script "${src}" pero no está en la carpeta.`);
        }
        used.add(key);
        const js = (await read(key)).toString("utf8");
        if ((attr(n, "type") ?? "").toLowerCase() === "module" && /^\s*import\s[^;]*?from\s*["']\.{0,2}\//m.test(js)) {
          throw new Error(`"${src}" es un módulo que importa otros archivos locales. Únelos en un solo archivo JS (o en el index.html) y vuelve a intentarlo.`);
        }
        removeAttr(n, "src");
        removeAttr(n, "integrity");
        removeAttr(n, "crossorigin");
        setText(n, safeScript(js));
        scriptText += js;
        inlined.scripts.push(key);
      } else if (src === undefined) {
        const t = (attr(n, "type") ?? "").toLowerCase();
        if (!t || t.includes("javascript") || t === "module") scriptText += textContent(n);
      }
    } else if (tag === "style") {
      const css = textContent(n);
      const out = await rewriteCss(css, entry);
      if (out !== css) setText(n, safeStyle(out));
    } else {
      for (const name of ["src", "poster", "data-src"]) {
        const v = attr(n, name);
        if (v === undefined || !isRelativeRef(v)) continue;
        if (!["img", "source", "video", "audio", "track", "input", "image", "use"].includes(tag)) continue;
        const key = resolveRef(entry, v);
        if (key && files.has(key)) {
          used.add(key);
          setAttr(n, name, await dataUri(key));
          inlined.assets.push(key);
        } else warnings.push(`No se encontró la imagen o medio "${v}".`);
      }
      const srcset = attr(n, "srcset");
      if (srcset && (tag === "img" || tag === "source")) {
        const parts = await Promise.all(
          srcset.split(",").map(async (p) => {
            const [u = "", d = ""] = p.trim().split(/\s+/);
            const key = isRelativeRef(u) ? resolveRef(entry, u) : null;
            if (key && files.has(key)) {
              used.add(key);
              return `${await dataUri(key)} ${d}`.trim();
            }
            return p.trim();
          })
        );
        setAttr(n, "srcset", parts.join(", "));
      }
      const styleAttr = attr(n, "style");
      if (styleAttr && /url\(/i.test(styleAttr)) setAttr(n, "style", await rewriteCss(styleAttr, entry));
    }
  }

  // Archivos de datos referenciados desde el código (fetch("datos.json"), d3.csv("ventas.csv")...).
  const dataFiles: Record<string, { t: string; d: string; b64?: true }> = {};
  for (const [key] of files) {
    const ext = extname(key).toLowerCase();
    if (!DATA_EXT.has(ext)) continue;
    const name = posix.basename(key);
    if (scriptText.includes(key) || scriptText.includes(name)) {
      const buf = await read(key);
      dataFiles[key] = { t: mimeOf(key), d: buf.toString("utf8") };
      if (name !== key && !dataFiles[name]) dataFiles[name] = dataFiles[key]!;
      used.add(key);
      inlined.dataFiles.push(key);
    }
  }
  if (Object.keys(dataFiles).length) {
    const head = nodes.find((n) => n.tagName === "head") ?? (doc as P5Node);
    const holder = defaultTreeAdapter.createElement("script", HTML_NS as never, [
      { name: "id", value: "dashboard-files" },
      { name: "type", value: "application/json" }
    ] as never) as unknown as P5Node;
    setText(holder, JSON.stringify(dataFiles).replace(/</g, "\\u003c").replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029"));
    const shim = defaultTreeAdapter.createElement("script", HTML_NS as never, []) as unknown as P5Node;
    setText(
      shim,
      `(function(){var F=JSON.parse(document.getElementById("dashboard-files").textContent),of=window.fetch;` +
        `function k(u){var s=String(u&&u.url||u).split(/[?#]/)[0].replace(/^\\.?\\/+/,"");return Object.prototype.hasOwnProperty.call(F,s)?s:null}` +
        `window.fetch=function(u,o){var x=k(u);if(x){var f=F[x];return Promise.resolve(new Response(f.d,{status:200,headers:{"Content-Type":f.t}}))}` +
        `return of?of.apply(this,arguments):Promise.reject(new TypeError("offline"))};})();`
    );
    const first = head.childNodes?.[0];
    if (first) {
      defaultTreeAdapter.insertBefore(head as never, holder as never, first as never);
      defaultTreeAdapter.insertBefore(head as never, shim as never, first as never);
    } else {
      defaultTreeAdapter.appendChild(head as never, holder as never);
      defaultTreeAdapter.appendChild(head as never, shim as never);
    }
  }

  const html = serialize(doc as never);
  const bytes = byteLength(html);
  const unused = [...files.keys()].filter((k) => !used.has(k) && !/\.(md|xlsx?|docx?|pdf)$/i.test(k));
  if (bytes > LIMITS.maxHtmlBytes)
    warnings.push(`El HTML empaquetado pesa ${(bytes / 1024 / 1024).toFixed(2)} MB (máximo ${LIMITS.maxHtmlBytes / 1024 / 1024} MB): optimiza imágenes o agrega los datos.`);
  for (const [k, f] of files) if (used.has(k) && !TEXT_EXT.has(extname(k).toLowerCase()) && f.size > 500 * 1024) warnings.push(`"${k}" pesa ${(f.size / 1024).toFixed(0)} KB; considera optimizarlo.`);
  const sourceBytes = [...files.values()].reduce((a, f) => a + f.size, 0);
  return { html, entry, inlined, unused, warnings, sourceBytes, bytes };
}
