import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import {
  DashboardMetaSchema,
  IsoDateSchema,
  SlugSchema,
  TagSchema,
  filterDashboards,
  formatFindings,
  listClients,
  LIMITS,
  type DashboardMeta
} from "@dashboards/core";
import type { Config } from "./config.js";
import { AUTHORING_GUIDE } from "./guide.js";
import { listDataFiles, readSpreadsheet } from "./spreadsheet.js";
import { DashboardStore } from "./store.js";

const CHARACTER_LIMIT = 25_000;

const ResponseFormat = z.enum(["markdown", "json"]).default("markdown").describe("'markdown' para lectura, 'json' para datos estructurados");

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
const json = <T extends Record<string, unknown>>(data: T) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }], structuredContent: data });

function metaLine(d: DashboardMeta, url: string | null): string {
  const parts = [
    `## ${d.title} (${d.slug})`,
    `- Cliente: ${d.client}`,
    `- Actualizado: ${d.updatedAt}${d.dataAsOf ? ` · datos al ${d.dataAsOf}` : ""}`,
    d.tags.length ? `- Etiquetas: ${d.tags.join(", ")}` : "",
    d.description ? `- ${d.description}` : "",
    url ? `- URL: ${url}` : ""
  ];
  return parts.filter(Boolean).join("\n");
}

const htmlField = z
  .string()
  .min(1)
  .max(LIMITS.maxHtmlBytes)
  .describe("Documento HTML completo y autocontenido del dashboard (<!doctype html>…). Datos incrustados, sin llamadas de red. Consulta dashboards_get_authoring_guide.");

export function registerTools(server: McpServer, config: Config, store: DashboardStore): void {
  /* ----------------------------- Lectura ----------------------------- */

  server.registerTool(
    "dashboards_list",
    {
      title: "Listar dashboards",
      description: `Lista los dashboards publicados en el portal, del más reciente al más antiguo. Filtra por texto, cliente y rango de fecha de actualización.

Úsalo para saber qué existe antes de crear, actualizar o eliminar. Ejemplos:
- "¿Qué dashboards tiene Demo Beta Logística?" -> client="Demo Beta Logística"
- "Dashboards actualizados en noviembre" -> updated_from="2026-11-01", updated_to="2026-11-30"`,
      inputSchema: z.strictObject({
        query: z.string().max(120).optional().describe("Texto a buscar en título, descripción, cliente y etiquetas"),
        client: z.string().max(80).optional().describe("Nombre exacto del cliente (ver dashboards_list_clients)"),
        updated_from: IsoDateSchema.optional().describe("Fecha mínima de actualización AAAA-MM-DD (inclusive)"),
        updated_to: IsoDateSchema.optional().describe("Fecha máxima de actualización AAAA-MM-DD (inclusive)"),
        limit: z.number().int().min(1).max(100).default(25).describe("Máximo de resultados"),
        offset: z.number().int().min(0).default(0).describe("Resultados a saltar (paginación)"),
        response_format: ResponseFormat
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }
    },
    async (args, ctx) => {
      const catalog = await store.readCatalog(ctx.mcpReq.signal);
      const all = filterDashboards(catalog.dashboards, { query: args.query, client: args.client, updatedFrom: args.updated_from, updatedTo: args.updated_to });
      let items = all.slice(args.offset, args.offset + args.limit);
      const render = (list: DashboardMeta[]) => {
        const next = args.offset + list.length;
        const page = {
          total: all.length,
          count: list.length,
          offset: args.offset,
          has_more: all.length > next,
          ...(all.length > next ? { next_offset: next } : {}),
          site_url: store.siteUrl,
          dashboards: list.map((d) => ({ ...d, url: store.dashboardUrl(d.slug) }))
        };
        if (args.response_format === "json") return { page, out: JSON.stringify(page, null, 2) };
        if (!list.length) return { page, out: "No hay dashboards que coincidan con esos filtros. Prueba sin filtros o con dashboards_list_clients." };
        const lines = [`# Dashboards (${list.length} de ${all.length})`, "", list.map((d) => metaLine(d, store.dashboardUrl(d.slug))).join("\n\n")];
        if (page.has_more) lines.push("", `Hay más resultados: vuelve a llamar con offset=${next}.`);
        return { page, out: lines.join("\n") };
      };
      let r = render(items);
      while (items.length > 1 && r.out.length > CHARACTER_LIMIT) {
        items = items.slice(0, Math.ceil(items.length / 2));
        r = render(items);
      }
      return args.response_format === "json" ? { content: [{ type: "text", text: r.out }], structuredContent: r.page } : text(r.out);
    }
  );

  server.registerTool(
    "dashboards_list_clients",
    {
      title: "Listar clientes",
      description: "Lista los clientes que tienen dashboards publicados, con cuántos tiene cada uno y su última actualización. Úsalo para usar el nombre exacto del cliente al filtrar o crear.",
      inputSchema: z.strictObject({ response_format: ResponseFormat }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }
    },
    async ({ response_format }, ctx) => {
      const catalog = await store.readCatalog(ctx.mcpReq.signal);
      const clients = listClients(catalog.dashboards);
      if (response_format === "json") return json({ clients });
      if (!clients.length) return text("Todavía no hay dashboards publicados.");
      return text(["# Clientes", "", ...clients.map((c) => `- ${c.client}: ${c.count} dashboard(s), último cambio ${c.lastUpdatedAt}`)].join("\n"));
    }
  );

  server.registerTool(
    "dashboards_get",
    {
      title: "Ver un dashboard",
      description: "Devuelve los metadatos de un dashboard por su slug y, si include_html=true, su HTML actual. Usa include_html=true antes de actualizar un dashboard para conservar su diseño y cambiar solo los datos.",
      inputSchema: z.strictObject({
        slug: SlugSchema.describe("Identificador del dashboard (ver dashboards_list), p. ej. 'ventas-por-canal'"),
        include_html: z.boolean().default(false).describe("Incluir el HTML completo (puede ser largo)")
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }
    },
    async ({ slug, include_html }, ctx) => {
      const catalog = await store.readCatalog(ctx.mcpReq.signal);
      const meta = catalog.dashboards.find((d) => d.slug === slug);
      if (!meta) throw new Error(`No existe el dashboard "${slug}". Usa dashboards_list para ver los slugs disponibles.`);
      const parts = [metaLine(meta, store.dashboardUrl(slug)), `- Tamaño del HTML: ${(meta.htmlBytes / 1024).toFixed(1)} KB`];
      if (include_html) {
        const html = await store.readHtml(slug, ctx.mcpReq.signal);
        parts.push("", "### HTML actual", "```html", html ?? "(no encontrado)", "```");
      }
      return text(parts.join("\n"));
    }
  );

  server.registerTool(
    "dashboards_get_authoring_guide",
    {
      title: "Guía para crear dashboards",
      description: "Devuelve las reglas técnicas, de seguridad y de diseño que debe cumplir el HTML de un dashboard. Consúltala ANTES de generar o modificar un dashboard.",
      inputSchema: z.strictObject({}),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
    },
    async () => text(AUTHORING_GUIDE)
  );

  server.registerTool(
    "dashboards_validate_html",
    {
      title: "Validar HTML de un dashboard",
      description: "Comprueba, sin publicar nada, si un HTML cumple las reglas del portal (recursos permitidos, sin red, sin secretos ni términos bloqueados, tamaño). Devuelve errores (bloquean) y advertencias.",
      inputSchema: z.strictObject({ html: htmlField }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
    },
    async ({ html }) => {
      const r = store.validate(html);
      const head = r.ok ? `✔ Válido para publicar (${(r.stats.bytes / 1024).toFixed(1)} KB, ${r.stats.inlineScripts} script(s) inline, ${r.stats.externalScripts.length} externo(s)).` : "✖ No se puede publicar todavía.";
      const detail = formatFindings(r);
      return text(detail ? `${head}\n${detail}` : head);
    }
  );

  server.registerTool(
    "dashboards_publish_status",
    {
      title: "Estado de publicación",
      description: "Indica si el último cambio ya está desplegado en el sitio público (estado del workflow de GitHub Actions) y la URL del portal.",
      inputSchema: z.strictObject({}),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }
    },
    async (_args, ctx) => {
      const { head, run } = await store.deployStatus(ctx.mcpReq.signal);
      const lines = [`- Portal: ${store.siteUrl ?? "(configura SITE_URL)"}`, `- Último commit en la rama: ${head.slice(0, 7)}`];
      if (!run) lines.push("- No pude leer GitHub Actions (el token necesita 'Actions: Read' para esta consulta). El sitio suele actualizarse en 1–3 minutos.");
      else {
        const done = run.status === "completed";
        const state = done ? (run.conclusion === "success" ? "✔ publicado" : `✖ terminó con '${run.conclusion}'`) : `⏳ en curso (${run.status})`;
        lines.push(`- Último despliegue: ${state} para el commit ${run.sha.slice(0, 7)}${run.sha === head ? " (el más reciente)" : " (hay un commit más nuevo pendiente)"}`, `- Detalle: ${run.url}`);
      }
      return text(lines.join("\n"));
    }
  );

  /* ----------------------------- Escritura ----------------------------- */

  server.registerTool(
    "dashboards_create",
    {
      title: "Publicar un dashboard nuevo",
      description: `Publica un dashboard NUEVO en el portal público (crea un commit en GitHub; el sitio se actualiza en 1–3 minutos).
Antes: consulta dashboards_get_authoring_guide, valida con dashboards_validate_html y confirma con el usuario título, cliente y que los datos se pueden publicar.
Si el dashboard ya existe, usa dashboards_update. Devuelve el slug y la URL pública.`,
      inputSchema: z.strictObject({
        title: DashboardMetaSchema.shape.title.describe("Título corto, p. ej. 'Ventas por canal'"),
        client: DashboardMetaSchema.shape.client.describe("Nombre del cliente tal como debe verse en el portal"),
        description: z.string().max(400).optional().describe("Una o dos frases sobre qué muestra"),
        tags: z.array(TagSchema).max(8).optional().describe("Hasta 8 etiquetas, p. ej. ['ventas', 'mensual']"),
        data_as_of: IsoDateSchema.optional().describe("Fecha de corte de los datos AAAA-MM-DD"),
        slug: SlugSchema.optional().describe("Identificador en la URL; si se omite se genera a partir del título"),
        html: htmlField
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true }
    },
    async (args, ctx) => {
      const r = await store.create(
        { title: args.title, client: args.client, description: args.description, tags: args.tags, dataAsOf: args.data_as_of, slug: args.slug, html: args.html },
        ctx.mcpReq.signal
      );
      const warn = r.warnings.length ? `\nAdvertencias:\n${formatFindings({ errors: [], warnings: r.warnings })}` : "";
      return text(`✔ Dashboard creado: "${r.meta.title}" (${r.meta.slug}) para ${r.meta.client}.\n- Commit: ${r.commitSha.slice(0, 7)}\n- URL (disponible en 1–3 min): ${r.url ?? "(configura SITE_URL)"}${warn}`);
    }
  );

  server.registerTool(
    "dashboards_update",
    {
      title: "Actualizar un dashboard",
      description: `Actualiza un dashboard existente: su HTML (datos/gráficos) y/o metadatos. Solo envía los campos que cambian.
Para cambiar datos conservando el diseño: dashboards_get con include_html=true, modifica los datos, valida y luego actualiza. La fecha de actualización se pone automáticamente.`,
      inputSchema: z.strictObject({
        slug: SlugSchema.describe("Dashboard a actualizar (ver dashboards_list)"),
        title: DashboardMetaSchema.shape.title.optional(),
        client: DashboardMetaSchema.shape.client.optional(),
        description: z.string().max(400).optional(),
        tags: z.array(TagSchema).max(8).optional(),
        data_as_of: IsoDateSchema.nullable().optional().describe("Nueva fecha de corte AAAA-MM-DD, o null para quitarla"),
        html: htmlField.optional()
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true }
    },
    async (args, ctx) => {
      const r = await store.update(
        { slug: args.slug, title: args.title, client: args.client, description: args.description, tags: args.tags, dataAsOf: args.data_as_of, html: args.html },
        ctx.mcpReq.signal
      );
      const warn = r.warnings.length ? `\nAdvertencias:\n${formatFindings({ errors: [], warnings: r.warnings })}` : "";
      return text(`✔ Dashboard actualizado: "${r.meta.title}" (${r.meta.slug}).\n- Commit: ${r.commitSha.slice(0, 7)}\n- URL (cambios visibles en 1–3 min): ${r.url ?? "(configura SITE_URL)"}${warn}`);
    }
  );

  server.registerTool(
    "dashboards_delete",
    {
      title: "Eliminar un dashboard",
      description: "Elimina un dashboard del portal público (borra su HTML y su entrada del catálogo en un commit; el historial de Git permite recuperarlo). Confirma SIEMPRE con el usuario antes y repite el slug en confirm_slug.",
      inputSchema: z.strictObject({
        slug: SlugSchema.describe("Dashboard a eliminar"),
        confirm_slug: z.string().describe("Repite exactamente el slug para confirmar la eliminación")
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true }
    },
    async ({ slug, confirm_slug }, ctx) => {
      if (confirm_slug !== slug) throw new Error("confirm_slug no coincide con slug: no se eliminó nada. Confirma con el usuario y repite el slug exacto.");
      const r = await store.remove(slug, ctx.mcpReq.signal);
      return text(`✔ Eliminado "${r.meta.title}" (${slug}). Commit ${r.commitSha.slice(0, 7)}. Desaparecerá del portal en 1–3 minutos. Se puede recuperar desde el historial de Git si fue un error.`);
    }
  );

  /* ----------------------------- Datos locales ----------------------------- */

  server.registerTool(
    "dashboards_list_data_files",
    {
      title: "Listar archivos de datos",
      description: "Lista los Excel (.xlsx) y CSV disponibles en la carpeta de datos configurada (DASHBOARDS_DATA_DIR), del más reciente al más antiguo.",
      inputSchema: z.strictObject({}),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
    },
    async () => {
      if (!config.dataDir) throw new Error("No hay carpeta de datos configurada (DASHBOARDS_DATA_DIR). Pide al usuario que adjunte el Excel al chat o que configure la carpeta.");
      const files = await listDataFiles(config.dataDir);
      if (!files.length) return text("La carpeta de datos no tiene archivos .xlsx, .csv o .tsv.");
      return text(["# Archivos de datos", "", ...files.map((f) => `- ${f.path} (${(f.bytes / 1024).toFixed(0)} KB, modificado ${f.modified.slice(0, 10)})`)].join("\n"));
    }
  );

  server.registerTool(
    "dashboards_read_spreadsheet",
    {
      title: "Leer Excel o CSV",
      description: "Lee un .xlsx/.csv de la carpeta de datos y devuelve encabezados y filas (hasta max_rows por hoja) para construir o actualizar un dashboard. Solo puede leer dentro de DASHBOARDS_DATA_DIR.",
      inputSchema: z.strictObject({
        path: z.string().min(1).max(500).describe("Ruta relativa a la carpeta de datos, p. ej. 'ventas/2026-11.xlsx' (ver dashboards_list_data_files)"),
        sheet: z.string().max(120).optional().describe("Nombre de la hoja; si se omite se leen todas"),
        max_rows: z.number().int().min(1).max(2000).default(300).describe("Máximo de filas por hoja")
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
    },
    async ({ path, sheet, max_rows }) => {
      if (!config.dataDir) throw new Error("No hay carpeta de datos configurada (DASHBOARDS_DATA_DIR). Pide al usuario que adjunte el Excel al chat o que configure la carpeta.");
      let maxRows = max_rows;
      for (;;) {
        const r = await readSpreadsheet(config.dataDir, path, { sheet, maxRows });
        const out = JSON.stringify(r);
        if (out.length <= CHARACTER_LIMIT * 4 || maxRows <= 20) {
          return json({ ...r, note: r.previews.some((p) => p.truncated) ? "Hay más filas: agrega los datos o pide una hoja concreta con más max_rows." : undefined });
        }
        maxRows = Math.floor(maxRows / 2);
      }
    }
  );
}
