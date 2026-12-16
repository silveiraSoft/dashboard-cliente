# Conectar Claude Desktop con el portal

El conector (`dashboards-mcp-server`) se ejecuta **en el PC de cada persona**, dentro de Claude Desktop.
Tiene dos modos:

| Modo | Para quién | Qué configura |
|---|---|---|
| **Pasarela** (recomendado) | Clientes y administrador | Un **archivo de credenciales** y la carpeta de trabajo. Sin GitHub. Ver [PASARELA.md](PASARELA.md) (administrador) y [GUIA-CLIENTE.md](GUIA-CLIENTE.md) (clientes). |
| **GitHub directo** | Solo el dueño, sin pasarela | Un token de GitHub en su Claude Desktop |

Esta página describe el conector y el modo GitHub directo.

## 1. Crear el token de GitHub (una vez; en modo pasarela se guarda en Cloudflare, no en tu PC)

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
   - **Archivo de credenciales**: en modo pasarela, tu `.json` (el administrador usa `datos\credenciales\admin.json`).
     Si lo indicas, los campos de GitHub se ignoran.
   - **Carpeta de trabajo**: por ejemplo `C:\Dev\Claude\dashboard-cliente\datos`. El conector la ordena en
     `dashboards/`, `borradores/`, `fuentes/` e `historial/`. Solo puede leer y escribir dentro de ella.
   - **URL pública del portal**: normalmente viene en el archivo de credenciales.
   - **Solo dueño del portal, token y repositorio**: solo en modo GitHub directo. El token se guarda cifrado
     en el llavero del sistema.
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

La **carpeta de trabajo** se organiza sola. No se repiten dashboards y nunca se borra nada:

```
datos\
├── borradores\ventas\                     ← dashboard en preparación
│   ├── index.html                         ← archivo principal (obligatorio)
│   ├── estilos.css, app.js                ← opcionales
│   ├── datos.json / .csv                  ← opcional (el código puede leerlos con fetch)
│   └── img\logo.png                       ← opcional
├── dashboards\ventas-por-canal\           ← una carpeta por card publicada (nombre = slug)
├── fuentes\ventas-por-canal\2027-01.xlsx  ← Excel de origen
├── historial\ventas-por-canal\2027-01-15_103000\  ← versión anterior (al actualizar o eliminar)
└── credenciales\                          ← solo administrador: archivos de credenciales emitidos
```

Al publicar, el conector:
1. **Empaqueta** la carpeta en un solo HTML seguro.
2. Lo asocia a una **card** con el nombre, la descripción y la fecha de corte que te **pregunta** Claude.
   El cliente lo fija tu credencial y la fecha de actualización es automática.
3. Lo sube al portal.
4. **Mueve** la carpeta a `dashboards/<slug>`. Si había una versión anterior, la guarda en `historial/`.

No publica duplicados: si ya hay una card con el mismo nombre y cliente, o exactamente el mismo contenido,
te indica cuál actualizar.

| Quieres… | Dile a Claude |
|---|---|
| Crear el dashboard desde un Excel | "Con el Excel fuentes/ventas/2027-01.xlsx crea un dashboard interactivo de ventas por canal y guárdalo como borrador 'ventas'." |
| Ajustarlo | "Cambia el gráfico de barras por uno de líneas y agrega un filtro por región; guarda los cambios en el borrador." |
| Ver tus carpetas | "¿Qué carpetas de dashboards tengo?" (muestra publicados, borradores y cards sin carpeta local) |
| Subirlo como card nueva | "Publica el borrador ventas en el portal." Claude te pide nombre, descripción, fecha de corte y etiquetas. |
| Actualizar una card | "Actualiza el dashboard ventas-por-canal con el borrador ventas-v2." Sin carpeta, usa `dashboards/ventas-por-canal`. |
| Editar uno ya publicado | "Descarga el dashboard operacion-de-flota para editarlo." Queda en `dashboards/operacion-de-flota`. |
| Listar | "Lista los dashboards publicados" / "Lista solo los míos". |
| Eliminar | "Elimina el dashboard inventario-por-bodega." La carpeta local pasa a `historial/`. |

En cada publicación Claude primero hace una **revisión sin publicar**: qué archivos incrustó, cuáles no se
usan, el tamaño final y si pasa la validación de seguridad. Publica solo cuando confirmas.

## Varias personas publicando

Usa la **pasarela**: ver [PASARELA.md](PASARELA.md). Cada persona recibe un archivo de credenciales propio,
publica siempre para su cliente y solo puede modificar sus propias cards. Nadie más necesita acceso a GitHub.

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
| `dashboards_list_local_folders` | lectura local | Carpetas de dashboards con su estado (publicado / borrador) |
| `dashboards_create_from_folder` | escritura | Publica una carpeta como card nueva (revisa primero) |
| `dashboards_update_from_folder` | escritura | Reemplaza el contenido de una card con una carpeta (revisa primero) |
| `dashboards_save_draft` | escritura local | Guarda `borradores/<nombre>/index.html` |
| `dashboards_export_to_folder` | escritura local | Descarga una card a `dashboards/<slug>` para editarla |
| `dashboards_get_data_template` | lectura (+ guarda CSV opcional) | Columnas del Excel de un dashboard y sus datos actuales |
| `dashboards_update_data` | escritura | Actualiza los datos desde un Excel/CSV con la misma estructura (revisa primero) |
| `dashboards_validate_html` | lectura | Valida un HTML sin publicar |
| `dashboards_publish_status` | lectura | Estado del despliegue en GitHub Actions |
| `dashboards_list_data_files` | lectura local | Excel/CSV de la carpeta de datos |
| `dashboards_read_spreadsheet` | lectura local | Lee un Excel/CSV (solo dentro de la carpeta) |
| `dashboards_create` | escritura | Publica un tablero nuevo |
| `dashboards_update` | escritura | Cambia HTML y/o metadatos |
| `dashboards_delete` | escritura destructiva | Elimina (requiere repetir el slug); la carpeta local pasa a `historial/` |
| `dashboards_admin_list_publishers` | solo administrador | Publicadores y estado de sus credenciales |
| `dashboards_admin_create_publisher` | solo administrador | Alta de publicador + archivo `credenciales/<id>.json` |
| `dashboards_admin_revoke_publisher` | solo administrador | Revoca una credencial al instante |

## Solución de problemas

| Mensaje | Causa y solución |
|---|---|
| "El conector de dashboards no está configurado" | Falta el archivo de credenciales (o el token en modo GitHub directo). Revisa los campos de la extensión. |
| "La pasarela rechazó tu credencial (401)" | Credencial revocada o archivo dañado: pide uno nuevo al administrador. |
| "Solo puedes modificar tus propios dashboards" | Esa card la publicó otra persona; solo el administrador puede cambiarla. |
| "No visibles en el sitio" en el estado de publicación | El despliegue dejó fuera ese dashboard porque no pasó la validación. Valídalo y vuelve a publicarlo. |
| "GitHub rechazó el token (401)" | Token vencido o mal copiado. Genera uno nuevo. |
| "GitHub denegó el acceso (403)" | El token no tiene `Contents: Read and write` sobre este repo. |
| "No se publicó: el contenido no pasa las reglas de seguridad" | El HTML usa recursos no permitidos, contiene secretos o términos bloqueados. Pide a Claude que lo corrija según el detalle. |
| El tablero no cambia en el sitio | Espera 1–3 min; pregunta "¿ya está publicado?". Si el workflow falló, revisa la pestaña Actions del repo. |
| No aparece el conector | Reinicia Claude Desktop; en la opción B revisa la ruta a `dist/index.js` y que Node 20+ esté instalado. |
