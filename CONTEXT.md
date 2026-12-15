# Contexto del proyecto — dashboard-cliente

Documento vivo para retomar el trabajo en futuras sesiones (humanas o con Claude).

## Objetivo
Portal web público y gratuito que muestra dashboards interactivos en tarjetas (nombre, cliente, fecha de
actualización) con filtros por nombre, cliente y rango de fechas. Los dashboards se gestionan (CRUD) en
lenguaje natural desde Claude Desktop mediante un servidor MCP. Los datos de origen salen de Excel.

## Estado (v1.0.0 — 2026-12-15)
- Portal, conector MCP, 7 dashboards ficticios, pruebas unitarias (36), smoke del MCP y e2e (20, escritorio
  y móvil) en verde. `npm audit --omit=dev`: 0 vulnerabilidades.
- Publicación: GitHub Pages vía Actions (`.github/workflows/deploy.yml`).
- Repo: https://github.com/silveiraSoft/dashboard-cliente (público). Portal: https://silveirasoft.github.io/dashboard-cliente/
- GitHub Pages: Source = GitHub Actions (activado por el usuario el 2026-12-15).

## Decisiones (ver docs/adr)
1. Sitio estático en GitHub Pages; el repo es la base de datos (catálogo + HTML).
2. MCP local por stdio que publica con commits atómicos (token fine-grained de un repo).
3. Visor aislado: HTML dentro de JSON → iframe sandbox de origen opaco → srcdoc con CSP sin red.
4. TypeScript sin framework; `packages/core` compartido (esquemas, validación, política).

## Restricciones acordadas
- Nada de datos ni nombres de empresas reales en la v1 (clientes "Demo …", cifras sintéticas con semilla).
- Términos reales prohibidos → `BLOCKED_TERMS` (secret de Actions + config local), nunca en el repo.
- Unidades: métricas con equivalente imperial cuando aplica (km/mi, L/gal, kg/lb).

## Skills usadas (instaladas en .claude/skills desde skills.sh)
| Skill | Origen | Uso |
|---|---|---|
| frontend-design | anthropics/skills | Plan visual del portal (paleta, tipografía, elemento memorable) |
| web-design-guidelines | vercel-labs/agent-skills | Revisión de accesibilidad/UX del portal |
| mcp-builder | anthropics/skills | Diseño del MCP (SDK v2, nombres, anotaciones, errores, smoke test) |
| dataviz (integrada) | Claude | Paleta categórica validada, marcas, tooltip, tabla alternativa |
Reinstalar/actualizar: `npx skills add https://github.com/anthropics/skills --skill frontend-design --skill mcp-builder -a claude-code` y
`npx skills add https://github.com/vercel-labs/agent-skills --skill web-design-guidelines -a claude-code`.

## Próximos pasos sugeridos
- Enlazar el repo, activar Pages (Source: GitHub Actions), crear el token e instalar la extensión `.mcpb`.
- Agregar `BLOCKED_TERMS` como secret y reglas de rama (sin borrado ni force push).
- Si se publican datos reales sensibles: control de acceso (Cloudflare Pages + Access, o portal privado).
- Evaluaciones del MCP (10 preguntas, guía mcp-builder) con datos reales.
