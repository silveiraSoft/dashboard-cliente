/**
 * Almacén de dashboards sobre el repositorio de GitHub.
 * Todas las escrituras validan (esquema + seguridad) ANTES de tocar el repo y se hacen en
 * un único commit atómico, con reintento optimista si la rama avanzó entre tanto.
 */
import { createHash } from "node:crypto";
import {
  CatalogSchema,
  endOfMonth,
  extractSpec,
  importTable,
  replaceSpec,
  DashboardMetaSchema,
  REPO_PATHS,
  emptyCatalog,
  formatFindings,
  removeDashboard,
  slugify,
  uniqueSlug,
  upsertDashboard,
  validateDashboardHtml,
  validateMetadataText,
  type Catalog,
  type DashboardMeta,
  type Lang,
  type Translations,
  type ValidationResult
} from "@dashboards/core";
import { assertReady, type Config } from "./config.js";
import { ConflictError, GitHubClient } from "./github.js";

const MAX_ATTEMPTS = 4;

export interface CreateInput {
  title: string;
  client: string;
  description?: string;
  lang?: Lang;
  translations?: Translations;
  tags?: string[];
  html: string;
  slug?: string;
  dataAsOf?: string;
}

export interface UpdateInput {
  slug: string;
  title?: string;
  client?: string;
  description?: string;
  lang?: Lang;
  /** Reemplaza las traducciones; null las quita. */
  translations?: Translations | null;
  tags?: string[];
  html?: string;
  dataAsOf?: string | null;
}

export interface WriteResult {
  meta: DashboardMeta;
  commitSha: string;
  url: string | null;
  warnings: ValidationResult["warnings"];
}

export class ValidationFailed extends Error {}

export interface DataUpdateSummary {
  slug: string;
  before: { months: string; segments: string[]; rows: number; dataAsOf: string };
  after: { months: string; segments: string[]; rows: number; dataAsOf: string };
  warnings: string[];
  committed: boolean;
  commitSha?: string;
  url: string | null;
}

type Cell = string | number | boolean | null;

export function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export class DashboardStore {
  private readonly gh: GitHubClient;

  constructor(
    private readonly config: Config,
    gh?: GitHubClient,
    private readonly now: () => Date = () => new Date()
  ) {
    this.gh = gh ?? new GitHubClient(config);
  }

  /** Usuario de GitHub del token (autor de las publicaciones). */
  me(signal?: AbortSignal): Promise<string> {
    assertReady(this.config);
    return this.gh.currentLogin(signal);
  }

  /** Evita modificar por error un dashboard publicado por otra persona. */
  private checkOwner(current: DashboardMeta, me: string, allowOther: boolean | undefined): void {
    if (current.publishedBy && current.publishedBy.toLowerCase() !== me.toLowerCase() && !allowOther) {
      throw new Error(
        `El dashboard "${current.slug}" lo publicó @${current.publishedBy} y tú estás conectado como @${me}. No se modificó. Si de verdad debes cambiarlo (con su autorización), repite la operación con allow_other_owner=true.`
      );
    }
  }

  dashboardUrl(slug: string): string | null {
    return this.config.siteUrl ? `${this.config.siteUrl}#/d/${slug}` : null;
  }

  get siteUrl(): string | null {
    return this.config.siteUrl;
  }

  async readCatalog(signal?: AbortSignal, ref?: string): Promise<Catalog> {
    assertReady(this.config);
    const text = await this.gh.readText(REPO_PATHS.catalog, ref ?? this.config.branch, signal);
    if (text === null) return emptyCatalog(this.now());
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new Error("content/catalog.json no es JSON válido en el repositorio. Corrígelo antes de continuar.");
    }
    const parsed = CatalogSchema.safeParse(raw);
    if (!parsed.success) throw new Error(`content/catalog.json no cumple el esquema: ${parsed.error.issues[0]?.message ?? "error"}`);
    return parsed.data;
  }

  async readHtml(slug: string, signal?: AbortSignal): Promise<string | null> {
    assertReady(this.config);
    return this.gh.readText(REPO_PATHS.dashboardHtml(slug), this.config.branch, signal);
  }

  validate(html: string): ValidationResult {
    return validateDashboardHtml(html, { blockedTerms: this.config.blockedTerms });
  }

  private checkContent(html: string | undefined, meta: Pick<DashboardMeta, "title" | "client" | "description" | "tags"> & { translations?: Translations | null }): ValidationResult["warnings"] {
    const tr = Object.values(meta.translations ?? {}).flatMap((t) => (t ? [t.title, t.description] : []));
    const metaFindings = validateMetadataText({ title: meta.title, client: meta.client, description: meta.description, tags: meta.tags, translations: tr }, { blockedTerms: this.config.blockedTerms });
    const result = html === undefined ? null : this.validate(html);
    const errors = [...metaFindings, ...(result?.errors ?? [])];
    if (errors.length) {
      throw new ValidationFailed(
        `No se publicó: el contenido no pasa las reglas de seguridad.\n${formatFindings({ errors, warnings: result?.warnings ?? [] })}\nCorrige el HTML o los metadatos y vuelve a intentarlo (puedes probar antes con dashboards_validate_html).`
      );
    }
    return result?.warnings ?? [];
  }

  /** Ejecuta leer-modificar-commit con reintento si la rama avanzó. */
  private async transact(
    signal: AbortSignal | undefined,
    mutate: (catalog: Catalog, now: Date) => { catalog: Catalog; files: Array<{ path: string; content: string | null }>; message: string; meta: DashboardMeta }
  ): Promise<{ meta: DashboardMeta; commitSha: string }> {
    assertReady(this.config);
    for (let attempt = 1; ; attempt++) {
      const head = await this.gh.headSha(signal);
      const catalog = await this.readCatalog(signal, head);
      const { catalog: next, files, message, meta } = mutate(catalog, this.now());
      const changes = [...files, { path: REPO_PATHS.catalog, content: JSON.stringify(next, null, 2) + "\n" }];
      try {
        const commitSha = await this.gh.commit(`${message}\n\nVia: dashboards-mcp-server`, changes, head, signal);
        return { meta, commitSha };
      } catch (err) {
        if (err instanceof ConflictError && attempt < MAX_ATTEMPTS) continue;
        throw err;
      }
    }
  }

  async create(input: CreateInput, signal?: AbortSignal): Promise<WriteResult> {
    const description = input.description ?? "";
    const tags = input.tags ?? [];
    const warnings = this.checkContent(input.html, { title: input.title, client: input.client, description, tags, translations: input.translations });
    const html = input.html;
    const me = await this.me(signal);
    const { meta, commitSha } = await this.transact(signal, (catalog, now) => {
      const taken = catalog.dashboards.map((d) => d.slug);
      let slug: string;
      if (input.slug) {
        if (taken.includes(input.slug)) throw new Error(`Ya existe un dashboard con el slug "${input.slug}". Usa dashboards_update para modificarlo o elige otro slug.`);
        slug = input.slug;
      } else {
        slug = uniqueSlug(slugify(`${input.title}`), taken);
      }
      const iso = now.toISOString();
      const meta = DashboardMetaSchema.parse({
        slug,
        title: input.title,
        client: input.client,
        description,
        lang: input.lang ?? "es",
        translations: input.translations,
        publishedBy: me,
        tags,
        dataAsOf: input.dataAsOf,
        createdAt: iso,
        updatedAt: iso,
        htmlSha256: sha256(html),
        htmlBytes: Buffer.byteLength(html, "utf8")
      });
      return {
        meta,
        catalog: upsertDashboard(catalog, meta, now),
        files: [{ path: REPO_PATHS.dashboardHtml(slug), content: html }],
        message: `dashboards: crear "${meta.title}" (${slug})`
      };
    });
    return { meta, commitSha, url: this.dashboardUrl(meta.slug), warnings };
  }

  async update(input: UpdateInput, signal?: AbortSignal, opts: { allowOtherOwner?: boolean } = {}): Promise<WriteResult> {
    let warnings: ValidationResult["warnings"] = [];
    const me = await this.me(signal);
    const { meta, commitSha } = await this.transact(signal, (catalog, now) => {
      const current = catalog.dashboards.find((d) => d.slug === input.slug);
      if (!current) throw new Error(`No existe el dashboard "${input.slug}". Usa dashboards_list para ver los slugs disponibles.`);
      this.checkOwner(current, me, opts.allowOtherOwner);
      const merged = {
        title: input.title ?? current.title,
        client: input.client ?? current.client,
        description: input.description ?? current.description,
        tags: input.tags ?? current.tags,
        lang: input.lang ?? current.lang,
        translations: input.translations === null ? undefined : (input.translations ?? current.translations)
      };
      warnings = this.checkContent(input.html, merged);
      const changedHtml = input.html !== undefined && sha256(input.html) !== current.htmlSha256;
      const metaUnchanged =
        merged.title === current.title &&
        merged.client === current.client &&
        merged.description === current.description &&
        JSON.stringify(merged.tags) === JSON.stringify(current.tags) &&
        merged.lang === current.lang &&
        JSON.stringify(merged.translations ?? null) === JSON.stringify(current.translations ?? null) &&
        (input.dataAsOf === undefined || (input.dataAsOf ?? undefined) === current.dataAsOf);
      if (!changedHtml && metaUnchanged) throw new Error("No hay cambios: el HTML y los metadatos son idénticos a la versión publicada.");
      const dataAsOf = input.dataAsOf === null ? undefined : (input.dataAsOf ?? current.dataAsOf);
      const meta = DashboardMetaSchema.parse({
        ...current,
        ...merged,
        dataAsOf,
        updatedAt: now.toISOString(),
        ...(changedHtml ? { htmlSha256: sha256(input.html!), htmlBytes: Buffer.byteLength(input.html!, "utf8") } : {})
      });
      if (dataAsOf === undefined) delete (meta as { dataAsOf?: string }).dataAsOf;
      if (merged.translations === undefined) delete (meta as { translations?: Translations }).translations;
      return {
        meta,
        catalog: upsertDashboard(catalog, meta, now),
        files: changedHtml ? [{ path: REPO_PATHS.dashboardHtml(meta.slug), content: input.html! }] : [],
        message: `dashboards: actualizar "${meta.title}" (${meta.slug})${changedHtml ? "" : " [solo metadatos]"}`
      };
    });
    return { meta, commitSha, url: this.dashboardUrl(meta.slug), warnings };
  }

  /**
   * Actualiza SOLO los datos de un dashboard de plantilla a partir de una tabla (Excel/CSV):
   * reemplaza meses, filas y fecha de corte en su bloque JSON y conserva diseño y textos.
   * Con dryRun=true no publica: devuelve el resumen para confirmarlo con el usuario.
   */
  async updateDataFromTable(
    slug: string,
    header: Cell[],
    body: Cell[][],
    opts: { dataAsOf?: string; dryRun: boolean; allowOtherOwner?: boolean },
    signal?: AbortSignal
  ): Promise<DataUpdateSummary> {
    const catalog = await this.readCatalog(signal);
    const meta = catalog.dashboards.find((d) => d.slug === slug);
    if (!meta) throw new Error(`No existe el dashboard "${slug}". Usa dashboards_list para ver los slugs disponibles.`);
    this.checkOwner(meta, await this.me(signal), opts.allowOtherOwner);
    const html = await this.readHtml(slug, signal);
    if (html === null) throw new Error(`No se encontró el HTML de "${slug}" en el repositorio.`);
    const spec = extractSpec(html);
    const imp = importTable(spec, header, body);
    if (imp.errors.length) {
      throw new ValidationFailed(
        `El archivo no tiene la estructura del dashboard "${slug}":\n- ${imp.errors.slice(0, 15).join("\n- ")}${imp.errors.length > 15 ? `\n- …y ${imp.errors.length - 15} más` : ""}\nColumnas esperadas: mes, segmento, ${Object.keys(spec.measures).join(", ")}. Puedes descargar la plantilla con dashboards_get_data_template.`
      );
    }
    const lastMonth = imp.months[imp.months.length - 1]!;
    const dataAsOf = opts.dataAsOf ?? endOfMonth(lastMonth);
    const labels = { ...(spec.segmentLabels ?? {}) };
    for (const s of imp.newSegments) labels[s] = s;
    for (const s of imp.missingSegments) delete labels[s];
    const next = { ...spec, months: imp.months, segments: imp.segments, segmentLabels: labels, rows: imp.rows, dataAsOf };
    const newHtml = replaceSpec(html, next);
    const range = (ms: string[]) => (ms.length ? `${ms[0]} a ${ms[ms.length - 1]} (${ms.length} meses)` : "sin datos");
    const summary: DataUpdateSummary = {
      slug,
      before: { months: range(spec.months), segments: spec.segments, rows: spec.rows.length, dataAsOf: spec.dataAsOf },
      after: { months: range(imp.months), segments: imp.segments, rows: imp.rows.length, dataAsOf },
      warnings: imp.warnings,
      committed: false,
      url: this.dashboardUrl(slug)
    };
    if (opts.dryRun) return summary;
    if (newHtml === html) throw new Error("Los datos del archivo son idénticos a los publicados: no hay nada que actualizar.");
    const r = await this.update({ slug, html: newHtml, dataAsOf }, signal, { allowOtherOwner: opts.allowOtherOwner });
    return { ...summary, committed: true, commitSha: r.commitSha, warnings: [...summary.warnings, ...r.warnings.map((w) => w.message)] };
  }

  async readTemplate(slug: string, signal?: AbortSignal) {
    const html = await this.readHtml(slug, signal);
    if (html === null) throw new Error(`No existe el dashboard "${slug}".`);
    return extractSpec(html);
  }

  async remove(slug: string, signal?: AbortSignal, opts: { allowOtherOwner?: boolean } = {}): Promise<{ meta: DashboardMeta; commitSha: string }> {
    const me = await this.me(signal);
    return this.transact(signal, (catalog, now) => {
      const current = catalog.dashboards.find((d) => d.slug === slug);
      if (!current) throw new Error(`No existe el dashboard "${slug}". Usa dashboards_list para ver los slugs disponibles.`);
      this.checkOwner(current, me, opts.allowOtherOwner);
      return {
        meta: current,
        catalog: removeDashboard(catalog, slug, now),
        files: [{ path: REPO_PATHS.dashboardHtml(slug), content: null }],
        message: `dashboards: eliminar "${current.title}" (${slug})`
      };
    });
  }

  async deployStatus(signal?: AbortSignal) {
    assertReady(this.config);
    const [head, run] = await Promise.all([this.gh.headSha(signal), this.gh.latestDeployRun(signal)]);
    return { head, run };
  }
}
