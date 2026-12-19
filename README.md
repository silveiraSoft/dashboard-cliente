# Portal de tableros (dashboard-cliente)

Portal web **público y gratuito** para publicar tableros de indicadores (dashboards) interactivos,
gestionado en lenguaje natural desde **Claude Desktop** mediante un **servidor MCP**.

- **Portal**: tarjetas con el nombre del tablero, el cliente y la fecha de actualización, filtros por
  nombre, cliente y rango de fechas, y una línea de tiempo de actualizaciones. Cada tablero se abre en
  un visor aislado.
- **Español e inglés**: selector **ES / EN** en el portal; títulos, descripciones y el contenido de cada
  dashboard (KPIs, gráficos, tablas, CSV) cambian de idioma. Se recuerda la elección y se puede compartir
  un enlace en inglés con `#/?lang=en`.
- **Una carpeta por dashboard**: cada dashboard se trabaja como una carpeta con su `index.html` principal y
  sus archivos (CSS, JS, imágenes, datos). Desde Claude Desktop se publica la carpeta y se asocia a una card
  nueva o existente. El conector la empaqueta en un HTML seguro. Varias personas pueden publicar, cada una
  con su cuenta de Claude y su token, y cada card registra quién la publicó.
- **Un Excel por dashboard**: cada tablero tiene una plantilla (`datos/plantillas/<slug>.xlsx`). Con un Excel
  nuevo de la misma estructura, Claude actualiza los datos del tablero sin rehacer su diseño.
- **Gestión desde Claude**: "crea un dashboard con este Excel", "actualiza el de ventas con los datos de
  noviembre", "¿qué dashboards tiene el cliente X?", "elimina el de inventario". El conector valida
  la seguridad del contenido y publica con un commit; el sitio se actualiza en 1–3 minutos.
- **Costo cero**: sitio estático en GitHub Pages (sin servidor, sin base de datos, sin cobro por visitas).

> Esta primera versión contiene **7 tableros de demostración con datos ficticios** (clientes
> "Demo Alfa Seguros", "Demo Beta Logística", etc.). No contiene datos ni nombres de empresas reales.

## Cómo funciona

```mermaid
flowchart LR
  subgraph PC["PC de cada publicador"]
    CD["Claude Desktop"] -- stdio --> MCP["dashboards-mcp-server<br/>(empaqueta y valida)"]
    XL[("Carpeta de trabajo<br/>dashboards / borradores / fuentes / historial")] -. lectura acotada .-> MCP
  end
  MCP -- "HTTPS + archivo de credenciales" --> GW["Pasarela<br/>Cloudflare Worker<br/>(permisos por publicador)"]
  GW -- "API de GitHub<br/>token secreto (1 repo)" --> GH[("Repo GitHub<br/>content/catalog.json<br/>content/dashboards/*.html")]
  GH -- push a main --> GA["GitHub Actions<br/>tests + validación + build"]
  GA --> GP["GitHub Pages<br/>(sitio estático)"]
  V["Visitantes"] --> GP
```

1. Cada publicador conversa con Claude Desktop, con su propia cuenta de Claude. Claude genera el dashboard
   a partir del Excel, en una carpeta con su `index.html`.
2. El conector empaqueta la carpeta y valida el HTML: sin red, sin scripts de orígenes no permitidos, sin
   secretos, sin términos bloqueados y dentro del tamaño máximo.
3. El conector lo envía a la **pasarela** con el archivo de credenciales de esa persona. La pasarela aplica
   los permisos (su cliente, sus cards) y crea **un commit atómico**. Los publicadores no tienen acceso a
   GitHub.
4. GitHub Actions vuelve a validar todo: lo que no pasa queda fuera. Después compila el portal y lo publica
   en GitHub Pages.
5. El portal muestra el tablero dentro de un `iframe` **sandbox** de origen opaco con una CSP sin red.

Más detalle en [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Estructura

```
dashboard-cliente/
├── apps/
│   ├── web/                 Portal (Vite + TypeScript, sin framework)
│   ├── mcp-server/          Servidor MCP (TypeScript, SDK MCP v2) + extensión .mcpb
│   └── gateway/             Pasarela de publicación (Cloudflare Worker) para los clientes
├── packages/core/           Esquemas, validación de HTML, detección de datos sensibles, política CSP
├── packages/publisher/      Publicación: commits atómicos, permisos por publicador, duplicados
├── content/
│   ├── catalog.json         Catálogo (fuente de verdad de los metadatos)
│   └── dashboards/*.html    HTML de cada tablero
├── scripts/
│   ├── build-content.ts     Valida content/ y genera los datos publicados + visor
│   ├── generate-demo-dashboards.ts   Genera los 7 tableros ficticios (bilingües)
│   ├── export-excel-templates.ts     Genera un Excel plantilla por tablero
│   └── demo/                Runtime SVG/JS y estilos de los tableros de demo
├── datos/plantillas/        Un Excel por tablero (estructura para actualizarlo)
├── tests/e2e/               Pruebas de extremo a extremo (Playwright), incluidas las de seguridad
├── docs/                    Arquitectura, seguridad, configuración del MCP, despliegue, ADRs
├── .github/workflows/       Publicación en Pages (deploy.yml) y CI (ci.yml)
├── .claude/skills/          Skills instaladas desde skills.sh para trabajar en el proyecto
├── CLAUDE.md                Instrucciones para Claude en este repo
└── CONTEXT.private.md       Contexto PRIVADO (no se sube a GitHub; ver "Trabajar con Claude")
```

## Requisitos

- Node.js 20.19+ (recomendado 22 LTS) y npm 10+.
- Cuenta de GitHub (repositorio **público** para GitHub Pages gratis).
- Claude Desktop para gestionar los tableros.
- Cuenta gratuita de Cloudflare para la pasarela (solo si otras personas publican).

## Comandos

| Comando | Qué hace |
|---|---|
| `npm install` | Instala dependencias (workspaces). |
| `npm run dev` | Portal en modo desarrollo en http://localhost:5173 |
| `npm run build:site` | Valida `content/` y compila el portal en `apps/web/dist` |
| `npm run preview` | Sirve el portal compilado en http://localhost:4173 |
| `npm run build:mcp` | Compila el servidor MCP en `apps/mcp-server/dist/index.js` |
| `npm run pack:mcpb -w apps/mcp-server` | Genera la extensión `dashboards-portal.mcpb` para Claude Desktop |
| `npm test` | Pruebas unitarias (core, publicación, pasarela y MCP contra un GitHub simulado) |
| `npm run smoke:mcp` | Arranca el MCP compilado y recorre el CRUD completo por stdio (modo dueño, administrador y cliente) |
| `npm run gateway:admin-key -- --api-url <url>` | Genera tu credencial de administrador de la pasarela |
| `npm run gateway:deploy` | Despliega la pasarela en Cloudflare (ver [docs/PASARELA.md](docs/PASARELA.md)) |
| `npm run test:e2e` | Pruebas de navegador (catálogo, filtros, visor, XSS, aislamiento, CSP) |
| `npm run typecheck` | Comprobación de tipos de todos los paquetes |
| `npm run demo:generate` | Regenera los tableros ficticios y el catálogo |
| `npm run demo:excel` | Regenera las plantillas Excel (`datos/plantillas`) desde los tableros publicados |

## Actualizar un dashboard con un Excel nuevo

1. Parte de la plantilla del tablero: `datos/plantillas/<slug>.xlsx`. También puedes pedirle a Claude
   *"dame la estructura de datos de ventas-por-canal"*.
2. Reemplaza o agrega filas en la hoja **datos**: una fila por **mes** (AAAA-MM) y **segmento**, con una
   columna por medida. No cambies los nombres de las columnas (la hoja **diccionario** explica cada una).
3. Guarda el archivo en la carpeta de datos del conector (o adjúntalo al chat) y pide en Claude Desktop:
   *"Actualiza el dashboard ventas-por-canal con el archivo ventas-por-canal.xlsx"*.
4. Claude revisa el archivo, te muestra un resumen (meses antes y después, segmentos, advertencias) y publica
   cuando lo confirmas. El sitio se actualiza en 1–3 minutos.

## Trabajar con Claude en este proyecto

- `CLAUDE.md` (público) tiene las reglas del repositorio.
- `CONTEXT.private.md` es el contexto completo del proyecto (estado, decisiones, pendientes). Es **privado**:
  `.gitignore` lo excluye, así que solo existe en tu PC y en tu Project de claude.ai. GitHub no permite
  archivos privados dentro de un repositorio público. Si quieres respaldo con historial, guárdalo en un
  repositorio **privado** aparte (por ejemplo `dashboard-cliente-privado`).

## Guías

- [Guía para clientes: publicar desde Claude Desktop](docs/GUIA-CLIENTE.md)
- [Pasarela en Cloudflare y alta de publicadores (administrador)](docs/PASARELA.md)
- [Prueba de punta a punta con un publicador de prueba](docs/PRUEBA-PUBLICADOR.md)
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
