# Instrucciones para Claude en este repositorio

- Al empezar, lee `CONTEXT.private.md` si existe (contexto privado del dueño: NO está en Git; vive en su PC
  y en su Project de claude.ai). Al terminar un cambio relevante, actualízalo (estado, decisiones, historial).
  Nunca lo agregues a Git ni copies su contenido a archivos versionados.
- Idioma de la documentación y los mensajes: español. La interfaz y los dashboards son bilingües ES/EN:
  todo texto nuevo del portal va en `apps/web/src/i18n.ts` (es y en); en dashboards, como `{ es, en }`.
- Nunca agregues datos o nombres de empresas reales; los ejemplos usan clientes "Demo …".
- Reglas de seguridad en `packages/core` (policy.ts, validate-html.ts, sensitive.ts, dashboard-data.ts):
  cualquier cambio va con pruebas en `packages/core/test` y, si afecta al visor, en `tests/e2e`.
- El portal no usa `innerHTML` con datos: construye DOM con `h()` (apps/web/src/dom.ts).
- No debilites la CSP del portal (`PORTAL_CSP`) ni el sandbox del visor.
- Dashboards de plantilla: datos en `<script id="dashboard-spec" type="application/json">`; un Excel por
  dashboard con columnas `mes | segmento | medidas` (plantillas en `datos/plantillas`, `npm run demo:excel`).
- Antes de terminar: `npm run typecheck && npm test && npm run build && npm run smoke:mcp && npm run test:e2e`.
- Skills útiles en `.claude/skills`: frontend-design, web-design-guidelines, mcp-builder.
