# Carpeta de trabajo (datos)

Configúrala como **Carpeta de trabajo** en la extensión de Claude Desktop. Git la excluye: los datos del
cliente y las credenciales nunca se suben al repositorio público. Solo se versionan este LEEME, los
ejemplos y las plantillas.

El conector la mantiene ordenada:

| Carpeta | Contenido |
|---|---|
| `dashboards/<slug>/` | Una carpeta por card publicada (index.html + archivos). No se repiten. |
| `borradores/<nombre>/` | Dashboards en preparación. Al publicarlos, pasan a `dashboards/<slug>/`. |
| `fuentes/<slug>/` | Excel o CSV de origen de cada dashboard. |
| `historial/<slug>/<fecha>/` | Versiones anteriores: al actualizar o eliminar una card, su carpeta se mueve aquí. |
| `credenciales/` | Solo administrador: `admin.json` y los archivos emitidos para cada publicador. **No compartir.** |
| `plantillas/` | Un Excel plantilla por dashboard de demostración. |
| `ejemplo-dashboard/` | Ejemplo de carpeta de dashboard (index.html + archivos). |
