/**
 * Publicación de dashboards.
 *
 * - `DashboardBackend`: operaciones básicas (leer catálogo/HTML, crear, actualizar, eliminar).
 *   Hay dos implementaciones: `GitHubStore` (escribe directamente en el repo con un token; la usan
 *   el dueño y la pasarela) y `GatewayBackend` (en el MCP: habla con la pasarela con una credencial).
 * - `DashboardService`: lo que usan las herramientas del MCP (validación local, datos desde Excel...)
 *   sobre cualquiera de los dos backends.
 *
 * Todas las escrituras validan (esquema + seguridad) ANTES de tocar el repo y se hacen en un único
 * commit atómico, con reintento optimista si la rama avanzó entre tanto.
 */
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
import { LIMITS, byteLength } from "@dashboards/core";
import { ConflictError, GitHubClient, type GitHubConfig } from "./github.js";
import { sha256Hex } from "./hash.js";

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

export async function sha256(text: string): Promise<string> {
  return sha256Hex(text);
}

export interface DeployStatus {
  head: string;
  run: { status: string; conclusion: string | null; url: string; sha: string; createdAt: string } | null;
}

/** Quién está publicando: identificador (va a publishedBy), nombre y, si aplica, cliente fijo. */
export interface Actor {
  id: string;
  name?: string;
  /** Si se define, solo puede publicar con este cliente. */
  client?: string;
  role: "owner" | "admin" | "publisher";
}

export interface DashboardBackend {
  readonly siteUrl: string | null;
  me(signal?: AbortSignal): Promise<Actor>;
  readCatalog(signal?: AbortSignal): Promise<Catalog>;
  readHtml(slug: string, signal?: AbortSignal): Promise<string | null>;
  create(input: CreateInput, signal?: AbortSignal): Promise<WriteResult>;
  update(input: UpdateInput, signal?: AbortSignal, opts?: { allowOtherOwner?: boolean }): Promise<WriteResult>;
  remove(slug: string, signal?: AbortSignal, opts?: { allowOtherOwner?: boolean }): Promise<{ meta: DashboardMeta; commitSha: string }>;
  deployStatus(signal?: AbortSignal): Promise<DeployStatus>;
}

export interface StoreConfig extends GitHubConfig {
  siteUrl: string | null;
  blockedTerms: string[];
  /** Problemas de configuración: si hay alguno, toda operación falla con este mensaje. */
  problems?: string[];
  /**
   * "full" (por defecto): valida el HTML completo antes del commit.
   * "light": valida metadatos y tamaño; el HTML lo valida el build del sitio (que deja fuera
   * cualquier dashboard inválido) y el propio conector antes de enviar. Lo usa la pasarela en el
   * plan gratuito de Cloudflare, que limita el tiempo de CPU por petición.
   */
  htmlValidation?: "full" | "light";
}

export function assertReady(config: { problems?: string[] }): void {
  if (config.problems?.length) {
    throw new Error(`El conector de dashboards no está configurado:\n- ${config.problems.join("\n- ")}\nRevisa la configuración del conector en Claude Desktop (docs/MCP-SETUP.md).`);
  }
}

export function dashboardUrlFor(siteUrl: string | null, slug: string): string | null {
  return siteUrl ? `${siteUrl}#/d/${slug}` : null;
}

/**
 * Evita modificar un dashboard ajeno.
 * - Publicadores (clientes): solo cards que publicaron ELLOS y de SU cliente. Las cards sin autor
 *   (p. ej. las de demostración) solo las puede cambiar el dueño o el administrador.
 * - Dueño/administrador: avisa si la card es de otra persona, salvo allow_other_owner.
 */
export function checkOwner(current: DashboardMeta, actor: Actor, allowOther: boolean | undefined): void {
  if (actor.role === "publisher") {
    const mine = !!current.publishedBy && current.publishedBy.toLowerCase() === actor.id.toLowerCase();
    const sameClient = !actor.client || current.client === actor.client;
    if (!mine || !sameClient) {
      throw new Error(
        `El dashboard "${current.slug}" ${current.publishedBy ? `lo publicó @${current.publishedBy}` : "lo publicó el administrador del portal"}${!sameClient ? ` y es del cliente "${current.client}"` : ""}. No se modificó. Solo puedes modificar tus propios dashboards.`
      );
    }
    return;
  }
  if (current.publishedBy && current.publishedBy.toLowerCase() !== actor.id.toLowerCase() && !allowOther) {
    throw new Error(
      `El dashboard "${current.slug}" lo publicó @${current.publishedBy} y tú estás conectado como @${actor.id}. No se modificó. Si de verdad debes cambiarlo (con su autorización), repite la operación con allow_other_owner=true.`
    );
  }
}

/** Escribe directamente en el repositorio de GitHub (dueño del portal o pasarela). */
export class GitHubStore implements DashboardBackend {
  private readonly gh: GitHubClient;
  private readonly actorFn: (signal?: AbortSignal) => Promise<Actor>;

  constructor(
    private readonly config: StoreConfig,
    opts: { gh?: GitHubClient; actor?: Actor | ((signal?: AbortSignal) => Promise<Actor>); now?: () => Date; via?: string } = {}
  ) {
    this.gh = opts.gh ?? new GitHubClient(config);
    const a = opts.actor;
    this.actorFn = typeof a === "function" ? a : a ? async () => a : async (signal) => ({ id: await this.gh.currentLogin(signal), role: "owner" });
    this.now = opts.now ?? (() => new Date());
    this.via = opts.via ?? "dashboards-mcp-server";
  }

  private readonly now: () => Date;
  private readonly via: string;

  me(signal?: AbortSignal): Promise<Actor> {
    assertReady(this.config);
    return this.actorFn(signal);
  }

  dashboardUrl(slug: string): string | null {
    return dashboardUrlFor(this.config.siteUrl, slug);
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

  private validate(html: string): ValidationResult {
    return validateDashboardHtml(html, { blockedTerms: this.config.blockedTerms });
  }

  private checkContent(html: string | undefined, meta: Pick<DashboardMeta, "title" | "client" | "description" | "tags"> & { translations?: Translations | null }): ValidationResult["warnings"] {
    const tr = Object.values(meta.translations ?? {}).flatMap((t) => (t ? [t.title, t.description] : []));
    const metaFindings = validateMetadataText({ title: meta.title, client: meta.client, description: meta.description, tags: meta.tags, translations: tr }, { blockedTerms: this.config.blockedTerms });
    if (html !== undefined && byteLength(html) > LIMITS.maxHtmlBytes) {
      throw new ValidationFailed(`No se publicó: el HTML pesa más de ${LIMITS.maxHtmlBytes / 1024 / 1024} MB.`);
    }
    const result = html === undefined || this.config.htmlValidation === "light" ? null : this.validate(html);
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
        const commitSha = await this.gh.commit(`${message}\n\nVia: ${this.via}`, changes, head, signal);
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
    const actor = await this.me(signal);
    const client = actor.client ?? input.client;
    const htmlSha = await sha256(html);
    const { meta, commitSha } = await this.transact(signal, (catalog, now) => {
      const taken = catalog.dashboards.map((d) => d.slug);
      const same = catalog.dashboards.find((d) => d.htmlSha256 === htmlSha);
      const norm = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase();
      const twin = catalog.dashboards.find((d) => norm(d.title) === norm(input.title) && norm(d.client) === norm(client));
      if (twin) throw new Error(`Ya existe una card "${twin.title}" para ${twin.client} (${twin.slug}). Para cambiarla usa la actualización de esa card; no se crean duplicados.`);
      if (same) throw new Error(`Ese mismo contenido ya está publicado en el dashboard "${same.title}" (${same.slug}). Para cambiarlo usa la actualización de ese dashboard; no se crean duplicados.`);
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
        client,
        description,
        lang: input.lang ?? "es",
        translations: input.translations,
        publishedBy: actor.id,
        tags,
        dataAsOf: input.dataAsOf,
        createdAt: iso,
        updatedAt: iso,
        htmlSha256: htmlSha,
        htmlBytes: byteLength(html)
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
    const actor = await this.me(signal);
    if (actor.role === "publisher" && opts.allowOtherOwner) throw new Error("Solo el administrador puede modificar dashboards de otras personas.");
    if (actor.client && input.client !== undefined && input.client !== actor.client) throw new Error(`Tu credencial solo permite publicar para el cliente "${actor.client}".`);
    const newSha = input.html !== undefined ? await sha256(input.html) : undefined;
    const { meta, commitSha } = await this.transact(signal, (catalog, now) => {
      const current = catalog.dashboards.find((d) => d.slug === input.slug);
      if (!current) throw new Error(`No existe el dashboard "${input.slug}". Usa dashboards_list para ver los slugs disponibles.`);
      checkOwner(current, actor, opts.allowOtherOwner);
      const merged = {
        title: input.title ?? current.title,
        client: input.client ?? current.client,
        description: input.description ?? current.description,
        tags: input.tags ?? current.tags,
        lang: input.lang ?? current.lang,
        translations: input.translations === null ? undefined : (input.translations ?? current.translations)
      };
      warnings = this.checkContent(input.html, merged);
      const changedHtml = newSha !== undefined && newSha !== current.htmlSha256;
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
        ...(changedHtml ? { htmlSha256: newSha, htmlBytes: byteLength(input.html!) } : {})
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

  async remove(slug: string, signal?: AbortSignal, opts: { allowOtherOwner?: boolean } = {}): Promise<{ meta: DashboardMeta; commitSha: string }> {
    const actor = await this.me(signal);
    if (actor.role === "publisher" && opts.allowOtherOwner) throw new Error("Solo el administrador puede eliminar dashboards de otras personas.");
    return this.transact(signal, (catalog, now) => {
      const current = catalog.dashboards.find((d) => d.slug === slug);
      if (!current) throw new Error(`No existe el dashboard "${slug}". Usa dashboards_list para ver los slugs disponibles.`);
      checkOwner(current, actor, opts.allowOtherOwner);
      return {
        meta: current,
        catalog: removeDashboard(catalog, slug, now),
        files: [{ path: REPO_PATHS.dashboardHtml(slug), content: null }],
        message: `dashboards: eliminar "${current.title}" (${slug})`
      };
    });
  }

  async deployStatus(signal?: AbortSignal): Promise<DeployStatus> {
    assertReady(this.config);
    const [head, run] = await Promise.all([this.gh.headSha(signal), this.gh.latestDeployRun(signal)]);
    return { head, run };
  }
}

/**
 * Servicio que usan las herramientas: valida localmente y añade operaciones compuestas
 * (actualizar datos desde una tabla de Excel) sobre cualquier backend.
 */
export class DashboardService {
  constructor(
    readonly backend: DashboardBackend,
    private readonly blockedTerms: string[]
  ) {}

  get siteUrl(): string | null {
    return this.backend.siteUrl;
  }
  dashboardUrl(slug: string): string | null {
    return dashboardUrlFor(this.backend.siteUrl, slug);
  }
  me(signal?: AbortSignal) {
    return this.backend.me(signal);
  }
  readCatalog(signal?: AbortSignal) {
    return this.backend.readCatalog(signal);
  }
  readHtml(slug: string, signal?: AbortSignal) {
    return this.backend.readHtml(slug, signal);
  }
  create(input: CreateInput, signal?: AbortSignal) {
    return this.backend.create(input, signal);
  }
  update(input: UpdateInput, signal?: AbortSignal, opts: { allowOtherOwner?: boolean } = {}) {
    return this.backend.update(input, signal, opts);
  }
  remove(slug: string, signal?: AbortSignal, opts: { allowOtherOwner?: boolean } = {}) {
    return this.backend.remove(slug, signal, opts);
  }
  deployStatus(signal?: AbortSignal) {
    return this.backend.deployStatus(signal);
  }

  validate(html: string): ValidationResult {
    return validateDashboardHtml(html, { blockedTerms: this.blockedTerms });
  }

  /**
   * Revisa, antes de publicar una card nueva, si ya existe una igual: mismo título y cliente, o
   * exactamente el mismo contenido. Devuelve los motivos (vacío = se puede crear).
   */
  async duplicateIssues(input: { title: string; client: string; html: string }, signal?: AbortSignal): Promise<string[]> {
    const [catalog, sha] = await Promise.all([this.readCatalog(signal), sha256(input.html)]);
    const norm = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase();
    const out: string[] = [];
    const twin = catalog.dashboards.find((d) => norm(d.title) === norm(input.title) && norm(d.client) === norm(input.client));
    if (twin) out.push(`Ya existe la card "${twin.title}" para ${twin.client} (${twin.slug}): actualízala en lugar de crear otra.`);
    const same = catalog.dashboards.find((d) => d.htmlSha256 === sha);
    if (same) out.push(`Este mismo contenido ya está publicado en "${same.title}" (${same.slug}).`);
    return out;
  }

  /** Busca un dashboard publicado con exactamente este HTML (para no duplicar). */
  async findSameContent(html: string, signal?: AbortSignal): Promise<DashboardMeta | null> {
    const [catalog, sha] = await Promise.all([this.readCatalog(signal), sha256(html)]);
    return catalog.dashboards.find((d) => d.htmlSha256 === sha) ?? null;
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
    checkOwner(meta, await this.me(signal), opts.allowOtherOwner);
    const html = await this.readHtml(slug, signal);
    if (html === null) throw new Error(`No se encontró el HTML de "${slug}".`);
    const spec = extractSpec(html);
    const imp = importTable(spec, header, body);
    if (imp.errors.length) {
      throw new ValidationFailed(
        `El archivo no tiene la estructura del dashboard "${slug}":\n- ${imp.errors.slice(0, 15).join("\n- ")}${imp.errors.length > 15 ? `\n- …y ${imp.errors.length - 15} más` : ""}\nColumnas esperadas: mes, segmento, ${Object.keys(spec.measures).join(", ")}. Puedes ver la plantilla con dashboards_get_data_template.`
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
}
