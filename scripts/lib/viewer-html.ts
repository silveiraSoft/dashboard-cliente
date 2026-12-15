/**
 * Documento visor aislado. El portal lo carga en <iframe sandbox="allow-scripts allow-downloads">,
 * por lo que se ejecuta en un origen opaco (sin cookies, sin almacenamiento, sin acceso al portal).
 * Recibe el HTML del dashboard por postMessage y lo pinta en un iframe srcdoc anidado, que hereda
 * la CSP de este documento (sin red, solo CDNs permitidos).
 *
 * Idioma: el portal envía `lang` ("es" | "en"); el visor lo expone al dashboard como
 * `window.PORTAL_LANG` (y `<html lang>`) insertando un pequeño script al inicio de <head>.
 */
import { VIEWER_CSP } from "@dashboards/core/policy";

export function viewerHtml(): string {
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${VIEWER_CSP}">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex, nofollow">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Visor de dashboard</title>
<style>
html,body{margin:0;height:100%;background:transparent;font:14px system-ui,sans-serif;color:#56636e}
iframe{display:block;border:0;width:100%;height:100%}
p{padding:24px}
</style>
</head>
<body>
<script>
(function () {
  "use strict";
  // Solo funciona aislado dentro del portal: si alguien lo abre directamente, no hace nada.
  if (window.origin !== "null" || window.parent === window) {
    var p = document.createElement("p");
    p.textContent = "Este visor solo funciona dentro del portal de dashboards.";
    document.body.appendChild(p);
    return;
  }
  var MAX = 3 * 1024 * 1024 * 2; // caracteres UTF-16 aprox. del límite de 3 MB
  window.addEventListener("message", function (ev) {
    if (ev.source !== window.parent) return;
    var d = ev.data;
    if (!d || d.type !== "render" || typeof d.html !== "string" || d.html.length > MAX) return;
    var old = document.querySelector("iframe");
    if (old) old.remove();
    var lang = d.lang === "en" ? "en" : "es";
    var boot = "<script>window.PORTAL_LANG=" + JSON.stringify(lang) + ";document.documentElement.lang=" + JSON.stringify(lang) + ";<\\/script>";
    var html = d.html;
    var m = /<head(\\s[^>]*)?>/i.exec(html);
    html = m ? html.slice(0, m.index + m[0].length) + boot + html.slice(m.index + m[0].length) : boot + html;
    var f = document.createElement("iframe");
    f.setAttribute("sandbox", "allow-scripts allow-downloads");
    f.setAttribute("referrerpolicy", "no-referrer");
    f.setAttribute("title", typeof d.title === "string" ? d.title.slice(0, 200) : "Dashboard");
    f.srcdoc = html;
    f.addEventListener("load", function () { window.parent.postMessage({ type: "viewer-rendered" }, "*"); });
    document.body.appendChild(f);
  });
  window.parent.postMessage({ type: "viewer-ready" }, "*");
})();
</script>
</body>
</html>
`;
}
