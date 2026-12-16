# Seguridad

## Objetivos

1. Que nadie pueda modificar el portal salvo el dueño y los publicadores autorizados, y cada publicador
   solo sus propias cards de su cliente. Los publicadores no tienen acceso a GitHub.
2. Que el JavaScript de un tablero (generado por IA a partir de datos externos) no pueda atacar al
   portal ni a sus visitantes, ni sacar información.
3. Que no se publiquen por error secretos, datos personales ni nombres reales.
4. Cadena de suministro y despliegue reproducibles y mínimos.

## Superficie de ataque

| Componente | Exposición | Notas |
|---|---|---|
| Portal (GitHub Pages) | Pública, solo lectura | Sitio estático: no hay API, formularios, sesiones ni base de datos. |
| Repositorio | Público (lectura) | Escritura solo con token. Ningún secreto vive en el repo. |
| Conector MCP | Local, stdio | No abre puertos. Habla por HTTPS con la pasarela (o con GitHub, en modo dueño). |
| Pasarela (Cloudflare Worker) | Pública, API autenticada | Única que guarda el token de GitHub. Cada petición necesita una clave de publicador. |
| GitHub Actions | Repo | Acciones fijadas por SHA, permisos mínimos, sin `pull_request_target`. |

## Controles implementados

### Pasarela y publicadores (multiusuario)
- **El token de GitHub solo vive en la pasarela**, como secreto de Cloudflare. Los publicadores reciben un
  archivo de credenciales con una clave aleatoria de 256 bits (`dpk_…`).
- **Solo se guarda la huella SHA-256** de cada clave (KV); la comparación es en tiempo constante. La clave
  del administrador tampoco se guarda en claro: solo su huella (`ADMIN_KEY_SHA256`).
- **Autorización en el servidor**, no en el conector:
  - el cliente de la card lo fija la credencial;
  - `publishedBy` es el id del publicador;
  - modificar o eliminar exige ser el autor;
  - `allow_other_owner` solo lo acepta el administrador;
  - la gestión de publicadores es solo para el administrador.
- **Superficie de escritura mínima**: la pasarela solo puede escribir `content/catalog.json` y
  `content/dashboards/<slug>.html`. Cada commit lleva `Via: dashboards-gateway (publicador: <id>)`.
- **Validación en la pasarela**:
  - esquemas estrictos;
  - cuerpo de 3,5 MB como máximo;
  - metadatos revisados con secretos y términos bloqueados;
  - duplicados (mismo nombre y cliente, o mismo contenido) rechazados;
  - un máximo de escrituras por hora por publicador.
- **Validación del HTML en el despliegue con cuarentena**: con `QUARANTINE_INVALID=1`, el build deja fuera
  del sitio cualquier dashboard que no pase la validación o cuyo hash no coincida, y publica el resto. Así
  un publicador no puede ni publicar contenido inseguro ni bloquear el portal. El conector avisa en
  `dashboards_publish_status` si una card no está visible.
- **Revocación inmediata**: revocar borra el índice de la clave y marca la credencial como inactiva.
- **Respuestas** con `Cache-Control: no-store`, `nosniff` y una CSP que bloquea todo. Los errores no exponen
  detalles internos.

### Escritura (integridad)
- **Token fine-grained** limitado a un repositorio y a `Contents: Read and write` (+ `Actions: Read`
  opcional). Guardado cifrado en el llavero con la extensión `.mcpb`.
- **Commits atómicos con compare-and-swap** (`force: false`): nunca reescribe historia; un cambio
  concurrente provoca reintento, no pérdida. Todo cambio es auditable y reversible con Git.
- **Doble validación**: el MCP valida antes del commit y el workflow vuelve a validar antes de publicar
  (un HTML editado a mano tampoco se salta las reglas). El build también verifica el **SHA-256** de cada
  HTML contra el catálogo.
- **Esquema estricto** (zod) para el catálogo: slugs `^[a-z0-9-]+$` (sin path traversal), longitudes
  máximas, sin caracteres de control ni bidi, sin campos desconocidos, sin duplicados.
- Herramientas destructivas marcadas (`destructiveHint`) para que Claude Desktop pida aprobación;
  `dashboards_delete` exige repetir el slug.

### Visualización (aislamiento del código de los tableros)
- El HTML se publica **dentro de un JSON** (`data/d/<slug>.json`): abrir su URL nunca ejecuta código en
  el origen del sitio.
- El portal lo pasa por `postMessage` a `viewer.html`, cargado en
  `<iframe sandbox="allow-scripts allow-downloads">` → **origen opaco**: sin acceso al DOM del portal,
  cookies, `localStorage`, IndexedDB ni ventanas emergentes/navegación superior.
- El visor pinta el tablero en un `iframe srcdoc` anidado que **hereda la CSP del visor**:
  `connect-src 'none'` (sin fetch/XHR/WebSocket), scripts solo inline o de
  `cdn.jsdelivr.net`, `cdnjs.cloudflare.com`, `unpkg.com`; imágenes solo `data:`/`blob:`;
  `form-action 'none'`, `base-uri 'none'`, `object-src 'none'`.
- `viewer.html` abierto directamente (fuera del sandbox) no hace nada.
- Probado en navegador (tests/e2e): el tablero no puede leer el portal, ni usar almacenamiento, ni la red;
  un script de un dominio no autorizado ni siquiera se solicita.

### Portal
- CSP estricta: `script-src 'self'`, `style-src 'self'` (sin `unsafe-inline`), `default-src 'none'`.
- Todo texto del catálogo se inserta con `textContent` (probado contra XSS con `<img onerror>` y `<script>`).
- Solo guarda en el navegador la preferencia de idioma (`localStorage`), nada más.
- `Referrer-Policy: no-referrer`, `robots noindex`, defensa anti-clickjacking (no se muestra dentro de
  otro sitio), fuentes autoalojadas (sin peticiones a terceros que rastreen a los visitantes).

### Datos sensibles (antes de publicar)
- Bloquean la publicación: llaves privadas, claves de AWS/Google/Anthropic/Stripe, tokens de GitHub y
  Slack, JWT, cadenas de conexión con contraseña, números de tarjeta válidos (Luhn) y **términos
  bloqueados** configurables (comparación sin mayúsculas ni tildes, por palabra completa). Los mensajes
  de error enmascaran el valor encontrado.
- Advertencias: correos electrónicos.
- `BLOCKED_TERMS` se configura en el conector local y como *secret* de GitHub Actions: la lista de
  nombres reales **no** queda en el repositorio público.

### Publicación desde carpetas
- La carpeta debe estar dentro de la carpeta de trabajo; se resuelven `realpath` y se ignoran enlaces que salen
  de ella; las referencias `../` del HTML no pueden leer fuera de la carpeta. Límites: 300 archivos, 25 MB de
  origen y 3 MB de HTML final.
- El CSS, el JS, las imágenes y los datos se incrustan (sin `</script>` ni `<!--` sin escapar) y el resultado pasa
  por la misma validación que cualquier HTML. Los datos leídos con `fetch` se sirven desde memoria: la CSP sigue
  sin permitir red.
- Autoría: cada card guarda `publishedBy` (usuario de GitHub del token). El conector rechaza cambios sobre cards
  ajenas salvo `allow_other_owner=true`. Es una protección del conector, no del repositorio (ver MCP-SETUP →
  Varias personas publicando).

### Actualización desde Excel
- `dashboards_update_data` solo reemplaza el bloque JSON de datos (`<script id="dashboard-spec" type="application/json">`),
  serializado de forma segura (sin `</script>`), y vuelve a pasar todas las validaciones antes del commit.
- Revisión previa obligatoria en el flujo (dry run) y errores fila por fila si la estructura no coincide.

### Lectura de Excel/CSV
- El conector solo escribe CSV nuevos (sin sobrescribir) dentro de esa carpeta, a petición.
- Solo dentro de `DASHBOARDS_DATA_DIR`, resolviendo `realpath` (bloquea `..`, rutas absolutas externas y
  enlaces simbólicos que salgan de la carpeta). Máximo 15 MB; solo `.xlsx`, `.csv`, `.tsv`.

### Cadena de suministro
- Dependencias mínimas en producción: `zod`, `parse5`, `read-excel-file`, SDK MCP, fuentes IBM Plex.
- `npm audit --omit=dev`: 0 vulnerabilidades. Dependabot semanal para npm y Actions.
- Acciones de GitHub fijadas por SHA; `persist-credentials: false`; `npm ci --ignore-scripts`.
- El servidor MCP se distribuye como un único archivo empaquetado (sin `npm install` en el PC del usuario).

## Riesgos residuales y recomendaciones

| Riesgo | Mitigación recomendada |
|---|---|
| **El portal es público**: cualquiera con la URL ve los tableros. | Publicar solo datos agregados aptos para ser públicos. Ver "Evolución". |
| Inyección de instrucciones dentro del Excel (texto que pide a Claude borrar algo). | Revisa y aprueba cada herramienta de escritura en Claude Desktop; el historial Git permite revertir. |
| Robo del token. | Solo está en Cloudflare (o en el llavero del dueño). Expiración de 90 días, alcance a un repo, revocación inmediata. Activa reglas de rama (abajo). |
| Filtración del archivo de credenciales de un cliente. | Solo permite publicar y modificar las cards de esa persona, con límite por hora. Revócalo y emite otro. Envíalo por un canal privado. |
| Plan gratuito de Workers: límite de CPU por petición. | La validación pesada del HTML ocurre en el conector y en el build. Con plan pagado, `HTML_VALIDATION=full`. |
| `*.github.io` es compartido por tus otros sitios de Pages. | El portal no guarda nada en el navegador; para aislamiento total usa un dominio propio. |
| Un tablero puede mostrar contenido engañoso (es HTML arbitrario del autor). | Solo personas autorizadas publican; el visor impide que envíe datos a ningún sitio. |
| Archivos .xlsx malformados (bomba zip) consumiendo memoria local. | Usa archivos de fuentes confiables; tope de 15 MB. |

### Configuración recomendada del repositorio (GitHub → Settings)
- **Rules → Rulesets → New branch ruleset** sobre `main`: *Restrict deletions* y *Block force pushes*
  (el MCP nunca fuerza, así que no le afecta) → el token no puede borrar historia.
- **Secrets and variables → Actions**: secret `BLOCKED_TERMS`.
- **Pages → Build and deployment → Source: GitHub Actions**.
- Activa **Dependabot alerts** y **Secret scanning** (gratis en repos públicos).

## Evolución (si se necesita acceso restringido)

- **Cloudflare Pages + Cloudflare Access** (plan gratuito hasta 50 usuarios): el mismo build, con login
  por correo/Google y cabeceras HTTP reales (`frame-ancestors`, `sandbox` en `/data/d/*`).
- Portal privado con autenticación propia (p. ej. Cognito/Entra + CloudFront) reutilizando `packages/core`
  y el visor aislado.

## Reportar un problema

Abre un *security advisory* privado en el repositorio (Security → Advisories) en lugar de un issue público.
