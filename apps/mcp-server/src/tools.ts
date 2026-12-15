import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import {
  DashboardMetaSchema,
  IsoDateSchema,
  LangSchema,
  TranslationsSchema,
  measureDictionary,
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
import { listDataFiles, readSpreadsheet, writeCsvInside } from "./spreadsheet.js";
import { bundleFolder, resolveFolder } from "./bundle.js";
import { listLocalFolders, writeIndexHtml } from "./localfs.js";
import { DashboardStore } from "./store.js";

const CHARACTER_LIMIT = 25_000;

const ResponseFormat = z.enum(["markdown", "json"]).default("markdown").describe("'markdown' para lectura, 'json' para datos estructurados");

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
const json = <T extends Record<string, unknown>>(data: T) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }], structuredContent: data });

function metaLine(d: DashboardMeta, url: string | null): string {
  const parts = [
    `## ${d.title} (${d.slug})`,
    `- Cliente: ${d.client}${d.publishedBy ? ` · publicado por @${d.publishedBy}` : ""}`,
    `- Idioma: ${d.lang}${d.translations ? ` · traducciones: ${Object.keys(d.translations).join(", ")}${d.translations.en ? ` (EN: "${d.translations.en.title}")` : ""}` : " · sin traducción"}`,
    `- Actualizado: ${d.updatedAt}${d.dataAsOf ? ` · datos al ${d.dataAsOf}` : ""}`,
    d.tags.length ? `- Etiquetas: ${d.tags.join(", ")}` : "",
    d.description ? `- ${d.description}` : "",
    url ? `- URL: ${url}` : ""
  ];
  return parts.filter(Boolean).join("\n");
}

const translationsField = TranslationsSchema.describe(
  "Título y descripción en otros idiomas, p. ej. { en: { title: 'Sales by channel', description: '…' } }. El portal muestra el idioma que elija el visitante (ES/EN)."
);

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
        published_by: z.string().max(39).optional().describe("'me' para ver solo los míos, o un usuario de GitHub"),
        limit: z.number().int().min(1).max(100).default(25).describe("Máximo de resultados"),
        offset: z.number().int().min(0).default(0).describe("Resultados a saltar (paginación)"),
        response_format: ResponseFormat
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }
    },
    async (args, ctx) => {
      const catalog = await store.readCatalog(ctx.mcpReq.signal);
      let all = filterDashboards(catalog.dashboards, { query: args.query, client: args.client, updatedFrom: args.updated_from, updatedTo: args.updated_to });
      if (args.published_by) {
        const who = (args.published_by.toLowerCase() === "me" ? await store.me(ctx.mcpReq.signal) : args.published_by).toLowerCase();
        all = all.filter((d) => (d.publishedBy ?? "").toLowerCase() === who);
      }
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
      const me = await store.me(ctx.mcpReq.signal).catch(() => "?");
      const lines = [`- Portal: ${store.siteUrl ?? "(configura SITE_URL)"}`, `- Conectado como: @${me}`, `- Último commit en la rama: ${head.slice(0, 7)}`];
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
        lang: LangSchema.default("es").describe("Idioma de title y description: 'es' o 'en'"),
        translations: translationsField.optional(),
        html: htmlField
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true }
    },
    async (args, ctx) => {
      const r = await store.create(
        { title: args.title, client: args.client, description: args.description, tags: args.tags, dataAsOf: args.data_as_of, slug: args.slug, lang: args.lang, translations: args.translations, html: args.html },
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
        lang: LangSchema.optional().describe("Idioma de title y description"),
        translations: translationsField.nullable().optional().describe("Reemplaza las traducciones (null las quita)"),
        allow_other_owner: z.boolean().default(false).describe("Solo si el usuario confirma que debe modificar un dashboard publicado por otra persona"),
        html: htmlField.optional()
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true }
    },
    async (args, ctx) => {
      const r = await store.update(
        { slug: args.slug, title: args.title, client: args.client, description: args.description, tags: args.tags, dataAsOf: args.data_as_of, lang: args.lang, translations: args.translations, html: args.html },
        ctx.mcpReq.signal,
        { allowOtherOwner: args.allow_other_owner }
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
        confirm_slug: z.string().describe("Repite exactamente el slug para confirmar la eliminación"),
        allow_other_owner: z.boolean().default(false).describe("Solo si el usuario confirma que debe modificar un dashboard publicado por otra persona"),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true }
    },
    async ({ slug, confirm_slug, allow_other_owner }, ctx) => {
      if (confirm_slug !== slug) throw new Error("confirm_slug no coincide con slug: no se eliminó nada. Confirma con el usuario y repite el slug exacto.");
      const r = await store.remove(slug, ctx.mcpReq.signal, { allowOtherOwner: allow_other_owner });
      return text(`✔ Eliminado "${r.meta.title}" (${slug}). Commit ${r.commitSha.slice(0, 7)}. Desaparecerá del portal en 1–3 minutos. Se puede recuperar desde el historial de Git si fue un error.`);
    }
  );

  /* ----------------------- Actualizar datos desde Excel ----------------------- */

  const tableField = z
    .strictObject({
      header: z.array(z.union([z.string(), z.number(), z.null()])).min(2).max(60).describe("Encabezados: mes, segmento y una columna por medida"),
      rows: z.array(z.array(z.union([z.string(), z.number(), z.boolean(), z.null()])).max(60)).min(1).max(5000).describe("Filas de datos en el mismo orden que header")
    })
    .describe("Tabla leída de un Excel adjunto al chat (si el archivo no está en la carpeta de datos)");

  server.registerTool(
    "dashboards_update_data",
    {
      title: "Actualizar datos de un dashboard desde Excel",
      description: `Actualiza SOLO los datos de un dashboard a partir de un Excel/CSV con la MISMA estructura (columnas: mes AAAA-MM, segmento y una columna por medida). Conserva diseño, textos y traducciones; recalcula la fecha de corte.
Usa path para un archivo de la carpeta de datos, o table si el usuario adjuntó el Excel al chat.
Primero llama con dry_run=true y muestra el resumen al usuario (meses antes/después, segmentos, advertencias); publica con dry_run=false solo cuando confirme.
Si no conoces la estructura, usa dashboards_get_data_template. Solo funciona con dashboards de plantilla (los generados por el portal).`,
      inputSchema: z.strictObject({
        slug: SlugSchema.describe("Dashboard a actualizar, p. ej. 'operacion-de-flota'"),
        path: z.string().min(1).max(500).optional().describe("Archivo dentro de la carpeta de datos, p. ej. 'operacion-de-flota.xlsx' o 'plantillas/operacion-de-flota.xlsx'"),
        sheet: z.string().max(120).optional().describe("Hoja del Excel; por defecto 'datos' o la primera"),
        table: tableField.optional(),
        data_as_of: IsoDateSchema.optional().describe("Fecha de corte AAAA-MM-DD; por defecto el último día del último mes del archivo"),
        dry_run: z.boolean().default(true).describe("true = solo revisar y mostrar el resumen; false = publicar"),
        allow_other_owner: z.boolean().default(false).describe("Solo si el usuario confirma que debe modificar un dashboard publicado por otra persona"),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true }
    },
    async (args, ctx) => {
      if (!args.path === !args.table) throw new Error("Indica path (archivo en la carpeta de datos) o table (datos del Excel adjunto), pero no ambos.");
      let header: Array<string | number | boolean | null>;
      let rows: Array<Array<string | number | boolean | null>>;
      let source: string;
      if (args.path) {
        if (!config.dataDir) throw new Error("No hay carpeta de datos configurada (DASHBOARDS_DATA_DIR). Pide al usuario que adjunte el Excel al chat y usa table.");
        const r = await readSpreadsheet(config.dataDir, args.path, { maxRows: 5000 });
        const preferred = args.sheet ?? (r.previews.some((p) => p.sheet === "datos") ? "datos" : r.previews[0]?.sheet);
        const sheet = r.previews.find((p) => p.sheet === preferred);
        if (!sheet) throw new Error(`No existe la hoja "${preferred}". Hojas: ${r.sheets.join(", ")}`);
        if (sheet.truncated) throw new Error("El archivo tiene más de 5000 filas: agrega los datos por mes y segmento.");
        header = sheet.header;
        rows = sheet.rows;
        source = `${r.file} › ${sheet.sheet}`;
      } else {
        header = args.table!.header;
        rows = args.table!.rows;
        source = "tabla enviada en el chat";
      }
      const r = await store.updateDataFromTable(args.slug, header, rows, { dataAsOf: args.data_as_of, dryRun: args.dry_run, allowOtherOwner: args.allow_other_owner }, ctx.mcpReq.signal);
      const lines = [
        r.committed ? `✔ Datos actualizados y publicados: ${args.slug} (commit ${r.commitSha?.slice(0, 7)}).` : `Revisión (no se publicó nada todavía): ${args.slug}`,
        `- Origen: ${source}`,
        `- Antes: ${r.before.months}, ${r.before.segments.length} segmentos, ${r.before.rows} filas, corte ${r.before.dataAsOf}`,
        `- Ahora: ${r.after.months}, ${r.after.segments.length} segmentos (${r.after.segments.join(", ")}), ${r.after.rows} filas, corte ${r.after.dataAsOf}`
      ];
      if (r.warnings.length) lines.push("Advertencias:", ...r.warnings.map((w) => `⚠ ${w}`));
      lines.push(r.committed ? `- URL (cambios visibles en 1–3 min): ${r.url ?? "(configura SITE_URL)"}` : "Si el usuario confirma, vuelve a llamar con dry_run=false.");
      return text(lines.join("\n"));
    }
  );

  server.registerTool(
    "dashboards_get_data_template",
    {
      title: "Plantilla de datos de un dashboard",
      description: `Devuelve la estructura de datos que espera un dashboard (columnas, significado en español/inglés, formato, cómo se agrega) y un ejemplo con las últimas filas publicadas.
Con save_csv=true guarda los datos actuales completos como CSV en la carpeta de datos (<slug>-datos-actuales.csv), para que el usuario los edite en Excel y luego actualice con dashboards_update_data.`,
      inputSchema: z.strictObject({
        slug: SlugSchema.describe("Dashboard, p. ej. 'ventas-por-canal'"),
        save_csv: z.boolean().default(false).describe("Guardar los datos actuales como CSV en la carpeta de datos")
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }
    },
    async ({ slug, save_csv }, ctx) => {
      const spec = await store.readTemplate(slug, ctx.mcpReq.signal);
      const dict = measureDictionary(spec);
      const keys = Object.keys(spec.measures);
      const sample = spec.rows.slice(-Math.min(spec.rows.length, spec.segments.length * 2));
      const lines = [
        `# Estructura de datos de ${slug}`,
        "",
        "Hoja \"datos\" (una fila por mes y segmento):",
        "",
        "| columna | significado | meaning | formato | se agrega como |",
        "|---|---|---|---|---|",
        ...dict.map((d) => `| ${d.column} | ${d.es} | ${d.en} | ${d.format} | ${d.agg} |`),
        "",
        `Segmentos actuales: ${spec.segments.join(", ")}`,
        `Meses publicados: ${spec.months[0]} a ${spec.months[spec.months.length - 1]} (${spec.months.length}). Corte: ${spec.dataAsOf}.`,
        "",
        "Últimas filas publicadas:",
        "",
        `| mes | segmento | ${keys.join(" | ")} |`,
        `|---|---|${keys.map(() => "---").join("|")}|`,
        ...sample.map((r) => `| ${r.m} | ${r.s} | ${keys.map((k) => r.v[k]).join(" | ")} |`)
      ];
      if (save_csv) {
        if (!config.dataDir) throw new Error("No hay carpeta de datos configurada (DASHBOARDS_DATA_DIR); no puedo guardar el CSV.");
        const csv = [["mes", "segmento", ...keys].join(";"), ...spec.rows.map((r) => [r.m, r.s, ...keys.map((k) => String(r.v[k] ?? "").replace(".", ","))].join(";"))].join("\r\n");
        const saved = await writeCsvInside(config.dataDir, `${slug}-datos-actuales.csv`, csv);
        lines.push("", `✔ Guardado: ${saved} (ábrelo con Excel; separador ";" y coma decimal).`);
      }
      return text(lines.join("\n"));
    }
  );

  /* ----------------- Carpetas locales (index.html + archivos) ----------------- */

  const needWorkDir = () => {
    if (!config.dataDir) throw new Error("No hay carpeta de trabajo configurada (DASHBOARDS_DATA_DIR). Configúrala en la extensión para publicar carpetas de dashboards.");
    return config.dataDir;
  };

  const folderSummary = (b: Awaited<ReturnType<typeof bundleFolder>>, folder: string) => {
    const r = store.validate(b.html);
    const lines = [
      `- Carpeta: ${folder} (archivo principal: ${b.entry})`,
      `- Incrustados: ${b.inlined.styles.length} CSS, ${b.inlined.scripts.length} JS, ${new Set(b.inlined.assets).size} imágenes/fuentes, ${b.inlined.dataFiles.length} archivos de datos`,
      `- Tamaño: carpeta ${(b.sourceBytes / 1024).toFixed(0)} KB → HTML publicado ${(b.bytes / 1024).toFixed(0)} KB`
    ];
    if (b.unused.length) lines.push(`- Archivos no usados (no se publican): ${b.unused.slice(0, 10).join(", ")}${b.unused.length > 10 ? "…" : ""}`);
    for (const w of b.warnings) lines.push(`⚠ ${w}`);
    const findings = formatFindings(r);
    if (findings) lines.push(findings);
    return { ok: r.ok, text: lines.join("\n") };
  };

  server.registerTool(
    "dashboards_list_local_folders",
    {
      title: "Listar carpetas de dashboards locales",
      description: "Lista las carpetas de la carpeta de trabajo que contienen un index.html (dashboards listos o en preparación), indicando si su nombre coincide con un dashboard publicado.",
      inputSchema: z.strictObject({}),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true }
    },
    async (_args, ctx) => {
      const workDir = needWorkDir();
      const [folders, catalog] = await Promise.all([listLocalFolders(workDir), store.readCatalog(ctx.mcpReq.signal).catch(() => null)]);
      if (!folders.length) return text("No hay carpetas con index.html en la carpeta de trabajo. Guarda uno con dashboards_save_draft o copia la carpeta del dashboard allí.");
      const slugs = new Set(catalog?.dashboards.map((d) => d.slug) ?? []);
      return text(
        ["# Carpetas de dashboards", "", ...folders.map((f) => {
          const name = f.folder.split("/").pop() ?? f.folder;
          return `- ${f.folder} (${f.files} archivos, ${(f.bytes / 1024).toFixed(0)} KB, modificado ${f.modified.slice(0, 10)})${slugs.has(name) ? ` → coincide con el dashboard publicado "${name}"` : ""}`;
        })].join("\n")
      );
    }
  );

  server.registerTool(
    "dashboards_create_from_folder",
    {
      title: "Publicar una carpeta como dashboard nuevo",
      description: `Publica una carpeta de la carpeta de trabajo (index.html principal + CSS/JS/imágenes/datos) como un dashboard NUEVO asociado a una card (título y cliente).
El conector empaqueta todo en un solo HTML seguro (incluye los archivos de datos que el código lee con fetch).
Primero llama con dry_run=true y muestra el resumen al usuario; publica con dry_run=false cuando confirme.`,
      inputSchema: z.strictObject({
        folder: z.string().min(1).max(130).describe("Carpeta dentro de la carpeta de trabajo, p. ej. 'ventas-2027' (ver dashboards_list_local_folders)"),
        title: DashboardMetaSchema.shape.title.describe("Nombre de la card"),
        client: DashboardMetaSchema.shape.client.describe("Cliente de la card"),
        description: z.string().max(400).optional(),
        tags: z.array(TagSchema).max(8).optional(),
        data_as_of: IsoDateSchema.optional(),
        slug: SlugSchema.optional().describe("Identificador en la URL; por defecto se genera desde el título"),
        lang: LangSchema.default("es"),
        translations: translationsField.optional(),
        dry_run: z.boolean().default(true).describe("true = solo revisar; false = publicar")
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true }
    },
    async (args, ctx) => {
      const workDir = needWorkDir();
      const b = await bundleFolder(await resolveFolder(workDir, args.folder));
      const sum = folderSummary(b, args.folder);
      if (args.dry_run || !sum.ok) {
        return text(`${sum.ok ? "Revisión OK (no se publicó nada todavía)." : "✖ No se puede publicar todavía:"} Card: "${args.title}" · ${args.client}\n${sum.text}\n${sum.ok ? "Si el usuario confirma, vuelve a llamar con dry_run=false." : "Corrige el index.html o sus archivos y vuelve a revisar."}`);
      }
      const r = await store.create(
        { title: args.title, client: args.client, description: args.description, tags: args.tags, dataAsOf: args.data_as_of, slug: args.slug, lang: args.lang, translations: args.translations, html: b.html },
        ctx.mcpReq.signal
      );
      return text(`✔ Publicado: "${r.meta.title}" (${r.meta.slug}) para ${r.meta.client}, por @${r.meta.publishedBy}.\n${sum.text}\n- Commit: ${r.commitSha.slice(0, 7)}\n- URL (disponible en 1–3 min): ${r.url ?? "(configura SITE_URL)"}`);
    }
  );

  server.registerTool(
    "dashboards_update_from_folder",
    {
      title: "Actualizar un dashboard con una carpeta",
      description: `Reemplaza el contenido de un dashboard publicado (card existente) con una carpeta de la carpeta de trabajo (index.html + archivos). Conserva la card; opcionalmente cambia sus metadatos.
Primero dry_run=true y confirma con el usuario; luego dry_run=false.`,
      inputSchema: z.strictObject({
        slug: SlugSchema.describe("Dashboard (card) a actualizar"),
        folder: z.string().min(1).max(130).describe("Carpeta con el index.html nuevo"),
        title: DashboardMetaSchema.shape.title.optional(),
        description: z.string().max(400).optional(),
        tags: z.array(TagSchema).max(8).optional(),
        data_as_of: IsoDateSchema.nullable().optional(),
        translations: translationsField.nullable().optional(),
        dry_run: z.boolean().default(true).describe("true = solo revisar; false = publicar"),
        allow_other_owner: z.boolean().default(false).describe("Solo si el usuario confirma que debe modificar un dashboard publicado por otra persona"),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true }
    },
    async (args, ctx) => {
      const workDir = needWorkDir();
      const catalog = await store.readCatalog(ctx.mcpReq.signal);
      const current = catalog.dashboards.find((d) => d.slug === args.slug);
      if (!current) throw new Error(`No existe el dashboard "${args.slug}". Para una card nueva usa dashboards_create_from_folder.`);
      const b = await bundleFolder(await resolveFolder(workDir, args.folder));
      const sum = folderSummary(b, args.folder);
      if (args.dry_run || !sum.ok) {
        return text(`${sum.ok ? "Revisión OK (no se publicó nada todavía)." : "✖ No se puede publicar todavía:"} Card: "${current.title}" (${current.slug})${current.publishedBy ? ` de @${current.publishedBy}` : ""}\n${sum.text}\n${sum.ok ? "Si el usuario confirma, vuelve a llamar con dry_run=false." : "Corrige el index.html o sus archivos y vuelve a revisar."}`);
      }
      const r = await store.update(
        { slug: args.slug, html: b.html, title: args.title, description: args.description, tags: args.tags, dataAsOf: args.data_as_of, translations: args.translations },
        ctx.mcpReq.signal,
        { allowOtherOwner: args.allow_other_owner }
      );
      return text(`✔ Actualizado: "${r.meta.title}" (${r.meta.slug}).\n${sum.text}\n- Commit: ${r.commitSha.slice(0, 7)}\n- URL (cambios visibles en 1–3 min): ${r.url ?? "(configura SITE_URL)"}`);
    }
  );

  server.registerTool(
    "dashboards_save_draft",
    {
      title: "Guardar borrador en una carpeta local",
      description: "Guarda un HTML de dashboard como <carpeta>/index.html en la carpeta de trabajo del usuario, para seguir trabajándolo y publicarlo después con dashboards_create_from_folder o dashboards_update_from_folder. No publica nada.",
      inputSchema: z.strictObject({
        folder: z.string().min(1).max(130).describe("Nombre de la carpeta, p. ej. 'ventas-por-canal'"),
        html: htmlField,
        overwrite: z.boolean().default(false).describe("Reemplazar un index.html existente (confírmalo con el usuario)")
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
    },
    async ({ folder, html, overwrite }) => {
      const written = await writeIndexHtml(needWorkDir(), folder, html, overwrite);
      const r = store.validate(html);
      return text(`✔ Guardado en la carpeta de trabajo: ${written}\n${r.ok ? "La validación de seguridad pasa." : "Ojo: todavía no pasa la validación:"}\n${formatFindings(r)}`.trim());
    }
  );

  server.registerTool(
    "dashboards_export_to_folder",
    {
      title: "Descargar un dashboard publicado a una carpeta",
      description: "Descarga el HTML publicado de un dashboard a <carpeta>/index.html en la carpeta de trabajo, para editarlo y volver a publicarlo con dashboards_update_from_folder.",
      inputSchema: z.strictObject({
        slug: SlugSchema.describe("Dashboard a descargar"),
        folder: z.string().min(1).max(130).optional().describe("Carpeta destino; por defecto el slug"),
        overwrite: z.boolean().default(false)
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }
    },
    async ({ slug, folder, overwrite }, ctx) => {
      const html = await store.readHtml(slug, ctx.mcpReq.signal);
      if (html === null) throw new Error(`No existe el dashboard "${slug}".`);
      const written = await writeIndexHtml(needWorkDir(), folder ?? slug, html, overwrite);
      return text(`✔ Descargado en la carpeta de trabajo: ${written}`);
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
