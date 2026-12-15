# ADR 0002 — Conector MCP local que publica mediante commits

- Estado: aceptada (2026-12-15)

## Contexto
La persona que mantiene los tableros usa Claude Desktop con su cuenta de Claude y quiere gestionarlos
(listar, crear, actualizar, eliminar) en lenguaje natural.

## Decisión
Servidor MCP en TypeScript (SDK v2) por **stdio**, que corre en el PC del usuario dentro de Claude
Desktop y escribe en el repo con la API de GitHub (token fine-grained de un solo repo). Cada operación es
un commit atómico (Git Data API) con *compare-and-swap* sobre la rama. Se distribuye como extensión
`.mcpb` (un clic, token en el llavero) o configuración manual.

## Alternativas
- MCP remoto (HTTP) como conector personalizado: requiere servidor público, OAuth y hosting → costo y
  superficie de ataque.
- API de escritura propia en el sitio: rompe la premisa de sitio estático.

## Consecuencias
+ Ningún endpoint público de escritura. + Auditoría completa en Git. + Validación antes del commit.
− Cada persona que publique necesita su token y Claude Desktop. − Depende de la disponibilidad de GitHub.
