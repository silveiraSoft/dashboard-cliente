# ADR 0004 — TypeScript sin framework para el portal

- Estado: aceptada (2026-12-15)

## Contexto
El portal tiene dos vistas (catálogo y visor), filtros y una línea de tiempo. Debe ser rápido, seguro y fácil
de mantener por un desarrollador Java/Spring.

## Decisión
TypeScript estricto + Vite, DOM construido con un helper (`h()`) que solo usa `textContent`/atributos, y CSS
propio con variables. Monorepo con npm workspaces y un paquete `core` compartido con el MCP y el build.

## Consecuencias
+ ~30 KB gzip de JS, sin dependencias de UI, sin `innerHTML`. + Tipos y validación compartidos.
− Si el portal crece mucho (login, administración), convendría migrar a un framework (React/Svelte/Angular).
