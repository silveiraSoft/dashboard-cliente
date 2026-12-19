# Prueba de punta a punta con un publicador de prueba

Esta guía comprueba, en un solo PC, que un cliente puede publicar y gestionar **sus** dashboards a través
de la pasarela, sin acceso a GitHub, y que **no** puede tocar las cards de otros. Tú haces de
administrador y de cliente, cambiando el archivo de credenciales de la extensión.

Requisitos previos (ver [PASARELA.md](PASARELA.md)):
- La pasarela está desplegada.
- Tu Claude Desktop está conectado como **Administrador**: al preguntar *"¿con qué cuenta estoy
  conectado?"*, responde "Administrador (@admin)".

Rutas de esta guía (ajústalas si usas otras):

| Qué | Ruta |
|---|---|
| Repositorio | `C:\Dev\Claude\dashboard-cliente` |
| Credencial de administrador | `C:\Dev\Claude\dashboard-cliente\datos\credenciales\admin.json` |
| Carpeta de trabajo del administrador | `C:\Dev\Claude\dashboard-datos` |
| Carpeta de trabajo del "cliente" de prueba | `C:\Dev\Claude\prueba-publicador` |

## Paso 0. Pasarela actualizada

Tras cualquier cambio en `packages/publisher` o `apps/gateway`, vuelve a desplegar la pasarela. La regla
"un publicador solo modifica cards propias y de su cliente" (commit `d90e93f`) se aplica en la pasarela.
```powershell
cd C:\Dev\Claude\dashboard-cliente
git pull
npm run gateway:deploy
```

## Paso 1. Crear el publicador (como administrador)

En un chat nuevo de Claude Desktop:
> Usa el conector Portal de dashboards y crea un publicador llamado "Publicador Prueba" para el cliente
> "Demo Gamma Retail".

Resultado:
- Se crea `C:\Dev\Claude\dashboard-datos\credenciales\publicador-prueba.json`, que en la vida real le
  enviarías al cliente.
- La clave **no** aparece en el chat.
- El identificador se forma a partir del nombre: "Publicador Prueba" → `publicador-prueba`.

## Paso 2. Preparar la carpeta del "cliente"

1. Crea `C:\Dev\Claude\prueba-publicador` y, dentro, la subcarpeta `borradores`.
2. Copia `C:\Dev\Claude\dashboard-cliente\datos\ejemplo-dashboard` dentro de `borradores` y renómbrala a
   `ventas-prueba`.

Resultado: `C:\Dev\Claude\prueba-publicador\borradores\ventas-prueba\index.html` (más sus archivos).

## Paso 3. Conectarte como el cliente

1. Claude Desktop → **Configuración → Extensiones → Portal de dashboards → Configurar**.
2. **Archivo de credenciales** → `C:\Dev\Claude\dashboard-datos\credenciales\publicador-prueba.json`.
3. **Carpeta de trabajo** → `C:\Dev\Claude\prueba-publicador`.
4. Guarda, cierra Claude Desktop por completo (también desde el ícono junto al reloj) y vuelve a abrirlo.
5. En un chat nuevo:
   > Usa el conector Portal de dashboards y dime con qué cuenta estoy conectado.

**Esperado:** "Publicador Prueba (@publicador-prueba, publicador) · cliente fijo: Demo Gamma Retail".

## Paso 4. Lo que SÍ puede hacer

| # | Prueba | Qué escribir | Resultado esperado | ✔ |
|---|---|---|---|---|
| 4.1 | Publicar | "Publica el borrador ventas-prueba en el portal." | Claude pregunta nombre, descripción, fecha de corte y etiquetas. Usa un nombre nuevo, p. ej. "Ventas de prueba". Primero muestra una revisión sin publicar; confirma. | |
| 4.2 | Ver en el portal | "¿Ya está publicado?" (espera 1 a 3 minutos) | La card aparece en el portal con cliente **Demo Gamma Retail**. | |
| 4.3 | Carpeta ordenada | "¿Qué carpetas de dashboards tengo?" | `borradores\ventas-prueba` pasó a `dashboards\ventas-de-prueba`. | |
| 4.4 | Actualizar lo suyo | Cambia un texto del `index.html` y escribe "Actualiza mi dashboard ventas-de-prueba con su carpeta." | Se actualiza; la versión anterior queda en `historial\ventas-de-prueba\<fecha>`. | |
| 4.5 | No duplicar | "Publica otra vez esa carpeta como card nueva." | Rechazado: ese contenido ya está publicado. | |

## Paso 5. Lo que NO puede hacer

| # | Prueba | Qué escribir | Resultado esperado | ✔ |
|---|---|---|---|---|
| 5.1 | Card de demostración de su mismo cliente | "Cambia la descripción del dashboard ventas-por-canal." | Rechazado: "Solo puedes modificar tus propios dashboards". | |
| 5.2 | Card de otro cliente | "Elimina el dashboard operacion-de-flota." | Rechazado. | |
| 5.3 | Cambiar de cliente | "Cambia el cliente de ventas-de-prueba a Demo Beta Logística." | Rechazado: su credencial solo permite Demo Gamma Retail. | |
| 5.4 | Funciones de administrador | "Lista los publicadores." | No tiene esa herramienta. | |

Para cerrar esta parte, escribe *"Elimina mi dashboard ventas-de-prueba"*. La card desaparece del portal y
su carpeta pasa a `historial`.

## Paso 6. Volver a administrador y revocar

1. En la configuración de la extensión, vuelve a:
   - **Archivo de credenciales** → `C:\Dev\Claude\dashboard-cliente\datos\credenciales\admin.json`
   - **Carpeta de trabajo** → `C:\Dev\Claude\dashboard-datos`
2. Reinicia Claude Desktop y, en un chat nuevo:
   > Revoca el publicador publicador-prueba.

   Claude pide repetir el identificador para confirmar.
3. *(Opcional)* Repite el paso 3 con el archivo de prueba. Debe responder "La pasarela rechazó tu
   credencial (401)". Luego vuelve a `admin.json`.

## Si algo no coincide

| Síntoma | Causa probable |
|---|---|
| El chat no reconoce el portal | La extensión no está activa en ese chat. Revísala en Configuración → Extensiones y abre un chat nuevo. |
| 5.1 o 5.2 **se permiten** | La pasarela no tiene la corrección `d90e93f`. Repite el paso 0. |
| "Límite de publicaciones por hora" | Espera, o sube `MAX_WRITES_PER_HOUR` en `apps/gateway/wrangler.toml` y vuelve a desplegar. |
| La card no aparece tras 5 minutos | Pregunta "¿ya está publicado?". Si no pasó la validación del sitio, pide revisar el HTML con `dashboards_validate_html`. |

Anota los resultados (✔ / ✖) en las tablas y guarda el resumen en `CONTEXT.private.md`.
