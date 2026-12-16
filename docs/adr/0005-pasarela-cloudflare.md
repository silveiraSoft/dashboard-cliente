# ADR 0005: Pasarela de publicación en Cloudflare Workers

- Estado: aceptada (v2.0)
- Fecha: 2026-12-15

## Contexto

Otras personas deben publicar dashboards desde su propio Claude Desktop **sin acceso a GitHub**, cada una
solo para su cliente y sin poder tocar las cards de otras. Los tokens *fine-grained* de GitHub no dan a
terceros acceso de escritura limitado sobre un repositorio personal. Además, cualquier regla aplicada solo
en el conector local se puede saltar.

## Decisión

Un servicio intermedio (`apps/gateway`) en **Cloudflare Workers** (plan gratuito):
- Guarda el token de GitHub como secreto y aplica los permisos en el servidor.
- Los publicadores se autentican con un **archivo de credenciales** (clave aleatoria; la pasarela guarda
  solo su SHA-256 en KV).
- La lógica de publicación vive en `packages/publisher`, compartida con el modo dueño del conector.
- Por el límite de CPU del plan gratuito, la validación completa del HTML no se hace en la pasarela (salvo
  `HTML_VALIDATION=full`). Se hace en el conector y, de forma obligatoria, en el build, con
  **cuarentena**: lo inválido no se publica y el resto del sitio sí.

## Alternativas consideradas

- **AWS Lambda (Function URL) + DynamoDB + Parameter Store**: equivalente y sin límite de 10 ms de CPU.
  Se descartó por preferencia de costo cero sin tarjeta ni créditos que expiran. El código es portable:
  `handle(Request, Env)` con una interfaz `KV` mínima.
- **Organización de GitHub con un token por persona**: obliga a los clientes a tener cuenta de GitHub y
  los permisos por card serían solo una convención.
- **Formulario web de subida**: requiere un frontend con login; Claude Desktop + MCP ya cubre la experiencia.

## Consecuencias

- Hay una pieza más que desplegar (`npx wrangler deploy`) y un secreto que rotar.
- Una credencial filtrada solo afecta a las cards de esa persona y se revoca al instante.
