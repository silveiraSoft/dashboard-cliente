import { defineConfig, type Plugin } from "vite";
import { PORTAL_CSP } from "@dashboards/core/policy";

/** Inyecta la CSP del portal (única fuente: packages/core/src/policy.ts). */
function cspPlugin(): Plugin {
  return {
    name: "portal-csp",
    apply: "build",
    transformIndexHtml(html) {
      return html.replace(
        "<!--CSP-->",
        `<meta http-equiv="Content-Security-Policy" content="${PORTAL_CSP}">`
      );
    }
  };
}

export default defineConfig({
  // Rutas relativas: el sitio funciona en https://<usuario>.github.io/<repo>/ y en un dominio propio.
  base: "./",
  plugins: [cspPlugin()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    assetsInlineLimit: 0,
    sourcemap: false,
    target: "es2022"
  },
  server: { port: 5173 }
});
