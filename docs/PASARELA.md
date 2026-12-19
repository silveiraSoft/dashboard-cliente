# Pasarela de publicación (Cloudflare Workers) — guía del administrador

La **pasarela** es un pequeño servidor (`apps/gateway`) que corre gratis en Cloudflare Workers. Permite que
otras personas publiquen dashboards desde **su** Claude Desktop **sin acceso a GitHub**:

```
Claude Desktop del cliente ──(su archivo de credenciales)──▶ Pasarela ──(tu token, secreto)──▶ GitHub ──▶ Portal
```

- La pasarela es la única que conoce **tu token de GitHub**. Lo guarda como secreto de Cloudflare.
- Cada persona recibe un **archivo de credenciales** propio con una clave aleatoria. La pasarela guarda solo
  su huella (SHA-256).
- La pasarela aplica los permisos en el servidor:
  - cada publicador publica siempre con **su cliente**;
  - solo modifica o elimina **sus** cards;
  - solo se escriben `content/catalog.json` y `content/dashboards/<slug>.html`;
  - hay un máximo de publicaciones por hora.
- La validación de seguridad del HTML se hace **tres veces**:
  - en el conector, antes de enviar;
  - opcionalmente en la pasarela (`HTML_VALIDATION=full`);
  - siempre en el despliegue del sitio. Un dashboard que no la pasa **queda fuera del portal**, pero el resto
    sí se publica.

Costo: el plan gratuito de Workers incluye 100.000 peticiones al día. Ese plan limita el tiempo de CPU
por petición; por eso la validación completa del HTML se hace en el despliegue y no en la pasarela. Con el
plan pagado de Workers puedes activar `HTML_VALIDATION = "full"` en `wrangler.toml`.

## Instalación (una sola vez, unos 15 minutos)

Todo se hace en una terminal (PowerShell) dentro de `C:\Dev\Claude\dashboard-cliente`.

### 1. Cuenta de Cloudflare
1. Crea una cuenta gratuita en <https://dash.cloudflare.com/sign-up>.
2. En el panel entra en **Workers & Pages**. La primera vez te pide elegir un subdominio `*.workers.dev`,
   por ejemplo `tableros-demo`.

### 2. Conectar la terminal con Cloudflare
```powershell
cd C:\Dev\Claude\dashboard-cliente\apps\gateway
npx wrangler@4 login
```
Se abre el navegador. Pulsa **Allow**.

### 3. Crear el registro de publicadores (KV)
```powershell
npx wrangler@4 kv namespace create PUBLISHERS
```
Copia el `id` que muestra y pégalo en `apps/gateway/wrangler.toml`, en la línea
`id = "REEMPLAZAR_CON_EL_ID_DEL_NAMESPACE"`. Ese id no es secreto.

### 4. Guardar el token de GitHub en Cloudflare
Usa un token *fine-grained* (ver `docs/MCP-SETUP.md`, sección del dueño) con acceso **solo** a
`dashboard-cliente`, **Contents: Read and write** y **Actions: Read-only**.
```powershell
npx wrangler@4 secret put GITHUB_TOKEN
```
Pega el token cuando lo pida. No queda en tu PC ni en el repositorio.

Opcional: nombres reales que nunca deben publicarse.
```powershell
npx wrangler@4 secret put BLOCKED_TERMS
```

### 5. Desplegar
```powershell
npx wrangler@4 deploy
```
Al terminar muestra la URL, por ejemplo `https://dashboards-gateway.tableros-demo.workers.dev`. Ábrela en el
navegador: debe responder `{"ok":true,"service":"dashboards-gateway"}`.

### 6. Tu credencial de administrador
```powershell
cd C:\Dev\Claude\dashboard-cliente
npm run gateway:admin-key -- --api-url https://dashboards-gateway.tableros-demo.workers.dev
```
- Crea `datos\credenciales\admin.json`. Git lo ignora. **No lo compartas.**
- Imprime una huella (64 caracteres hexadecimales). Guárdala en Cloudflare:
```powershell
cd apps\gateway
npx wrangler@4 secret put ADMIN_KEY_SHA256
```

### 7. Tu Claude Desktop
1. Instala o actualiza la extensión `release\dashboards-portal.mcpb` (doble clic).
2. En su configuración:
   - **Archivo de credenciales**: `C:\Dev\Claude\dashboard-cliente\datos\credenciales\admin.json`.
   - **Carpeta de trabajo**: `C:\Dev\Claude\dashboard-cliente\datos`.
   - Deja vacío el token de GitHub: ya no lo necesitas en tu PC.
3. Pregunta a Claude: *"¿Con qué cuenta estoy conectado al portal?"*. Debe responder "Administrador".

## Dar acceso a un cliente

1. En Claude Desktop: *"Crea un publicador para Ana Pérez del cliente Demo Gamma Retail"*.
2. Claude crea `datos\credenciales\ana-perez.json`. La clave **no** aparece en el chat.
3. Envía a la persona, por un canal privado:
   - `release\dashboards-portal.mcpb` (el conector, igual para todos);
   - su archivo `ana-perez.json`;
   - la guía `docs/GUIA-CLIENTE.md`.

Otras peticiones:

| Quieres | Dile a Claude |
|---|---|
| Ver quién tiene acceso | "Lista los publicadores" |
| Quitar el acceso (pérdida, filtración, fin de contrato) | "Revoca el publicador ana-perez" |
| Reemplazar una credencial perdida | Revócala y crea un publicador nuevo |
| Corregir la card de un cliente | "Actualiza la card X con allow_other_owner" (solo el administrador puede) |

Revocar surte efecto inmediato. Las cards de esa persona siguen publicadas hasta que las elimines.

Antes de dar acceso a clientes reales, haz la prueba completa de [PRUEBA-PUBLICADOR.md](PRUEBA-PUBLICADOR.md).

## Mantenimiento

| Tarea | Cómo |
|---|---|
| Ver registros o errores | `npx wrangler@4 tail` (desde `apps/gateway`) o el panel de Cloudflare |
| Renovar el token de GitHub | Crea uno nuevo y `npx wrangler@4 secret put GITHUB_TOKEN` |
| Cambiar tu clave de administrador | Borra `datos\credenciales\admin.json`, repite el paso 6 y recarga la extensión |
| Actualizar la pasarela tras cambios en el código | `npm run gateway:deploy` |
| Cambiar el límite de publicaciones por hora | `MAX_WRITES_PER_HOUR` en `wrangler.toml`, luego desplegar |

## API (referencia)

Todas las rutas usan `Authorization: Bearer <clave>` y responden JSON; los errores llegan como
`{ "error": "…" }`.

| Método y ruta | Quién | Qué hace |
|---|---|---|
| `GET /v1/me` | todos | Identidad: id, nombre, cliente fijo, rol |
| `GET /v1/catalog` | todos | Catálogo publicado |
| `GET /v1/dashboards/:slug/html` | todos | HTML de una card |
| `POST /v1/dashboards` | todos | Crea una card (cliente forzado por la credencial) |
| `PATCH /v1/dashboards/:slug` | dueño de la card | Actualiza HTML o metadatos |
| `DELETE /v1/dashboards/:slug` | dueño de la card | Elimina |
| `GET /v1/status` | todos | Estado del despliegue |
| `GET/POST /v1/admin/publishers`, `DELETE /v1/admin/publishers/:id` | administrador | Alta, lista y revocación |
