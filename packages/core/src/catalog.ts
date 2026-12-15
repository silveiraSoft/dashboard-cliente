/**
 * Operaciones puras sobre el catálogo. Las usan el portal (filtros), el build y el MCP (CRUD).
 * No dependen de Node ni del navegador.
 */
import { CatalogSchema, type Catalog, type DashboardMeta, MAX_SLUG_LENGTH, SLUG_PATTERN } from "./schema.js";
import { normalizeForMatch } from "./sensitive.js";

export function slugify(text: string): string {
  const base = normalizeForMatch(text)
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-+$/g, "");
  return base.length >= 3 ? base : `dashboard-${base || "nuevo"}`.slice(0, MAX_SLUG_LENGTH);
}

/** Devuelve un slug libre: `ventas`, `ventas-2`, `ventas-3`... */
export function uniqueSlug(desired: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(desired)) return desired;
  for (let i = 2; i < 1000; i++) {
    const suffix = `-${i}`;
    const candidate = `${desired.slice(0, MAX_SLUG_LENGTH - suffix.length).replace(/-+$/, "")}${suffix}`;
    if (!used.has(candidate) && SLUG_PATTERN.test(candidate)) return candidate;
  }
  throw new Error("No se encontró un slug libre; elige uno manualmente.");
}

export function sortByUpdatedDesc(list: readonly DashboardMeta[]): DashboardMeta[] {
  return [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.title.localeCompare(b.title, "es"));
}

export function upsertDashboard(catalog: Catalog, meta: DashboardMeta, now = new Date()): Catalog {
  const others = catalog.dashboards.filter((d) => d.slug !== meta.slug);
  const next: Catalog = { version: 1, updatedAt: now.toISOString(), dashboards: sortByUpdatedDesc([...others, meta]) };
  return CatalogSchema.parse(next);
}

export function removeDashboard(catalog: Catalog, slug: string, now = new Date()): Catalog {
  return CatalogSchema.parse({
    version: 1,
    updatedAt: now.toISOString(),
    dashboards: catalog.dashboards.filter((d) => d.slug !== slug)
  });
}

export interface DashboardFilter {
  /** Texto libre: busca en título, descripción, etiquetas y cliente (sin tildes ni mayúsculas). */
  query?: string;
  /** Cliente exacto (sin distinguir mayúsculas/tildes). */
  client?: string;
  /** Fecha AAAA-MM-DD inclusiva sobre `updatedAt`. */
  updatedFrom?: string;
  /** Fecha AAAA-MM-DD inclusiva sobre `updatedAt`. */
  updatedTo?: string;
}

/** Fecha calendario (AAAA-MM-DD) de un ISO con zona, en la zona indicada. */
export function isoDay(iso: string, timeZone = "UTC"): string {
  const d = new Date(iso);
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function filterDashboards(list: readonly DashboardMeta[], filter: DashboardFilter, timeZone = "UTC"): DashboardMeta[] {
  const terms = normalizeForMatch(filter.query ?? "")
    .split(/\s+/)
    .filter(Boolean);
  const client = filter.client ? normalizeForMatch(filter.client.trim()) : "";
  return list.filter((d) => {
    if (client && normalizeForMatch(d.client) !== client) return false;
    const day = isoDay(d.updatedAt, timeZone);
    if (filter.updatedFrom && day < filter.updatedFrom) return false;
    if (filter.updatedTo && day > filter.updatedTo) return false;
    if (terms.length) {
      const tr = Object.values(d.translations ?? {}).flatMap((t) => (t ? [t.title, t.description] : []));
      const hay = normalizeForMatch([d.title, d.description, d.client, ...d.tags, ...tr].join(" "));
      if (!terms.every((t) => hay.includes(t))) return false;
    }
    return true;
  });
}

export interface ClientSummary {
  client: string;
  count: number;
  lastUpdatedAt: string;
}

export function listClients(list: readonly DashboardMeta[]): ClientSummary[] {
  const map = new Map<string, ClientSummary>();
  for (const d of list) {
    const key = normalizeForMatch(d.client);
    const cur = map.get(key);
    if (!cur) map.set(key, { client: d.client, count: 1, lastUpdatedAt: d.updatedAt });
    else {
      cur.count++;
      if (d.updatedAt > cur.lastUpdatedAt) cur.lastUpdatedAt = d.updatedAt;
    }
  }
  return [...map.values()].sort((a, b) => a.client.localeCompare(b.client, "es"));
}
