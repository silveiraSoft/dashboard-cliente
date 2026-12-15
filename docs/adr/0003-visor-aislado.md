# ADR 0003 — Visor aislado para el HTML de los tableros

- Estado: aceptada (2026-12-15)

## Contexto
Los tableros son HTML + JavaScript arbitrario generado por IA (a menudo con datos externos). Deben ser
interactivos y poder usar librerías de gráficos, sin poner en riesgo el portal ni a los visitantes.

## Decisión
1. Publicar cada tablero como `data/d/<slug>.json` (nunca como `.html` en el origen del sitio).
2. Portal (CSP estricta) → `iframe sandbox="allow-scripts allow-downloads"` con `viewer.html` (origen
   opaco, CSP propia sin red y con lista de CDNs) → `iframe srcdoc` anidado con el tablero.
3. Validación estática previa (parse5) que rechaza recursos no permitidos, marcos, `<base>`, redirecciones,
   formularios externos, `javascript:`, secretos y términos bloqueados.

## Consecuencias
+ El tablero no puede leer el portal, cookies ni almacenamiento, ni enviar datos a ningún servidor.
+ La CSP estricta del portal no se debilita.
− Los tableros no pueden cargar datos remotos ni usar `localStorage` (deben incrustar los datos).
− Librerías que requieren `eval` (p. ej. Babel en el navegador) no funcionan.
