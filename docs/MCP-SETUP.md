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
   - **Carpeta de trabajo**: por ejemplo `C:\Dev\Claude\dashboard-cliente\datos`. Ahí van las carpetas
     de cada dashboard y los Excel. El conector solo puede leer y escribir dentro de esa carpeta.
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
| Actualizar datos con un Excel | "Actualiza el dashboard `ventas-por-canal` con el archivo `ventas-por-canal.xlsx`." (o adjunta el Excel al chat) |
| Ver la estructura del Excel | "¿Qué columnas necesita el Excel de `operacion-de-flota`?" / "Guárdame en CSV los datos actuales de `operacion-de-flota`." |
| Traducir | "Agrega el título y la descripción en inglés al dashboard `inventario-por-bodega`." |
| Cambiar metadatos | "Cambia la descripción de `operacion-de-flota` y agrega la etiqueta 'semanal'." |
| Eliminar | "Elimina el dashboard `inventario-por-bodega`." (Claude pedirá confirmación) |
| Saber si ya se publicó | "¿Ya está publicado el último cambio?" |

Flujo que sigue Claude (definido en las instrucciones del conector):
consulta la guía → lee los datos → genera el HTML → **valida** → te muestra un resumen y pide
confirmación → publica → te da el enlace. Claude Desktop te pedirá aprobar cada herramienta que
escribe (crear, actualizar, eliminar): revisa siempre antes de aprobar.

## Flujo principal: una carpeta por dashboard

Cada dashboard vive en una carpeta dentro de tu **carpeta de trabajo** (la que configuras en la extensión,
por ejemplo `C:\Dev\Claude\dashboard-cliente\datos`):

```
datos\
├── ventas-por-canal\        ← carpeta del dashboard
│   ├── index.html           ← archivo principal (obligatorio)
│   ├── estilos.css          ← opcional
│   ├── app.js               ← opcional
│   ├── datos.json / .csv    ← opcional (el código puede leerlos con fetch)
│   └── img\logo.png         ← opcional
└── ventas-por-canal.xlsx    ← la fuente de datos (Excel)
```

Al publicar, el conector **empaqueta** la carpeta en un solo HTML seguro, asocia ese HTML a una **card**
(título y cliente) y lo sube al portal.

| Quieres… | Dile a Claude |
|---|---|
| Crear el dashboard desde un Excel | "Con el Excel ventas-por-canal.xlsx crea un dashboard interactivo de ventas por canal y guárdalo en la carpeta ventas-por-canal." |
| Ajustarlo | "Cambia el gráfico de barras por uno de líneas y agrega un filtro por región; guarda los cambios en la misma carpeta." |
| Ver tus carpetas | "¿Qué carpetas de dashboards tengo listas?" |
| Subirlo como card nueva | "Publica la carpeta ventas-por-canal como un dashboard llamado 'Ventas por canal' del cliente Demo Gamma Retail." |
| Actualizar una card con una carpeta | "Actualiza el dashboard ventas-por-canal con el contenido de la carpeta ventas-por-canal." |
| Editar uno ya publicado | "Descarga el dashboard operacion-de-flota a una carpeta para editarlo." |
| Listar | "Lista los dashboards publicados" / "Lista solo los míos". |
| Eliminar | "Elimina el dashboard inventario-por-bodega." |

En cada publicación Claude primero hace una **revisión sin publicar**: te dice qué archivos incrustó, cuáles
no se usan, el tamaño final y si pasa la validación de seguridad. Publica solo cuando confirmas.

## Varias personas publicando

El conector está pensado para que otras personas publiquen sus propios dashboards desde **su propia cuenta
de Claude**. Cada persona instala la extensión con **su propio token de GitHub**. Cada card guarda quién la
publicó (`@usuario`), y el conector impide modificar o eliminar por error la card de otra persona, salvo
autorización expresa.

GitHub solo permite tokens *fine-grained* de otras personas sobre repositorios de una **organización**. Con
un repositorio personal (como `silveiraSoft/dashboard-cliente`), los colaboradores tendrían que usar tokens
*classic*, que dan acceso a todos sus repositorios. Por eso, para varios publicadores:

1. Crea una organización gratuita en GitHub (por ejemplo `tableros-demo`) y **transfiere** el repo
   (Settings → General → Transfer). GitHub redirige la dirección vieja del repo. El portal pasará a
   `https://<organización>.github.io/dashboard-cliente/`: actualiza la URL en la extensión.
2. Invita a cada publicador a la organización con permiso **Write** sobre el repo.
3. Cada publicador crea su token *fine-grained* con **Resource owner = la organización**, solo ese repo,
   **Contents: Read and write**. Si quieres aprobarlos, activa en la organización
   *Settings → Personal access tokens → Require approval*.
4. Para quitarle el acceso a alguien, sácalo de la organización: su token deja de funcionar.

> La protección entre publicadores la aplica el conector. Una persona con permiso de escritura que use Git
> directamente podría saltársela. El historial de Git registra siempre quién cambió qué, y todo se puede revertir.

## Flujo alternativo: un Excel por dashboard (datos de plantilla)

Cada dashboard tiene su Excel plantilla en `datos\plantillas\<slug>.xlsx`, con la hoja **datos**
(`mes | segmento | medidas…`) y la hoja **diccionario**, que explica cada columna en español e inglés.

1. Copia la plantilla y renómbrala si quieres, por ejemplo `datos\ventas-por-canal-2027-01.xlsx`.
   Reemplaza las filas con los datos nuevos: una fila por mes (AAAA-MM) y segmento.
2. En Claude Desktop: *"Actualiza el dashboard ventas-por-canal con el archivo ventas-por-canal-2027-01.xlsx"*.
   Si el Excel te llegó por correo, adjúntalo al chat y di *"Actualiza el dashboard ventas-por-canal con este Excel"*.
3. Claude ejecuta una revisión sin publicar y te muestra los meses y segmentos antes y después, más las
   advertencias (datos faltantes, segmentos nuevos). Confirmas con *"sí, publícalo"*.
4. Pregunta *"¿ya está publicado?"*. En 1–3 minutos el portal muestra los datos nuevos con la fecha de
   actualización y la fecha de corte nuevas.

Si el archivo no tiene la estructura correcta, Claude te dice qué columna falta o qué fila está mal, y no
publica nada.

## Herramientas del conector

| Herramienta | Tipo | Descripción |
|---|---|---|
| `dashboards_list` | lectura | Lista y filtra (texto, cliente, fechas), con paginación |
| `dashboards_list_clients` | lectura | Clientes, número de tableros y última actualización |
| `dashboards_get` | lectura | Metadatos y, opcionalmente, el HTML actual |
| `dashboards_get_authoring_guide` | lectura | Reglas para generar el HTML |
| `dashboards_list_local_folders` | lectura local | Carpetas con `index.html` en la carpeta de trabajo |
| `dashboards_create_from_folder` | escritura | Publica una carpeta como card nueva (revisa primero) |
| `dashboards_update_from_folder` | escritura | Reemplaza el contenido de una card con una carpeta (revisa primero) |
| `dashboards_save_draft` | escritura local | Guarda `<carpeta>/index.html` en la carpeta de trabajo |
| `dashboards_export_to_folder` | escritura local | Descarga un dashboard publicado a una carpeta para editarlo |
| `dashboards_get_data_template` | lectura (+ guarda CSV opcional) | Columnas del Excel de un dashboard y sus datos actuales |
| `dashboards_update_data` | escritura | Actualiza los datos desde un Excel/CSV con la misma estructura (revisa primero) |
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
