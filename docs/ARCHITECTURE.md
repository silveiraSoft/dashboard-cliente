# Arquitectura

## Visión general

Ninguna pieza requiere servidores propios; todo corre en planes gratuitos:

| Pieza | Tecnología | Dónde corre |
|---|---|---|
| Portal | TypeScript + Vite (sin framework), CSS propio, fuentes IBM Plex autoalojadas | GitHub Pages (estático) |
| Conector | Servidor MCP en TypeScript (SDK MCP v2, stdio), empaquetado con esbuild | PC de cada persona, dentro de Claude Desktop |
| Pasarela | `apps/gateway`: API HTTP sin servidor + KV (publicadores) | Cloudflare Workers (gratis) |
| Publicación | `packages/publisher`: catálogo, commits atómicos, permisos por publicador, duplicados | Importado por la pasarela y el conector |
| Núcleo compartido | `packages/core`: esquemas zod, validación de HTML (parse5), datos sensibles, CSP | Importado por portal, build, pasarela y MCP |

El repositorio de GitHub es la "base de datos": `content/catalog.json` (metadatos) y
`content/dashboards/<slug>.html` (contenido). Git aporta historial, auditoría y reversión gratis.

## Flujo de publicación (clientes, vía pasarela)

```mermaid
sequenceDiagram
  actor U as Cliente
  participant C as Claude Desktop
  participant M as MCP local
  participant W as Pasarela (Worker)
  participant G as API GitHub
  participant A as GitHub Actions
  U->>C: "Publica el borrador ventas"
  C->>U: pregunta nombre, descripción, fecha de corte
  C->>M: dashboards_create_from_folder(dry_run)
  M->>M: empaqueta carpeta + valida HTML + revisa duplicados
  C->>U: resumen + confirmación
  C->>M: dashboards_create_from_folder(dry_run=false)
  M->>W: POST /v1/dashboards (Bearer clave del cliente)
  W->>W: clave → publicador; fuerza su cliente; esquemas, metadatos, duplicados, límite/hora
  W->>G: commit atómico (solo content/)
  G->>A: push a main
  A->>A: valida cada HTML; los inválidos quedan fuera (cuarentena)
  M->>M: mueve la carpeta a dashboards/<slug> (la anterior a historial/)
  M-->>C: URL de la card
```

## Flujo de publicación (dueño, GitHub directo)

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

## Idiomas (ES/EN)

- Portal: diccionario en `apps/web/src/i18n.ts`; la preferencia se guarda en el navegador o llega por
  `#/?lang=en`. `<html lang>` se actualiza para lectores de pantalla.
- Catálogo: cada dashboard tiene `lang` (idioma de título/descripción) y `translations.{es,en}`.
- Dashboards: el portal envía el idioma al visor y este lo inyecta como `window.PORTAL_LANG`. Al cambiar de
  idioma, el dashboard se vuelve a pintar. Los dashboards de plantilla guardan cada texto como `{ es, en }`.

## Datos desde Excel

```mermaid
flowchart LR
  X["Excel del dashboard<br/>mes | segmento | medidas"] --> R["dashboards_update_data<br/>(dry run → resumen)"]
  R -->|confirmación| U["Reemplaza solo el bloque<br/>script#dashboard-spec"]
  U --> V["Validación de seguridad"] --> C["Commit → Actions → Pages"]
```

## Modelo de datos

```ts
Catalog = { version: 1, updatedAt: ISODateTime, dashboards: DashboardMeta[] }  // máx. 500
DashboardMeta = {
  slug: string            // ^[a-z0-9]+(-[a-z0-9]+)*$, 3–64
  title: string           // ≤120
  client: string          // ≤80
  description: string     // ≤400
  lang: "es" | "en"       // idioma de title/description
  translations?: { es?: {title, description}, en?: {title, description} }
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
