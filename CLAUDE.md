# Instrucciones para Claude en este repositorio

- Lee `CONTEXT.md` al empezar y actualízalo al terminar un cambio relevante.
- Idioma de la UI, mensajes y documentación: español.
- Nunca agregues datos o nombres de empresas reales; los ejemplos usan clientes "Demo …".
- Reglas de seguridad en `packages/core` (policy.ts, validate-html.ts, sensitive.ts): cualquier cambio
  debe ir con pruebas en `packages/core/test` y, si afecta al visor, en `tests/e2e`.
- El portal no usa `innerHTML` con datos: construye DOM con `h()` (apps/web/src/dom.ts).
- No debilites la CSP del portal (`PORTAL_CSP`) ni el sandbox del visor.
- Antes de terminar: `npm run typecheck && npm test && npm run build && npm run smoke:mcp && npm run test:e2e`.
- Skills útiles en `.claude/skills`: frontend-design, web-design-guidelines, mcp-builder.
