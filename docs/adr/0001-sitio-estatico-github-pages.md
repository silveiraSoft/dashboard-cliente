# ADR 0001 — Sitio estático en GitHub Pages

- Estado: aceptada (2026-12-15)

## Contexto
Se necesita un portal público, gratuito, sin costo por visitas, que muestre dashboards que cambian con
frecuencia, y cuyo código viva en la cuenta de GitHub del usuario.

## Decisión
Portal 100 % estático (HTML/JS/CSS + JSON) publicado en GitHub Pages mediante GitHub Actions. El
repositorio guarda el catálogo y el HTML de cada tablero.

## Alternativas
- Vercel/Netlify con funciones: términos del plan gratuito (uso no comercial / créditos) y superficie de
  API pública a proteger.
- Backend propio + base de datos: costo, mantenimiento y más superficie de ataque.
- Cloudflare Pages: igual de válido; queda como evolución si se requieren cabeceras HTTP o login (Access).

## Consecuencias
+ Sin servidor que hackear, sin costo, historial y reversión con Git.
− Cada cambio tarda 1–3 min en publicarse. − No hay control de acceso (todo es público).
− Las cabeceras de seguridad deben ir en `<meta>` (sin `frame-ancestors`).
