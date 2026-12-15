/**
 * Genera los dashboards de demostración en content/ con datos 100 % FICTICIOS.
 *
 * - Clientes con prefijo "Demo" y nombres genéricos (Alfa, Beta...): no corresponden a empresas reales.
 * - Cifras producidas por un generador pseudoaleatorio con semilla fija (reproducible).
 * - Cada HTML es autocontenido (SVG + JS propio, sin CDNs) y pasa la validación de seguridad.
 *
 * Uso: npm run demo:generate
 */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CatalogSchema, emptyCatalog, upsertDashboard, validateDashboardHtml, formatFindings, safeJsonForScript, type DashboardMeta } from "@dashboards/core";
import { sha256Hex } from "./lib/hash.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const RUNTIME = await readFile(join(root, "scripts/demo/runtime.js"), "utf8");
const STYLES = await readFile(join(root, "scripts/demo/styles.css"), "utf8");

type Format = "int" | "money" | "pct" | "pts" | "km" | "liters" | "kg" | "mwh" | "days";
interface MeasureDef {
  label: string;
  format: Format;
  agg: "sum" | "avg";
  weight?: string;
  higherIsBetter?: boolean;
  zeroBase?: boolean;
  /** Generación */
  kind: "mult" | "add";
  base: number;
  growth: number; // por mes (mult: tasa; add: puntos)
  season: number; // amplitud relativa (mult) o absoluta (add)
  noise: number;
  segSpread: number[]; // multiplicador (mult) o desplazamiento (add) por segmento
  min?: number;
  max?: number;
}
interface DemoSpec {
  slug: string;
  title: string;
  client: string;
  description: string;
  tags: string[];
  updatedAt: string;
  createdAt: string;
  dataAsOf: string;
  seed: number;
  dimensionLabel: string;
  /** Texto de la opción "todos" del filtro (p. ej. "Todas las regiones"). */
  allLabel: string;
  segments: string[];
  measures: Record<string, MeasureDef>;
  kpis: Array<{ measure: string; label?: string }>;
  line: { measure: string; title: string; subtitle: string; maxSeries?: number };
  bars: { measure: string; title: string; subtitle: string };
  table: { title: string; subtitle: string; measures: string[] };
  source: string;
  defaultMonths?: number;
}

/** Textos en inglés de cada demo (el español va en la propia especificación). */
interface EnglishText {
  title: string;
  description: string;
  dimensionLabel: string;
  allLabel: string;
  segments: Record<string, string>;
  measures: Record<string, string>;
  kpis?: Record<string, string>;
  line: { title: string; subtitle: string };
  bars: { title: string; subtitle: string };
  table: { title: string; subtitle: string };
}
const SORT_HINT = { es: "Haz clic en un encabezado para ordenar", en: "Click a header to sort" };
const SOURCE = { es: "Datos sintéticos generados para demostración", en: "Synthetic data generated for demonstration" };

const EN: Record<string, EnglishText> = {
  "siniestralidad-autos-hogar": {
    title: "Loss ratio by line of business",
    description: "Written premiums, paid claims and loss ratio for auto, home, life and health insurance.",
    dimensionLabel: "Line",
    allLabel: "All lines",
    segments: { Autos: "Auto", Hogar: "Home", Vida: "Life", Salud: "Health" },
    measures: { primas: "Written premiums", siniestros: "Paid claims", indice: "Loss ratio", polizas: "Policies in force" },
    line: { title: "Monthly loss ratio", subtitle: "Paid claims over written premiums, by line" },
    bars: { title: "Premiums by line", subtitle: "Total for the selected period" },
    table: { title: "Summary by line", subtitle: SORT_HINT.en }
  },
  "fondos-flujo-neto": {
    title: "Investment funds: net flows and assets",
    description: "Contributions, redemptions and assets under management of four fictitious funds, with their relative share.",
    dimensionLabel: "Fund",
    allLabel: "All funds",
    segments: { "Fondo Horizonte": "Horizon Fund", "Fondo Prisma": "Prism Fund", "Fondo Cauce": "Channel Fund", "Fondo Meridiano": "Meridian Fund" },
    measures: { patrimonio: "Assets under management", aportes: "Contributions", rescates: "Redemptions", partes: "Investors" },
    kpis: { patrimonio: "Average assets" },
    line: { title: "Assets under management", subtitle: "Monthly average by fund" },
    bars: { title: "Contributions by fund", subtitle: "Total for the selected period" },
    table: { title: "Summary by fund", subtitle: SORT_HINT.en }
  },
  "operacion-de-flota": {
    title: "Fleet operations",
    description: "Distance driven, fuel consumption and on-time deliveries by region. Metric units with their imperial equivalent.",
    dimensionLabel: "Region",
    allLabel: "All regions",
    segments: { Norte: "North", Centro: "Central", Sur: "South", Costa: "Coast", Andina: "Highlands" },
    measures: { km: "Distance driven", litros: "Fuel", atiempo: "On-time deliveries", entregas: "Deliveries" },
    line: { title: "On-time deliveries", subtitle: "Monthly percentage by region" },
    bars: { title: "Distance by region", subtitle: "Kilometers in the period (miles in parentheses)" },
    table: { title: "Summary by region", subtitle: SORT_HINT.en }
  },
  "inventario-por-bodega": {
    title: "Inventory and turnover by warehouse",
    description: "Stored weight, days of inventory and shipments by warehouse.",
    dimensionLabel: "Warehouse",
    allLabel: "All warehouses",
    segments: { "Bodega 1": "Warehouse 1", "Bodega 2": "Warehouse 2", "Bodega 3": "Warehouse 3", "Bodega 4": "Warehouse 4" },
    measures: { kg: "Stored weight", dias: "Days of inventory", despachos: "Shipments" },
    kpis: { kg: "Average stored weight" },
    line: { title: "Days of inventory", subtitle: "Monthly average by warehouse" },
    bars: { title: "Shipments by warehouse", subtitle: "Total for the selected period" },
    table: { title: "Summary by warehouse", subtitle: SORT_HINT.en }
  },
  "ventas-por-canal": {
    title: "Sales by channel",
    description: "Revenue, orders and conversion for physical stores, e-commerce, the app and distributors.",
    dimensionLabel: "Channel",
    allLabel: "All channels",
    segments: { Tiendas: "Stores", "Comercio electrónico": "E-commerce", "App móvil": "Mobile app", Distribuidores: "Distributors" },
    measures: { ingresos: "Revenue", pedidos: "Orders", conversion: "Conversion" },
    kpis: { conversion: "Average conversion" },
    line: { title: "Monthly revenue", subtitle: "By sales channel" },
    bars: { title: "Orders by channel", subtitle: "Total for the selected period" },
    table: { title: "Summary by channel", subtitle: SORT_HINT.en }
  },
  "experiencia-de-cliente-nps": {
    title: "Customer experience (NPS)",
    description: "Net Promoter Score, survey responses and complaints by touchpoint.",
    dimensionLabel: "Touchpoint",
    allLabel: "All touchpoints",
    segments: { Tienda: "Store", "Sitio web": "Website", "Centro de llamadas": "Call center", Chat: "Chat" },
    measures: { nps: "NPS", encuestas: "Survey responses", reclamos: "Complaints" },
    kpis: { nps: "Weighted NPS" },
    line: { title: "Monthly NPS", subtitle: "By touchpoint (from −100 to 100)" },
    bars: { title: "Complaints by touchpoint", subtitle: "Total for the selected period" },
    table: { title: "Summary by touchpoint", subtitle: SORT_HINT.en }
  },
  "consumo-energetico-plantas": {
    title: "Energy consumption by plant",
    description: "Energy consumed, output produced and share of renewable sources.",
    dimensionLabel: "Plant",
    allLabel: "All plants",
    segments: { "Planta Río": "River Plant", "Planta Valle": "Valley Plant", "Planta Meseta": "Plateau Plant" },
    measures: { mwh: "Energy consumed", renovable: "Renewable share", produccion: "Output" },
    line: { title: "Renewable energy", subtitle: "Share of consumption, by plant" },
    bars: { title: "Consumption by plant", subtitle: "Total for the selected period" },
    table: { title: "Summary by plant", subtitle: SORT_HINT.en }
  }
};

const tx = (es: string, en: string | undefined) => ({ es, en: en ?? es });

/** PRNG determinista (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function monthsEnding(lastMonth: string, n: number): string[] {
  const [y, m] = lastMonth.split("-").map(Number) as [number, number];
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

function generateRows(spec: DemoSpec, months: string[]) {
  const rand = rng(spec.seed);
  const rows: Array<{ m: string; s: string; v: Record<string, number> }> = [];
  months.forEach((m, t) => {
    spec.segments.forEach((s, i) => {
      const v: Record<string, number> = {};
      for (const [key, def] of Object.entries(spec.measures)) {
        const seasonal = Math.sin((2 * Math.PI * (t + i)) / 12);
        const jitter = (rand() - 0.5) * 2 * def.noise;
        let value: number;
        if (def.kind === "mult") {
          value = def.base * (def.segSpread[i] ?? 1) * Math.pow(1 + def.growth, t) * (1 + def.season * seasonal) * (1 + jitter);
        } else {
          value = def.base + (def.segSpread[i] ?? 0) + def.growth * t + def.season * seasonal + jitter;
        }
        if (def.min !== undefined) value = Math.max(def.min, value);
        if (def.max !== undefined) value = Math.min(def.max, value);
        v[key] = Math.round(value * 100) / 100;
      }
      rows.push({ m, s, v });
    });
  });
  return rows;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function buildHtml(spec: DemoSpec): string {
  const months = monthsEnding(spec.dataAsOf.slice(0, 7), 24);
  const en = EN[spec.slug];
  if (!en) throw new Error(`Falta la traducción al inglés de ${spec.slug}`);
  for (const s of spec.segments) if (!en.segments[s]) throw new Error(`Falta traducir el segmento "${s}" de ${spec.slug}`);
  const payload = {
    slug: spec.slug,
    title: tx(spec.title, en.title),
    client: spec.client,
    description: tx(spec.description, en.description),
    dataAsOf: spec.dataAsOf,
    source: SOURCE,
    dimensionLabel: tx(spec.dimensionLabel, en.dimensionLabel),
    allLabel: tx(spec.allLabel, en.allLabel),
    segments: spec.segments,
    segmentLabels: Object.fromEntries(spec.segments.map((s) => [s, tx(s, en.segments[s])])),
    measures: Object.fromEntries(
      Object.entries(spec.measures).map(([k, d]) => [k, { label: tx(d.label, en.measures[k]), format: d.format, agg: d.agg, weight: d.weight, higherIsBetter: d.higherIsBetter, zeroBase: d.zeroBase }])
    ),
    kpis: spec.kpis.map((k) => (k.label ? { measure: k.measure, label: tx(k.label, en.kpis?.[k.measure]) } : { measure: k.measure })),
    line: { ...spec.line, title: tx(spec.line.title, en.line.title), subtitle: tx(spec.line.subtitle, en.line.subtitle) },
    bars: { ...spec.bars, title: tx(spec.bars.title, en.bars.title), subtitle: tx(spec.bars.subtitle, en.bars.subtitle) },
    table: { ...spec.table, title: tx(spec.table.title, en.table.title), subtitle: tx(spec.table.subtitle, en.table.subtitle) },
    defaultMonths: spec.defaultMonths ?? 12,
    months,
    rows: generateRows(spec, months)
  };
  // Bloque JSON de datos: el conector MCP lo reemplaza al actualizar desde un Excel.
  const json = safeJsonForScript(payload);
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(spec.title)} · ${escapeHtml(spec.client)}</title>
<style>
${STYLES}</style>
</head>
<body>
<main id="root"></main>
<script id="dashboard-spec" type="application/json">${json}</script>
<script>
${RUNTIME}</script>
</body>
</html>
`;
}

/* ------------------------------------------------------------------ */
/* Catálogo de demos (clientes y cifras ficticias)                     */
/* ------------------------------------------------------------------ */

const demos: DemoSpec[] = [
  {
    slug: "siniestralidad-autos-hogar",
    title: "Siniestralidad por ramo",
    client: "Demo Alfa Seguros",
    description: "Primas, siniestros pagados e índice de siniestralidad de los ramos de autos, hogar, vida y salud.",
    tags: ["seguros", "siniestros", "mensual"],
    createdAt: "2026-09-02T14:10:00.000Z",
    updatedAt: "2026-12-14T15:42:00.000Z",
    dataAsOf: "2026-11-30",
    seed: 101,
    dimensionLabel: "Ramo",
    allLabel: "Todos los ramos",
    segments: ["Autos", "Hogar", "Vida", "Salud"],
    measures: {
      primas: { label: "Primas emitidas", format: "money", agg: "sum", kind: "mult", base: 4_200_000, growth: 0.006, season: 0.06, noise: 0.05, segSpread: [1.6, 0.7, 1.1, 0.9] },
      siniestros: { label: "Siniestros pagados", format: "money", agg: "sum", higherIsBetter: false, kind: "mult", base: 2_600_000, growth: 0.004, season: 0.1, noise: 0.09, segSpread: [1.15, 0.38, 0.55, 0.72] },
      indice: { label: "Índice de siniestralidad", format: "pct", agg: "avg", weight: "primas", higherIsBetter: false, zeroBase: false, kind: "add", base: 58, growth: -0.12, season: 4, noise: 3, segSpread: [7, -14, -9, 2], min: 20, max: 95 },
      polizas: { label: "Pólizas vigentes", format: "int", agg: "avg", kind: "mult", base: 38_000, growth: 0.005, season: 0.01, noise: 0.01, segSpread: [1.4, 1.1, 0.6, 0.8] }
    },
    kpis: [{ measure: "primas" }, { measure: "siniestros" }, { measure: "indice" }, { measure: "polizas" }],
    line: { measure: "indice", title: "Índice de siniestralidad mensual", subtitle: "Siniestros pagados sobre primas emitidas, por ramo" },
    bars: { measure: "primas", title: "Primas por ramo", subtitle: "Total del periodo seleccionado" },
    table: { title: "Resumen por ramo", subtitle: "Haz clic en un encabezado para ordenar", measures: ["primas", "siniestros", "indice", "polizas"] },
    source: "Datos sintéticos generados para demostración"
  },
  {
    slug: "fondos-flujo-neto",
    title: "Fondos de inversión: flujo neto y patrimonio",
    client: "Demo Alfa Seguros",
    description: "Aportes, rescates y patrimonio administrado de cuatro fondos ficticios, con su participación relativa.",
    tags: ["inversiones", "fondos", "patrimonio"],
    createdAt: "2026-08-18T12:00:00.000Z",
    updatedAt: "2026-12-09T13:05:00.000Z",
    dataAsOf: "2026-11-30",
    seed: 202,
    dimensionLabel: "Fondo",
    allLabel: "Todos los fondos",
    segments: ["Fondo Horizonte", "Fondo Prisma", "Fondo Cauce", "Fondo Meridiano"],
    measures: {
      patrimonio: { label: "Patrimonio administrado", format: "money", agg: "avg", kind: "mult", base: 180_000_000, growth: 0.008, season: 0.02, noise: 0.02, segSpread: [1.8, 1.1, 0.7, 0.45] },
      aportes: { label: "Aportes", format: "money", agg: "sum", kind: "mult", base: 9_000_000, growth: 0.006, season: 0.12, noise: 0.15, segSpread: [1.7, 1.2, 0.8, 0.5] },
      rescates: { label: "Rescates", format: "money", agg: "sum", higherIsBetter: false, kind: "mult", base: 7_600_000, growth: 0.004, season: 0.15, noise: 0.18, segSpread: [1.5, 1.25, 0.9, 0.6] },
      partes: { label: "Partícipes", format: "int", agg: "avg", kind: "mult", base: 12_400, growth: 0.007, season: 0.01, noise: 0.01, segSpread: [1.9, 1.2, 0.8, 0.4] }
    },
    kpis: [{ measure: "patrimonio", label: "Patrimonio promedio" }, { measure: "aportes" }, { measure: "rescates" }, { measure: "partes" }],
    line: { measure: "patrimonio", title: "Patrimonio administrado", subtitle: "Promedio mensual por fondo" },
    bars: { measure: "aportes", title: "Aportes por fondo", subtitle: "Total del periodo seleccionado" },
    table: { title: "Resumen por fondo", subtitle: "Haz clic en un encabezado para ordenar", measures: ["patrimonio", "aportes", "rescates", "partes"] },
    source: "Datos sintéticos generados para demostración"
  },
  {
    slug: "operacion-de-flota",
    title: "Operación de flota",
    client: "Demo Beta Logística",
    description: "Distancia recorrida, consumo de combustible y entregas a tiempo por región. Unidades métricas con su equivalente imperial.",
    tags: ["logística", "flota", "operaciones"],
    createdAt: "2026-07-01T09:00:00.000Z",
    updatedAt: "2026-12-12T18:20:00.000Z",
    dataAsOf: "2026-11-30",
    seed: 303,
    dimensionLabel: "Región",
    allLabel: "Todas las regiones",
    segments: ["Norte", "Centro", "Sur", "Costa", "Andina"],
    measures: {
      km: { label: "Distancia recorrida", format: "km", agg: "sum", kind: "mult", base: 410_000, growth: 0.004, season: 0.08, noise: 0.05, segSpread: [1.2, 1.5, 0.9, 0.8, 0.6] },
      litros: { label: "Combustible", format: "liters", agg: "sum", higherIsBetter: false, kind: "mult", base: 132_000, growth: 0.002, season: 0.09, noise: 0.06, segSpread: [1.25, 1.45, 0.95, 0.78, 0.66] },
      atiempo: { label: "Entregas a tiempo", format: "pct", agg: "avg", zeroBase: false, kind: "add", base: 91, growth: 0.08, season: 1.6, noise: 1.4, segSpread: [0.5, 1.8, -2.2, -0.6, -3.4], min: 70, max: 99.5 },
      entregas: { label: "Entregas", format: "int", agg: "sum", kind: "mult", base: 21_000, growth: 0.005, season: 0.12, noise: 0.05, segSpread: [1.1, 1.7, 0.85, 0.75, 0.5] }
    },
    kpis: [{ measure: "km" }, { measure: "litros" }, { measure: "atiempo" }, { measure: "entregas" }],
    line: { measure: "atiempo", title: "Entregas a tiempo", subtitle: "Porcentaje mensual por región", maxSeries: 5 },
    bars: { measure: "km", title: "Distancia por región", subtitle: "Kilómetros del periodo (millas entre paréntesis)" },
    table: { title: "Resumen por región", subtitle: "Haz clic en un encabezado para ordenar", measures: ["entregas", "atiempo", "km", "litros"] },
    source: "Datos sintéticos generados para demostración"
  },
  {
    slug: "inventario-por-bodega",
    title: "Inventario y rotación por bodega",
    client: "Demo Beta Logística",
    description: "Peso almacenado, días de inventario y despachos por bodega.",
    tags: ["logística", "inventario"],
    createdAt: "2026-10-05T10:30:00.000Z",
    updatedAt: "2026-11-21T16:00:00.000Z",
    dataAsOf: "2026-10-31",
    seed: 404,
    dimensionLabel: "Bodega",
    allLabel: "Todas las bodegas",
    segments: ["Bodega 1", "Bodega 2", "Bodega 3", "Bodega 4"],
    measures: {
      kg: { label: "Peso almacenado", format: "kg", agg: "avg", kind: "mult", base: 820_000, growth: 0.003, season: 0.07, noise: 0.04, segSpread: [1.3, 1.0, 0.8, 0.55] },
      dias: { label: "Días de inventario", format: "days", agg: "avg", higherIsBetter: false, zeroBase: false, kind: "add", base: 34, growth: -0.15, season: 3, noise: 2, segSpread: [-4, 2, 6, -1], min: 8 },
      despachos: { label: "Despachos", format: "int", agg: "sum", kind: "mult", base: 5_400, growth: 0.006, season: 0.14, noise: 0.06, segSpread: [1.4, 1.1, 0.7, 0.6] }
    },
    kpis: [{ measure: "kg", label: "Peso promedio almacenado" }, { measure: "dias" }, { measure: "despachos" }],
    line: { measure: "dias", title: "Días de inventario", subtitle: "Promedio mensual por bodega" },
    bars: { measure: "despachos", title: "Despachos por bodega", subtitle: "Total del periodo seleccionado" },
    table: { title: "Resumen por bodega", subtitle: "Haz clic en un encabezado para ordenar", measures: ["despachos", "dias", "kg"] },
    source: "Datos sintéticos generados para demostración",
    defaultMonths: 6
  },
  {
    slug: "ventas-por-canal",
    title: "Ventas por canal",
    client: "Demo Gamma Retail",
    description: "Ingresos, pedidos y ticket promedio de las tiendas físicas, el comercio electrónico, la app y los distribuidores.",
    tags: ["ventas", "retail", "canales"],
    createdAt: "2026-06-11T11:00:00.000Z",
    updatedAt: "2026-12-01T20:15:00.000Z",
    dataAsOf: "2026-11-30",
    seed: 505,
    dimensionLabel: "Canal",
    allLabel: "Todos los canales",
    segments: ["Tiendas", "Comercio electrónico", "App móvil", "Distribuidores"],
    measures: {
      ingresos: { label: "Ingresos", format: "money", agg: "sum", kind: "mult", base: 6_800_000, growth: 0.007, season: 0.18, noise: 0.05, segSpread: [1.7, 1.0, 0.6, 0.8] },
      pedidos: { label: "Pedidos", format: "int", agg: "sum", kind: "mult", base: 92_000, growth: 0.009, season: 0.2, noise: 0.05, segSpread: [1.5, 1.3, 1.0, 0.25] },
      conversion: { label: "Conversión", format: "pct", agg: "avg", zeroBase: false, kind: "add", base: 3.2, growth: 0.02, season: 0.4, noise: 0.25, segSpread: [6, -0.6, 0.9, 9], min: 0.5 }
    },
    kpis: [{ measure: "ingresos" }, { measure: "pedidos" }, { measure: "conversion", label: "Conversión promedio" }],
    line: { measure: "ingresos", title: "Ingresos mensuales", subtitle: "Por canal de venta" },
    bars: { measure: "pedidos", title: "Pedidos por canal", subtitle: "Total del periodo seleccionado" },
    table: { title: "Resumen por canal", subtitle: "Haz clic en un encabezado para ordenar", measures: ["ingresos", "pedidos", "conversion"] },
    source: "Datos sintéticos generados para demostración"
  },
  {
    slug: "experiencia-de-cliente-nps",
    title: "Experiencia de cliente (NPS)",
    client: "Demo Gamma Retail",
    description: "Índice de recomendación, encuestas respondidas y reclamos por punto de contacto.",
    tags: ["clientes", "nps", "calidad"],
    createdAt: "2026-09-20T15:00:00.000Z",
    updatedAt: "2026-10-30T14:00:00.000Z",
    dataAsOf: "2026-09-30",
    seed: 606,
    dimensionLabel: "Punto de contacto",
    allLabel: "Todos los puntos de contacto",
    segments: ["Tienda", "Sitio web", "Centro de llamadas", "Chat"],
    measures: {
      nps: { label: "NPS", format: "pts", agg: "avg", weight: "encuestas", zeroBase: false, kind: "add", base: 38, growth: 0.25, season: 3, noise: 4, segSpread: [12, 2, -14, 5], min: -40, max: 90 },
      encuestas: { label: "Encuestas respondidas", format: "int", agg: "sum", kind: "mult", base: 3_100, growth: 0.006, season: 0.1, noise: 0.08, segSpread: [1.5, 1.2, 0.9, 0.7] },
      reclamos: { label: "Reclamos", format: "int", agg: "sum", higherIsBetter: false, kind: "mult", base: 410, growth: -0.006, season: 0.15, noise: 0.12, segSpread: [0.7, 0.9, 1.8, 0.6] }
    },
    kpis: [{ measure: "nps", label: "NPS ponderado" }, { measure: "encuestas" }, { measure: "reclamos" }],
    line: { measure: "nps", title: "NPS mensual", subtitle: "Por punto de contacto (de −100 a 100)" },
    bars: { measure: "reclamos", title: "Reclamos por punto de contacto", subtitle: "Total del periodo seleccionado" },
    table: { title: "Resumen por punto de contacto", subtitle: "Haz clic en un encabezado para ordenar", measures: ["nps", "encuestas", "reclamos"] },
    source: "Datos sintéticos generados para demostración"
  },
  {
    slug: "consumo-energetico-plantas",
    title: "Consumo energético por planta",
    client: "Demo Delta Energía",
    description: "Energía consumida, intensidad por tonelada producida y participación de fuentes renovables.",
    tags: ["energía", "sostenibilidad", "plantas"],
    createdAt: "2026-05-14T08:00:00.000Z",
    updatedAt: "2026-09-16T09:30:00.000Z",
    dataAsOf: "2026-08-31",
    seed: 707,
    dimensionLabel: "Planta",
    allLabel: "Todas las plantas",
    segments: ["Planta Río", "Planta Valle", "Planta Meseta"],
    measures: {
      mwh: { label: "Energía consumida", format: "mwh", agg: "sum", higherIsBetter: false, kind: "mult", base: 2_350, growth: -0.002, season: 0.14, noise: 0.04, segSpread: [1.3, 1.0, 0.7] },
      renovable: { label: "Participación renovable", format: "pct", agg: "avg", zeroBase: false, kind: "add", base: 41, growth: 0.45, season: 3, noise: 1.5, segSpread: [6, -4, 10], min: 0, max: 100 },
      produccion: { label: "Producción", format: "kg", agg: "sum", kind: "mult", base: 5_600_000, growth: 0.003, season: 0.06, noise: 0.03, segSpread: [1.25, 1.0, 0.72] }
    },
    kpis: [{ measure: "mwh" }, { measure: "renovable" }, { measure: "produccion" }],
    line: { measure: "renovable", title: "Energía renovable", subtitle: "Porcentaje del consumo, por planta" },
    bars: { measure: "mwh", title: "Consumo por planta", subtitle: "Total del periodo seleccionado" },
    table: { title: "Resumen por planta", subtitle: "Haz clic en un encabezado para ordenar", measures: ["mwh", "renovable", "produccion"] },
    source: "Datos sintéticos generados para demostración"
  }
];

/* ------------------------------------------------------------------ */

let catalog = emptyCatalog(new Date("2026-12-14T15:42:00.000Z"));
await mkdir(join(root, "content/dashboards"), { recursive: true });
let ok = true;
for (const spec of demos) {
  const html = buildHtml(spec);
  const result = validateDashboardHtml(html);
  if (!result.ok || result.warnings.length) {
    console.error(`${spec.slug}:\n${formatFindings(result)}`);
    ok = ok && result.ok;
  }
  await writeFile(join(root, "content/dashboards", `${spec.slug}.html`), html);
  const meta: DashboardMeta = {
    slug: spec.slug,
    title: spec.title,
    client: spec.client,
    description: spec.description,
    tags: spec.tags,
    lang: "es",
    translations: { en: { title: EN[spec.slug]!.title, description: EN[spec.slug]!.description } },
    dataAsOf: spec.dataAsOf,
    createdAt: spec.createdAt,
    updatedAt: spec.updatedAt,
    htmlSha256: sha256Hex(html),
    htmlBytes: Buffer.byteLength(html, "utf8")
  };
  catalog = upsertDashboard(catalog, meta, new Date("2026-12-14T15:42:00.000Z"));
}
CatalogSchema.parse(catalog);
await writeFile(join(root, "content/catalog.json"), JSON.stringify(catalog, null, 2) + "\n");
if (!ok) process.exit(1);
console.log(`✔ ${demos.length} dashboards de demostración generados`);
