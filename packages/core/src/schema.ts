/**
 * Esquema del catálogo de dashboards.
 *
 * El catálogo (`content/catalog.json`) es la única fuente de verdad de los metadatos.
 * Lo escriben el servidor MCP (mediante commits) y lo leen el build del sitio y el portal.
 * Todo texto que llega aquí se trata como dato no confiable: el portal lo pinta con
 * `textContent`, nunca con `innerHTML`.
 */
import * as z from "zod";

export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const MAX_SLUG_LENGTH = 64;

/** Caracteres de control (salvo tab/salto de línea) no tienen cabida en metadatos. */
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‪-‮⁦-⁩]/;

const safeText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .min(1, `${label} no puede estar vacío`)
    .max(max, `${label} admite como máximo ${max} caracteres`)
    .refine((v) => !CONTROL_CHARS.test(v), `${label} contiene caracteres de control no permitidos`);

export const SlugSchema = z
  .string()
  .min(3, "El slug necesita al menos 3 caracteres")
  .max(MAX_SLUG_LENGTH, `El slug admite como máximo ${MAX_SLUG_LENGTH} caracteres`)
  .regex(SLUG_PATTERN, "El slug solo admite minúsculas, números y guiones (ej. ventas-q4-2026)");

/** Fecha ISO-8601 completa con zona (la que escribe el MCP). */
export const IsoDateTimeSchema = z.iso.datetime({ offset: true });
/** Fecha de corte de los datos, AAAA-MM-DD. */
export const IsoDateSchema = z.iso.date();

export const TagSchema = z
  .string()
  .trim()
  .min(1)
  .max(24, "Cada etiqueta admite como máximo 24 caracteres")
  .regex(/^[\p{L}\p{N}][\p{L}\p{N} _\-]*$/u, "Las etiquetas solo admiten letras, números, espacios, _ y -");

/** Idiomas soportados por el portal y los dashboards. */
export const LANGS = ["es", "en"] as const;
export type Lang = (typeof LANGS)[number];
export const LangSchema = z.enum(LANGS);

const DescriptionSchema = z
  .string()
  .trim()
  .max(400, "La descripción admite como máximo 400 caracteres")
  .refine((v) => !CONTROL_CHARS.test(v), "La descripción contiene caracteres de control no permitidos");

/** Título y descripción en otro idioma. */
export const TranslationSchema = z.strictObject({
  title: safeText(120, "El título traducido"),
  description: DescriptionSchema.default("")
});
export type Translation = z.infer<typeof TranslationSchema>;

export const TranslationsSchema = z.strictObject({
  es: TranslationSchema.optional(),
  en: TranslationSchema.optional()
});
export type Translations = z.infer<typeof TranslationsSchema>;

export const DashboardMetaSchema = z.strictObject({
  slug: SlugSchema,
  title: safeText(120, "El título"),
  client: safeText(80, "El cliente"),
  description: DescriptionSchema.default(""),
  /** Idioma de `title` y `description`. */
  lang: LangSchema.default("es"),
  /** Título/descripción en otros idiomas (opcional). */
  translations: TranslationsSchema.optional(),
  tags: z.array(TagSchema).max(8, "Máximo 8 etiquetas").default([]),
  /** Usuario de GitHub que publicó el dashboard (lo registra el conector). */
  publishedBy: z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/).optional(),
  /** Fecha de corte de los datos que muestra el dashboard (opcional). */
  dataAsOf: IsoDateSchema.optional(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
  /** SHA-256 hex del HTML publicado: permite detectar cambios y verificar integridad. */
  htmlSha256: z.string().regex(/^[a-f0-9]{64}$/),
  htmlBytes: z.number().int().positive()
});

export type DashboardMeta = z.infer<typeof DashboardMetaSchema>;

export const CatalogSchema = z
  .strictObject({
    version: z.literal(1),
    updatedAt: IsoDateTimeSchema,
    dashboards: z.array(DashboardMetaSchema).max(500)
  })
  .superRefine((catalog, ctx) => {
    const seen = new Set<string>();
    for (const [i, d] of catalog.dashboards.entries()) {
      if (seen.has(d.slug)) {
        ctx.addIssue({ code: "custom", message: `Slug duplicado: ${d.slug}`, path: ["dashboards", i, "slug"] });
      }
      seen.add(d.slug);
    }
  });

export type Catalog = z.infer<typeof CatalogSchema>;

/** Lo que el portal recibe: el catálogo publicado (mismos campos). */
export type PublicCatalog = Catalog;

/** Título y descripción de un dashboard en el idioma pedido (con respaldo al original). */
export function localizedMeta(meta: Pick<DashboardMeta, "title" | "description" | "lang" | "translations">, lang: Lang): { title: string; description: string; translated: boolean } {
  if (meta.lang === lang) return { title: meta.title, description: meta.description, translated: true };
  const t = meta.translations?.[lang];
  if (t) return { title: t.title, description: t.description, translated: true };
  return { title: meta.title, description: meta.description, translated: false };
}

export function emptyCatalog(now = new Date()): Catalog {
  return { version: 1, updatedAt: now.toISOString(), dashboards: [] };
}

/** Rutas dentro del repositorio. Se usan en el build y en el MCP. */
export const REPO_PATHS = {
  catalog: "content/catalog.json",
  dashboardHtml: (slug: string) => `content/dashboards/${slug}.html`
} as const;

/** Rutas publicadas en el sitio (relativas a la base del sitio). */
export const SITE_PATHS = {
  catalog: "data/catalog.json",
  dashboard: (slug: string) => `data/d/${slug}.json`
} as const;
