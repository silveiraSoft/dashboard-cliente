/**
 * Almacén de dashboards sobre el repositorio de GitHub.
 * Todas las escrituras validan (esquema + seguridad) ANTES de tocar el repo y se hacen en
 * un único commit atómico, con reintento optimista si la rama avanzó entre tanto.
 */
import { createHash } from "node:crypto";
import {
  CatalogSchema,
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
  type ValidationResult
} from "@dashboards/core";
import { assertReady, type Config } from "./config.js";
import { ConflictError, GitHubClient } from "./github.js";

const MAX_ATTEMPTS = 4;

export interface CreateInput {
  title: string;
  client: string;
  description?: string;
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

  private checkContent(html: string | undefined, meta: Pick<DashboardMeta, "title" | "client" | "description" | "tags">): ValidationResult["warnings"] {
    const metaFindings = validateMetadataText(meta, { blockedTerms: this.config.blockedTerms });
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
    const warnings = this.checkContent(input.html, { title: input.title, client: input.client, description, tags });
    const html = input.html;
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

  async update(input: UpdateInput, signal?: AbortSignal): Promise<WriteResult> {
    let warnings: ValidationResult["warnings"] = [];
    const { meta, commitSha } = await this.transact(signal, (catalog, now) => {
      const current = catalog.dashboards.find((d) => d.slug === input.slug);
      if (!current) throw new Error(`No existe el dashboard "${input.slug}". Usa dashboards_list para ver los slugs disponibles.`);
      const merged = {
        title: input.title ?? current.title,
        client: input.client ?? current.client,
        description: input.description ?? current.description,
        tags: input.tags ?? current.tags
      };
      warnings = this.checkContent(input.html, merged);
      const changedHtml = input.html !== undefined && sha256(input.html) !== current.htmlSha256;
      const metaUnchanged =
        merged.title === current.title &&
        merged.client === current.client &&
        merged.description === current.description &&
        JSON.stringify(merged.tags) === JSON.stringify(current.tags) &&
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
      return {
        meta,
        catalog: upsertDashboard(catalog, meta, now),
        files: changedHtml ? [{ path: REPO_PATHS.dashboardHtml(meta.slug), content: input.html! }] : [],
        message: `dashboards: actualizar "${meta.title}" (${meta.slug})${changedHtml ? "" : " [solo metadatos]"}`
      };
    });
    return { meta, commitSha, url: this.dashboardUrl(meta.slug), warnings };
  }

  async remove(slug: string, signal?: AbortSignal): Promise<{ meta: DashboardMeta; commitSha: string }> {
    return this.transact(signal, (catalog, now) => {
      const current = catalog.dashboards.find((d) => d.slug === slug);
      if (!current) throw new Error(`No existe el dashboard "${slug}". Usa dashboards_list para ver los slugs disponibles.`);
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
