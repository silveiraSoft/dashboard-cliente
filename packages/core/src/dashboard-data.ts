/**
 * Datos de los dashboards "de plantilla" (los generados por scripts/generate-demo-dashboards.ts
 * o creados siguiendo la misma estructura).
 *
 * Estos dashboards guardan TODO su contenido variable en un bloque JSON:
 *   <script id="dashboard-spec" type="application/json">{ ...spec... }</script>
 * y su tabla de datos tiene siempre la misma forma, que es también la del Excel:
 *
 *   | mes     | segmento | <medida 1> | <medida 2> | ... |
 *   | 2026-11 | Norte    | 410000     | 132000     | ... |
 *
 * Así, actualizar un dashboard con un Excel nuevo es reemplazar `months`, `rows` y `dataAsOf`
 * del bloque JSON, sin tocar el diseño ni el código.
 */
import { normalizeForMatch } from "./sensitive.js";

export const SPEC_SCRIPT_ID = "dashboard-spec";
const SPEC_RE = /(<script\b[^>]*\bid=["']dashboard-spec["'][^>]*>)([\s\S]*?)(<\/script>)/i;

export type LocalizedText = string | { es: string; en?: string };

export interface SpecMeasure {
  label: LocalizedText;
  format: string;
  agg: "sum" | "avg";
  weight?: string;
}

export interface SpecRow {
  m: string;
  s: string;
  v: Record<string, number>;
}

export interface DashboardSpec {
  slug?: string;
  dataAsOf: string;
  months: string[];
  segments: string[];
  segmentLabels?: Record<string, LocalizedText>;
  dimensionLabel?: LocalizedText;
  measures: Record<string, SpecMeasure>;
  rows: SpecRow[];
  [key: string]: unknown;
}

export const MAX_SEGMENTS = 8;
export const MAX_MONTHS = 60;

/** JSON seguro dentro de <script>: sin "</" ni separadores de línea Unicode sin escapar. */
export function safeJsonForScript(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c").replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029");
}

export function hasTemplateSpec(html: string): boolean {
  return SPEC_RE.test(html);
}

export function extractSpec(html: string): DashboardSpec {
  const m = SPEC_RE.exec(html);
  if (!m) throw new Error('Este dashboard no usa la plantilla de datos (no tiene <script id="dashboard-spec">). Actualízalo regenerando el HTML completo con dashboards_update.');
  let spec: unknown;
  try {
    spec = JSON.parse(m[2] ?? "");
  } catch {
    throw new Error("El bloque de datos del dashboard no es JSON válido.");
  }
  const s = spec as Partial<DashboardSpec>;
  if (!s || typeof s !== "object" || !Array.isArray(s.rows) || !Array.isArray(s.months) || !Array.isArray(s.segments) || !s.measures) {
    throw new Error("El bloque de datos del dashboard no tiene la estructura esperada (months, segments, measures, rows).");
  }
  return s as DashboardSpec;
}

export function replaceSpec(html: string, spec: DashboardSpec): string {
  if (!SPEC_RE.test(html)) throw new Error("El dashboard no tiene bloque de datos de plantilla.");
  return html.replace(SPEC_RE, (_all, open: string, _body: string, close: string) => `${open}${safeJsonForScript(spec)}${close}`);
}

function textOf(t: LocalizedText | undefined, lang: "es" | "en" = "es"): string {
  if (t === undefined) return "";
  return typeof t === "string" ? t : (lang === "en" ? (t.en ?? t.es) : t.es);
}

const MONTH_ALIASES = ["mes", "month", "periodo", "period", "fecha", "date"];
const SEGMENT_ALIASES = ["segmento", "segment", "dimension", "dimensión"];

type Cell = string | number | boolean | null;

function key(v: Cell): string {
  return normalizeForMatch(String(v ?? "").trim()).replace(/\s+/g, " ");
}

/** "2026-11", "2026-11-30", Date ISO o número de serie de Excel -> "2026-11". */
export function toMonth(v: Cell): string | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number" && v > 20000 && v < 80000) {
    const d = new Date(Date.UTC(1899, 11, 30) + v * 86_400_000);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  }
  const s = String(v).trim();
  const m = /^(\d{4})[-/](\d{1,2})(?:[-/]\d{1,2})?(?:T.*)?$/.exec(s);
  if (!m) return null;
  const month = Number(m[2]);
  if (month < 1 || month > 12) return null;
  return `${m[1]}-${String(month).padStart(2, "0")}`;
}

function toNumber(v: Cell): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  let s = v.trim().replace(/\s|\$|%|US/g, "");
  if (s === "") return null;
  // 1.234,5 (es) o 1,234.5 (en)
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  else if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, "");
  else s = s.replace(",", ".");
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export interface TableImport {
  months: string[];
  segments: string[];
  rows: SpecRow[];
  newSegments: string[];
  missingSegments: string[];
  errors: string[];
  warnings: string[];
}

/**
 * Convierte la tabla de un Excel/CSV (encabezado + filas) en filas del dashboard.
 * Acepta como encabezados la clave de la medida (p. ej. "primas") o su etiqueta en español o
 * inglés (p. ej. "Primas emitidas"), sin importar mayúsculas ni tildes.
 */
export function importTable(spec: DashboardSpec, header: Cell[], body: Cell[][]): TableImport {
  const errors: string[] = [];
  const warnings: string[] = [];
  const cols = header.map(key);
  const findCol = (names: string[]) => cols.findIndex((c) => names.map((n) => normalizeForMatch(n)).includes(c));

  const monthCol = findCol(MONTH_ALIASES);
  const dimLabels = [textOf(spec.dimensionLabel), textOf(spec.dimensionLabel, "en")].filter(Boolean);
  const segCol = findCol([...SEGMENT_ALIASES, ...dimLabels]);
  if (monthCol < 0) errors.push(`Falta la columna del mes (usa "mes" con valores AAAA-MM).`);
  if (segCol < 0) errors.push(`Falta la columna del segmento (usa "segmento"${dimLabels[0] ? ` o "${dimLabels[0]}"` : ""}).`);

  const measureCols: Record<string, number> = {};
  for (const [k, m] of Object.entries(spec.measures)) {
    const idx = findCol([k, textOf(m.label), textOf(m.label, "en")]);
    if (idx < 0) errors.push(`Falta la columna de la medida "${k}" (${textOf(m.label)}).`);
    else measureCols[k] = idx;
  }
  const known = new Set([monthCol, segCol, ...Object.values(measureCols)]);
  const extra = header.filter((h, i) => !known.has(i) && String(h ?? "").trim() !== "").map(String);
  if (extra.length) warnings.push(`Se ignoran columnas que el dashboard no usa: ${extra.slice(0, 8).join(", ")}.`);
  if (errors.length) return { months: [], segments: [], rows: [], newSegments: [], missingSegments: [], errors, warnings };

  // Segmentos: se reconocen por id o por su etiqueta en cualquier idioma.
  const segAlias = new Map<string, string>();
  for (const s of spec.segments) {
    segAlias.set(key(s), s);
    const lab = spec.segmentLabels?.[s];
    if (lab) {
      segAlias.set(key(textOf(lab)), s);
      segAlias.set(key(textOf(lab, "en")), s);
    }
  }

  const rows: SpecRow[] = [];
  const seen = new Set<string>();
  const segOrder: string[] = [];
  body.forEach((r, i) => {
    const line = i + 2;
    if (!r || r.every((c) => c === null || String(c).trim() === "")) return;
    const m = toMonth(r[monthCol] ?? null);
    const rawSeg = String(r[segCol] ?? "").trim();
    if (!m) return void errors.push(`Fila ${line}: mes inválido "${String(r[monthCol] ?? "")}" (usa AAAA-MM).`);
    if (!rawSeg) return void errors.push(`Fila ${line}: falta el segmento.`);
    if (rawSeg.length > 60) return void errors.push(`Fila ${line}: el segmento es demasiado largo.`);
    const s = segAlias.get(key(rawSeg)) ?? rawSeg;
    const dup = `${m}|${s}`;
    if (seen.has(dup)) return void errors.push(`Fila ${line}: ${m} / ${rawSeg} está repetido.`);
    seen.add(dup);
    const v: Record<string, number> = {};
    for (const [k, idx] of Object.entries(measureCols)) {
      const n = toNumber(r[idx] ?? null);
      if (n === null) return void errors.push(`Fila ${line}: valor no numérico en "${k}" (${String(r[idx] ?? "vacío")}).`);
      v[k] = Math.round(n * 100) / 100;
    }
    if (!segOrder.includes(s)) segOrder.push(s);
    rows.push({ m, s, v });
  });

  const months = [...new Set(rows.map((r) => r.m))].sort();
  // Conserva el orden original de los segmentos y agrega los nuevos al final.
  const segments = [...spec.segments.filter((s) => segOrder.includes(s)), ...segOrder.filter((s) => !spec.segments.includes(s))];
  const newSegments = segments.filter((s) => !spec.segments.includes(s));
  const missingSegments = spec.segments.filter((s) => !segments.includes(s));

  if (rows.length === 0) errors.push("El archivo no tiene filas de datos.");
  if (segments.length > MAX_SEGMENTS) errors.push(`Hay ${segments.length} segmentos; el máximo es ${MAX_SEGMENTS}. Agrupa los menores en "Otros".`);
  if (months.length > MAX_MONTHS) errors.push(`Hay ${months.length} meses; el máximo es ${MAX_MONTHS}. Deja los últimos 24–36 meses.`);
  for (const mo of months) {
    for (const s of segments) if (!seen.has(`${mo}|${s}`)) warnings.push(`Falta el dato de ${s} en ${mo}.`);
  }
  if (warnings.length > 12) warnings.splice(12, warnings.length - 12, "…y más datos faltantes.");
  if (newSegments.length) warnings.push(`Segmentos nuevos (se mostrarán con el mismo nombre en ambos idiomas): ${newSegments.join(", ")}.`);
  if (missingSegments.length) warnings.push(`Segmentos que ya no aparecen y se quitarán del dashboard: ${missingSegments.join(", ")}.`);
  if (months.length < 2) warnings.push("Solo hay un mes: la tendencia y la comparación con el periodo anterior quedarán vacías.");

  return { months, segments, rows, newSegments, missingSegments, errors, warnings };
}

/** Último día del mes AAAA-MM. */
export function endOfMonth(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m, 0));
  return d.toISOString().slice(0, 10);
}

/** Tabla (encabezado + filas) para exportar a Excel/CSV a partir del spec. */
export function specToTable(spec: DashboardSpec): { header: string[]; rows: Array<Array<string | number>> } {
  const keys = Object.keys(spec.measures);
  return {
    header: ["mes", "segmento", ...keys],
    rows: spec.rows.map((r) => [r.m, r.s, ...keys.map((k) => r.v[k] ?? 0)])
  };
}

export function measureDictionary(spec: DashboardSpec): Array<{ column: string; es: string; en: string; format: string; agg: string }> {
  return [
    { column: "mes", es: "Mes (AAAA-MM)", en: "Month (YYYY-MM)", format: "texto", agg: "" },
    { column: "segmento", es: textOf(spec.dimensionLabel) || "Segmento", en: textOf(spec.dimensionLabel, "en") || "Segment", format: "texto", agg: "" },
    ...Object.entries(spec.measures).map(([k, m]) => ({ column: k, es: textOf(m.label), en: textOf(m.label, "en"), format: m.format, agg: m.agg === "avg" ? (m.weight ? `promedio ponderado por ${m.weight}` : "promedio") : "suma" }))
  ];
}
