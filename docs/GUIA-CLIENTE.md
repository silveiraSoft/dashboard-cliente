# Publicar tus dashboards en el portal desde Claude Desktop

Esta guía es para las personas que publican dashboards en el portal. No necesitas cuenta de GitHub ni
conocimientos técnicos. Todo se hace conversando con Claude.

## Lo que recibes del administrador

| Archivo | Para qué sirve |
|---|---|
| `dashboards-portal.mcpb` | El conector (extensión) de Claude Desktop |
| `<tu-nombre>.json` | Tu **archivo de credenciales**: te identifica y define tu cliente. **No lo compartas ni lo subas a internet.** |

## Instalación (una vez, 3 minutos)

1. Instala o abre **Claude Desktop** e inicia sesión con tu cuenta de Claude.
2. Guarda tu archivo `<tu-nombre>.json` en una carpeta tuya, por ejemplo `Documentos\Portal`.
3. Crea tu **carpeta de trabajo**, por ejemplo `Documentos\Portal\dashboards`.
4. Haz doble clic en `dashboards-portal.mcpb`. Claude Desktop muestra la extensión **Portal de dashboards**.
   Pulsa **Instalar**. Si no se abre, ve a Claude Desktop → **Configuración → Extensiones → Instalar
   extensión…** y elige el archivo.
5. En la configuración de la extensión:
   - **Archivo de credenciales** → **Examinar…** → elige `<tu-nombre>.json`.
   - **Carpeta de trabajo** → **Examinar…** → elige tu carpeta de trabajo.
   - Deja vacíos los campos que dicen "Solo dueño del portal".
6. Activa la extensión y abre un chat nuevo. Pregunta: *"¿Con qué cuenta estoy conectado al portal?"*.
   Claude debe responder con tu nombre y tu cliente.

## Tu carpeta de trabajo (se ordena sola)

```
dashboards\              (tu carpeta de trabajo)
├── borradores\<nombre>\       dashboards en preparación (index.html + archivos)
├── dashboards\<slug>\         una carpeta por card publicada (no se repiten)
├── fuentes\<slug>\            tus Excel o CSV de origen
└── historial\<slug>\<fecha>\  versiones anteriores (al actualizar o eliminar; nunca se borra nada)
```

Cada dashboard es una carpeta con un **`index.html`** principal y, si quieres, sus archivos (CSS, JS,
imágenes, datos JSON o CSV).

## Qué pedirle a Claude

| Quieres | Ejemplo |
|---|---|
| Crear un dashboard desde un Excel | "Con el Excel fuentes/ventas/2027-01.xlsx crea un dashboard interactivo de ventas por canal y guárdalo como borrador 'ventas'." |
| Ajustarlo | "Agrega un filtro por región y guarda los cambios en el borrador." |
| Ver tus carpetas | "¿Qué carpetas de dashboards tengo?" |
| **Publicarlo como card nueva** | "Publica el borrador ventas en el portal." Claude te preguntará: **nombre de la card** (y en inglés si quieres), **descripción breve**, **fecha de corte de los datos** y etiquetas. La fecha de actualización se pone sola. |
| Actualizar una card | "Actualiza mi dashboard ventas-por-canal con el borrador ventas-v2." |
| Editar una card ya publicada | "Descarga mi dashboard ventas-por-canal para editarlo." |
| Listar | "Lista mis dashboards publicados." |
| Eliminar | "Elimina mi dashboard ventas-por-canal." Claude pide confirmación y tu carpeta pasa a `historial`. |
| ¿Ya se ve? | "¿Ya está publicado?" (tarda de 1 a 3 minutos) |

Antes de publicar, Claude hace siempre una **revisión sin publicar** y te pide confirmación.

## Reglas del portal

- El portal es **público**. Publica solo datos autorizados, sin datos personales, contraseñas ni claves.
- Tus cards siempre llevan **tu cliente**. Solo puedes modificar o eliminar **tus** cards.
- No se crean duplicados. Si ya existe una card con el mismo nombre o el mismo contenido, Claude te indica
  cuál actualizar.
- El dashboard no puede conectarse a internet. Todos sus datos deben ir dentro de la carpeta. Las librerías
  de gráficos se permiten desde jsDelivr, cdnjs o unpkg.

## Problemas frecuentes

| Mensaje | Qué hacer |
|---|---|
| "Falta el archivo de credenciales" | Revisa el campo **Archivo de credenciales** de la extensión. |
| "La pasarela rechazó tu credencial (401)" | Tu credencial fue revocada o el archivo está dañado. Pide uno nuevo al administrador. |
| "Solo puedes modificar tus propios dashboards" | Esa card la publicó otra persona. |
| "Límite de publicaciones por hora alcanzado" | Espera un rato y vuelve a intentarlo. |
| La card no aparece en el portal tras 5 minutos | Pregunta "¿ya está publicado?". Si dice que no pasó la validación del sitio, pide a Claude que revise el HTML. |
