# Arquitectura

## Visión general

El sistema tiene tres piezas y ninguna requiere servidores propios:

| Pieza | Tecnología | Dónde corre |
|---|---|---|
| Portal | TypeScript + Vite (sin framework), CSS propio, fuentes IBM Plex autoalojadas | GitHub Pages (estático) |
| Conector | Servidor MCP en TypeScript (SDK MCP v2, stdio), empaquetado con esbuild | PC del usuario, dentro de Claude Desktop |
| Núcleo compartido | `packages/core`: esquemas zod, validación de HTML (parse5), datos sensibles, CSP | Importado por portal, build y MCP |

El repositorio de GitHub es la "base de datos": `content/catalog.json` (metadatos) y
`content/dashboards/<slug>.html` (contenido). Git aporta historial, auditoría y reversión gratis.

## Flujo de publicación

```mermaid
sequenceDiagram
  actor U as Usuario
  participant C as Claude Desktop
  participant M as MCP local
  participant G as API GitHub
  participant A as GitHub Actions
  participant P as GitHub Pages
  U->>C: "Actualiza ventas con este Excel"
  C->>M: dashboards_read_spreadsheet / dashboards_get(include_html)
  C->>C: genera HTML con los datos nuevos
  C->>M: dashboards_validate_html
  C->>U: resumen + confirmación
  U->>C: aprueba
  C->>M: dashboards_update(slug, html)
  M->>M: valida esquema + seguridad + términos bloqueados
  M->>G: blobs → tree → commit → PATCH ref (force:false)
  G-->>M: 422 si la rama avanzó → reintento
  G->>A: push a main
  A->>A: npm test + build:content (re-valida, verifica SHA-256) + vite build
  A->>P: deploy-pages
  M-->>C: URL del tablero
```

## Flujo de visualización

```mermaid
flowchart TB
  B["Navegador"] -->|GET| I["index.html + assets<br/>CSP: script-src 'self'"]
  I -->|fetch| CAT["data/catalog.json"]
  I -->|"#/d/slug → fetch"| DJ["data/d/slug.json<br/>{ slug, html }"]
  I -->|"iframe sandbox=allow-scripts<br/>(origen opaco)"| VW["viewer.html<br/>CSP sin red, CDNs permitidos"]
  I -.postMessage(html).-> VW
  VW -->|"iframe srcdoc (hereda CSP y sandbox)"| D["Tablero"]
```

- Rutas con hash (`#/`, `#/d/<slug>`): funcionan en GitHub Pages sin reescrituras de servidor.
- Los filtros viven en la URL (`#/?q=…&cliente=…&desde=…&hasta=…`), así un listado filtrado se puede
  compartir; "Todos los tableros" vuelve conservando los filtros.
- Fechas: `updatedAt` se guarda en UTC (ISO-8601) y se muestra y filtra en la zona del visitante;
  `dataAsOf` (fecha de corte) es una fecha sin hora.

## Modelo de datos

```ts
Catalog = { version: 1, updatedAt: ISODateTime, dashboards: DashboardMeta[] }  // máx. 500
DashboardMeta = {
  slug: string            // ^[a-z0-9]+(-[a-z0-9]+)*$, 3–64
  title: string           // ≤120
  client: string          // ≤80
  description: string     // ≤400
  tags: string[]          // ≤8, cada una ≤24
  dataAsOf?: "AAAA-MM-DD"
  createdAt, updatedAt: ISODateTime
  htmlSha256: hex64       // integridad: el build lo verifica
  htmlBytes: number       // ≤ 3 MB
}
```

## Decisiones clave

- [ADR 0001](adr/0001-sitio-estatico-github-pages.md): sitio estático en GitHub Pages.
- [ADR 0002](adr/0002-mcp-local-commits-github.md): MCP local que escribe por commits.
- [ADR 0003](adr/0003-visor-aislado.md): visor aislado (sandbox + CSP + HTML dentro de JSON).
- [ADR 0004](adr/0004-typescript-sin-framework.md): TypeScript sin framework en el portal.

## Diseño visual

Plan aplicado con la skill `frontend-design` (skills.sh, anthropics/skills):

- **Tema**: catálogo técnico de tableros. Base fría "niebla" (`#edf1f3`), tinta petróleo (`#13232e`),
  acento petróleo (`#0e6b74`) para interacción y ocre (`#a8650c`) solo para "actualizado hace poco".
- **Tipografía**: IBM Plex Sans (texto) + IBM Plex Sans Condensed (títulos: más títulos por fila).
- **Elemento memorable**: la línea de tiempo de actualizaciones (cada punto es un tablero, color =
  cliente, el rango filtrado sombreado). El resto se mantiene sobrio.
- **Tarjetas como fichas**: lomo de color del cliente, fecha de actualización como dato principal del pie.
- Colores de cliente con la paleta categórica validada para daltonismo (skill `dataviz`), orden fijo.
- Modo oscuro seleccionado (no invertido), foco visible, `prefers-reduced-motion`, `forced-colors`.
