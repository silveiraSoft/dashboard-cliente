# Publicación en GitHub Pages

## Por qué GitHub Pages

- Gratis para repositorios públicos, sin cobro por visitas ni por ancho de banda dentro de los límites
  de uso normal (sitio ≤1 GB, ~100 GB/mes de transferencia "suave").
- Solo requiere la cuenta de GitHub que ya aloja el código: el mismo repo es almacenamiento, historial y
  despliegue.
- Vercel (plan Hobby) es solo para uso personal no comercial y el plan gratuito de Netlify limita el
  ancho de banda; por eso no
  se eligieron. Cloudflare Pages es una alternativa gratuita compatible (ver SECURITY.md → Evolución).

## Primera publicación (una vez)

1. Crea el repositorio **público** `silveiraSoft/dashboard-cliente` (vacío, sin README).
2. Sube el proyecto:
   ```bash
   git init -b main
   git add .
   git commit -m "Portal de tableros v1"
   git remote add origin https://github.com/silveiraSoft/dashboard-cliente.git
   git push -u origin main
   ```
3. En GitHub → **Settings → Pages → Build and deployment → Source: GitHub Actions**.
4. **Actions → Publicar portal → Run workflow** (o espera al siguiente push).
5. El sitio queda en `https://silveirasoft.github.io/dashboard-cliente/`.

## Configuración recomendada

- **Settings → Secrets and variables → Actions → New repository secret**: `BLOCKED_TERMS` con los nombres
  reales que nunca deben publicarse (separados por comas). El build falla si aparecen.
- **Settings → Rules → Rulesets**: regla para `main` con *Restrict deletions* y *Block force pushes*.
- **Settings → Code security**: Dependabot alerts y Secret scanning.

## Qué hace el workflow `deploy.yml`

1. `npm ci --ignore-scripts` (instalación reproducible, sin scripts de terceros).
2. `npm test` (núcleo + MCP).
3. `npm run build:site`: valida catálogo y HTML (esquema, seguridad, SHA-256, términos bloqueados),
   genera `data/` y `viewer.html`, y compila el portal.
4. Sube `apps/web/dist` y lo despliega con `actions/deploy-pages`.

Se ejecuta en cada push a `main`, incluidos los commits del conector MCP. Si una validación falla,
**no se publica nada** y el sitio sigue mostrando la versión anterior.

## Dominio propio (opcional)

Settings → Pages → Custom domain (p. ej. `tableros.tudominio.com`) + registro CNAME a
`silveirasoft.github.io`. Actualiza `SITE_URL` en el conector.
