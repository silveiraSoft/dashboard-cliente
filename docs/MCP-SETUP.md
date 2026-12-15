# Conectar Claude Desktop con el portal

El conector (`dashboards-mcp-server`) se ejecuta **en tu PC**, dentro de Claude Desktop. No hay ningún
servidor público que reciba escrituras: el único que puede publicar es quien tenga el token de GitHub
configurado en su Claude Desktop.

## 1. Crear el token de GitHub (una vez)

1. GitHub → foto de perfil → **Settings** → **Developer settings** → **Personal access tokens** →
   **Fine-grained tokens** → **Generate new token**.
2. **Token name**: `claude-dashboards`. **Expiration**: 90 días (renuévalo al vencer).
3. **Resource owner**: tu cuenta (`silveiraSoft`).
4. **Repository access**: *Only select repositories* → `dashboard-cliente`.
5. **Permissions → Repository permissions**:
   - **Contents: Read and write** (obligatorio: leer y hacer commits).
   - **Actions: Read-only** (opcional: para que Claude te diga si ya se publicó).
   - Metadata: Read-only (se agrega solo).
6. **Generate token** y cópialo (empieza por `github_pat_`). No lo pegues en chats ni en archivos del repo.

> Si el token se filtra: GitHub → Fine-grained tokens → **Revoke**. Como solo tiene acceso a este repo
> y el historial de Git conserva todo, el daño posible es limitado y reversible.

## 2. Instalar el conector en Claude Desktop

### Opción A (recomendada): extensión `.mcpb`

1. Descarga `dashboards-portal.mcpb` (está en `apps/mcp-server/dist/` tras ejecutar
   `npm run pack:mcpb -w apps/mcp-server`, o en la carpeta `release/` de este proyecto).
2. Ábrelo con doble clic (o Claude Desktop → **Settings → Extensions → Install extension…**).
3. Completa los campos:
   - **Token de GitHub**: el `github_pat_…` (se guarda cifrado en el llavero del sistema).
   - **Repositorio**: `silveiraSoft/dashboard-cliente`.
   - **URL pública del portal**: `https://silveirasoft.github.io/dashboard-cliente/`.
   - **Carpeta de Excel/CSV** (opcional): por ejemplo `C:\Dev\Claude\dashboard-cliente\datos`.
     El conector solo puede leer dentro de esa carpeta.
   - **Términos bloqueados** (opcional): nombres reales que nunca deben publicarse, separados por comas.
4. Activa la extensión. Claude Desktop usa su propio Node.js; no necesitas instalar nada más.

### Opción B: configuración manual (desarrolladores)

1. Compila: `npm install && npm run build:mcp`.
2. Abre Claude Desktop → **Settings → Developer → Edit Config** (en Windows el archivo es
   `%APPDATA%\Claude\claude_desktop_config.json`) y agrega:

```json
{
  "mcpServers": {
    "dashboards-portal": {
      "command": "node",
      "args": ["C:\\Dev\\Claude\\dashboard-cliente\\apps\\mcp-server\\dist\\index.js"],
      "env": {
        "GITHUB_TOKEN": "github_pat_…",
        "GITHUB_REPO": "silveiraSoft/dashboard-cliente",
        "SITE_URL": "https://silveirasoft.github.io/dashboard-cliente/",
        "DASHBOARDS_DATA_DIR": "C:\\Dev\\Claude\\dashboard-cliente\\datos",
        "BLOCKED_TERMS": "Nombre Real 1, Nombre Real 2"
      }
    }
  }
}
```

3. Reinicia Claude Desktop. En el chat, el ícono de herramientas debe mostrar **dashboards-portal**.

> En la opción B el token queda en texto plano en ese archivo: protégelo y no lo subas a Git. La
> opción A lo guarda en el llavero del sistema.

## 3. Usarlo en lenguaje natural

Ejemplos de lo que puedes pedir:

| Quieres… | Dile a Claude |
|---|---|
| Ver qué hay | "¿Qué dashboards hay publicados? Agrúpalos por cliente." |
| Filtrar | "Lista los dashboards de Demo Beta Logística actualizados desde noviembre." |
| Crear desde Excel | "Con el archivo `ventas/2026-11.xlsx` crea un dashboard de ventas por canal para el cliente Demo Gamma Retail, con KPIs, tendencia mensual y tabla. Datos al 30/11/2026." |
| Crear desde un adjunto | Adjunta el Excel al chat: "Crea un dashboard con este archivo para el cliente X." |
| Actualizar datos | "Actualiza el dashboard `ventas-por-canal` con los datos de diciembre de este Excel; conserva el diseño." |
| Cambiar metadatos | "Cambia la descripción de `operacion-de-flota` y agrega la etiqueta 'semanal'." |
| Eliminar | "Elimina el dashboard `inventario-por-bodega`." (Claude pedirá confirmación) |
| Saber si ya se publicó | "¿Ya está publicado el último cambio?" |

Flujo que sigue Claude (definido en las instrucciones del conector):
consulta la guía → lee los datos → genera el HTML → **valida** → te muestra un resumen y pide
confirmación → publica → te da el enlace. Claude Desktop te pedirá aprobar cada herramienta que
escribe (crear, actualizar, eliminar): revisa siempre antes de aprobar.

## Herramientas del conector

| Herramienta | Tipo | Descripción |
|---|---|---|
| `dashboards_list` | lectura | Lista y filtra (texto, cliente, fechas), con paginación |
| `dashboards_list_clients` | lectura | Clientes, número de tableros y última actualización |
| `dashboards_get` | lectura | Metadatos y, opcionalmente, el HTML actual |
| `dashboards_get_authoring_guide` | lectura | Reglas para generar el HTML |
| `dashboards_validate_html` | lectura | Valida un HTML sin publicar |
| `dashboards_publish_status` | lectura | Estado del despliegue en GitHub Actions |
| `dashboards_list_data_files` | lectura local | Excel/CSV de la carpeta de datos |
| `dashboards_read_spreadsheet` | lectura local | Lee un Excel/CSV (solo dentro de la carpeta) |
| `dashboards_create` | escritura | Publica un tablero nuevo |
| `dashboards_update` | escritura | Cambia HTML y/o metadatos |
| `dashboards_delete` | escritura destructiva | Elimina (requiere repetir el slug) |

## Solución de problemas

| Mensaje | Causa y solución |
|---|---|
| "El conector de dashboards no está configurado" | Falta o es inválido el token/repositorio. Revisa los campos de la extensión. |
| "GitHub rechazó el token (401)" | Token vencido o mal copiado. Genera uno nuevo. |
| "GitHub denegó el acceso (403)" | El token no tiene `Contents: Read and write` sobre este repo. |
| "No se publicó: el contenido no pasa las reglas de seguridad" | El HTML usa recursos no permitidos, contiene secretos o términos bloqueados. Pide a Claude que lo corrija según el detalle. |
| El tablero no cambia en el sitio | Espera 1–3 min; pregunta "¿ya está publicado?". Si el workflow falló, revisa la pestaña Actions del repo. |
| No aparece el conector | Reinicia Claude Desktop; en la opción B revisa la ruta a `dist/index.js` y que Node 20+ esté instalado. |
