# Portal de tableros (dashboard-cliente)

Portal web **público y gratuito** para publicar tableros de indicadores (dashboards) interactivos,
gestionado en lenguaje natural desde **Claude Desktop** mediante un **servidor MCP**.

- **Portal**: tarjetas con el nombre del tablero, el cliente y la fecha de actualización, filtros por
  nombre, cliente y rango de fechas, y una línea de tiempo de actualizaciones. Cada tablero se abre en
  un visor aislado.
- **Gestión desde Claude**: "crea un dashboard con este Excel", "actualiza el de ventas con los datos de
  noviembre", "¿qué dashboards tiene el cliente X?", "elimina el de inventario". El conector valida
  la seguridad del contenido y publica con un commit; el sitio se actualiza en 1–3 minutos.
- **Costo cero**: sitio estático en GitHub Pages (sin servidor, sin base de datos, sin cobro por visitas).

> Esta primera versión contiene **7 tableros de demostración con datos ficticios** (clientes
> "Demo Alfa Seguros", "Demo Beta Logística", etc.). No contiene datos ni nombres de empresas reales.

## Cómo funciona

```mermaid
flowchart LR
  subgraph PC["PC del usuario"]
    CD["Claude Desktop"] -- stdio --> MCP["dashboards-mcp-server<br/>(valida y hace commits)"]
    XL[("Excel / CSV<br/>carpeta de datos")] -. lectura acotada .-> MCP
  end
  MCP -- "API de GitHub<br/>token fine-grained (1 repo)" --> GH[("Repo GitHub<br/>content/catalog.json<br/>content/dashboards/*.html")]
  GH -- push a main --> GA["GitHub Actions<br/>tests + validación + build"]
  GA --> GP["GitHub Pages<br/>(sitio estático)"]
  V["Visitantes"] --> GP
```

1. Quien gestiona los tableros conversa con Claude Desktop (con su cuenta de Claude). Claude genera el
   HTML del tablero a partir del Excel y llama a las herramientas del conector.
2. El conector valida el HTML (sin red, sin scripts de orígenes no permitidos, sin secretos, sin términos
   bloqueados, tamaño) y crea **un commit atómico** con el HTML y el catálogo.
3. GitHub Actions vuelve a validar todo, compila el portal y lo publica en GitHub Pages.
4. El portal muestra el tablero dentro de un `iframe` **sandbox** de origen opaco con una CSP sin red.

Más detalle en [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Estructura

```
dashboard-cliente/
├── apps/
│   ├── web/                 Portal (Vite + TypeScript, sin framework)
│   └── mcp-server/          Servidor MCP (TypeScript, SDK MCP v2) + extensión .mcpb
├── packages/core/           Esquemas, validación de HTML, detección de datos sensibles, política CSP
├── content/
│   ├── catalog.json         Catálogo (fuente de verdad de los metadatos)
│   └── dashboards/*.html    HTML de cada tablero
├── scripts/
│   ├── build-content.ts     Valida content/ y genera los datos publicados + visor
│   ├── generate-demo-dashboards.ts   Genera los 7 tableros ficticios
│   └── demo/                Runtime SVG/JS y estilos de los tableros de demo
├── tests/e2e/               Pruebas de extremo a extremo (Playwright), incluidas las de seguridad
├── docs/                    Arquitectura, seguridad, configuración del MCP, despliegue, ADRs
├── .github/workflows/       Publicación en Pages (deploy.yml) y CI (ci.yml)
├── .claude/skills/          Skills instaladas desde skills.sh para trabajar en el proyecto
├── CONTEXT.md               Contexto del proyecto para futuras sesiones
└── CLAUDE.md                Instrucciones para Claude Code en este repo
```

## Requisitos

- Node.js 20.19+ (recomendado 22 LTS) y npm 10+.
- Cuenta de GitHub (repositorio **público** para GitHub Pages gratis).
- Claude Desktop para gestionar los tableros.

## Comandos

| Comando | Qué hace |
|---|---|
| `npm install` | Instala dependencias (workspaces). |
| `npm run dev` | Portal en modo desarrollo en http://localhost:5173 |
| `npm run build:site` | Valida `content/` y compila el portal en `apps/web/dist` |
| `npm run preview` | Sirve el portal compilado en http://localhost:4173 |
| `npm run build:mcp` | Compila el servidor MCP en `apps/mcp-server/dist/index.js` |
| `npm run pack:mcpb -w apps/mcp-server` | Genera la extensión `dashboards-portal.mcpb` para Claude Desktop |
| `npm test` | Pruebas unitarias (core + MCP contra un GitHub simulado) |
| `npm run smoke:mcp` | Arranca el MCP compilado y recorre el CRUD completo por stdio |
| `npm run test:e2e` | Pruebas de navegador (catálogo, filtros, visor, XSS, aislamiento, CSP) |
| `npm run typecheck` | Comprobación de tipos de todos los paquetes |
| `npm run demo:generate` | Regenera los tableros ficticios y el catálogo |

## Guías

- [Conectar Claude Desktop y gestionar tableros](docs/MCP-SETUP.md)
- [Publicación en GitHub Pages](docs/DEPLOY.md)
- [Cómo debe ser el HTML de un tablero](docs/AUTHORING.md)
- [Seguridad y modelo de amenazas](docs/SECURITY.md)
- [Decisiones de arquitectura (ADR)](docs/adr/)

## Importante sobre la privacidad

El portal es **público**: cualquiera con la URL ve todos los tableros (no se indexa en buscadores,
pero no hay login). Publica solo datos agregados que puedan ser públicos. Configura `BLOCKED_TERMS`
con nombres reales que nunca deben aparecer. Si más adelante necesitas restringir el acceso, revisa
la sección "Evolución" de [docs/SECURITY.md](docs/SECURITY.md).
