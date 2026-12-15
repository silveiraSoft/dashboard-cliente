import { describe, expect, it } from "vitest";
import {
  CatalogSchema,
  DashboardMetaSchema,
  emptyCatalog,
  filterDashboards,
  findBlockedTerms,
  importTable,
  extractSpec,
  replaceSpec,
  endOfMonth,
  localizedMeta,
  toMonth,
  type DashboardSpec,
  findSecrets,
  isAllowedAssetUrl,
  listClients,
  parseBlockedTerms,
  removeDashboard,
  slugify,
  uniqueSlug,
  upsertDashboard,
  validateDashboardHtml,
  validateMetadataText,
  type DashboardMeta
} from "../src/index.js";

const meta = (over: Partial<DashboardMeta> = {}): DashboardMeta => ({
  slug: "ventas-q4",
  title: "Ventas Q4",
  client: "Demo Gamma Retail",
  description: "Ventas por canal",
  lang: "es",
  tags: ["ventas"],
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-10T10:00:00.000Z",
  htmlSha256: "a".repeat(64),
  htmlBytes: 100,
  ...over
});

const GOOD_HTML = `<!doctype html><html><head><title>Demo</title>
<script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js"></script></head>
<body><canvas id="c"></canvas><script>const data=[1,2,3];document.title='x';</script></body></html>`;

describe("schema", () => {
  it("acepta metadatos válidos", () => {
    expect(DashboardMetaSchema.parse(meta()).slug).toBe("ventas-q4");
  });
  it("rechaza slugs con path traversal o mayúsculas", () => {
    for (const slug of ["../etc", "Ventas", "a", "x/y", "con espacio", "-x-"]) {
      expect(DashboardMetaSchema.safeParse(meta({ slug })).success, slug).toBe(false);
    }
  });
  it("rechaza caracteres de control y bidi en textos", () => {
    expect(DashboardMetaSchema.safeParse(meta({ title: "abc‮evil" })).success).toBe(false);
    expect(DashboardMetaSchema.safeParse(meta({ client: "x\u0000" })).success).toBe(false);
  });
  it("rechaza propiedades desconocidas", () => {
    expect(DashboardMetaSchema.safeParse({ ...meta(), html: "<b>" }).success).toBe(false);
  });
  it("detecta slugs duplicados en el catálogo", () => {
    const r = CatalogSchema.safeParse({ version: 1, updatedAt: "2026-12-10T10:00:00.000Z", dashboards: [meta(), meta()] });
    expect(r.success).toBe(false);
  });
});

describe("catálogo", () => {
  it("slugify quita tildes y símbolos", () => {
    expect(slugify("Siniestralidad — Año 2026 / Q4")).toBe("siniestralidad-ano-2026-q4");
    expect(slugify("¡!")).toMatch(/^dashboard-/);
  });
  it("uniqueSlug agrega sufijo", () => {
    expect(uniqueSlug("ventas", ["ventas", "ventas-2"])).toBe("ventas-3");
  });
  it("upsert reemplaza y ordena por fecha", () => {
    let c = emptyCatalog(new Date("2026-12-01T00:00:00Z"));
    c = upsertDashboard(c, meta({ slug: "a-uno", updatedAt: "2026-12-01T00:00:00.000Z" }));
    c = upsertDashboard(c, meta({ slug: "b-dos", updatedAt: "2026-12-05T00:00:00.000Z" }));
    c = upsertDashboard(c, meta({ slug: "a-uno", title: "Nuevo", updatedAt: "2026-12-09T00:00:00.000Z" }));
    expect(c.dashboards.map((d) => d.slug)).toEqual(["a-uno", "b-dos"]);
    expect(c.dashboards[0]?.title).toBe("Nuevo");
    expect(removeDashboard(c, "a-uno").dashboards).toHaveLength(1);
  });
  it("filtra por texto sin tildes, cliente y rango de fechas", () => {
    const list = [
      meta({ slug: "x-uno", title: "Operación de flota", client: "Demo Beta Logística", updatedAt: "2026-11-02T12:00:00.000Z" }),
      meta({ slug: "x-dos", title: "Ventas", client: "Demo Gamma Retail", updatedAt: "2026-12-02T12:00:00.000Z" })
    ];
    expect(filterDashboards(list, { query: "operacion" }).map((d) => d.slug)).toEqual(["x-uno"]);
    expect(filterDashboards(list, { client: "demo beta logistica" }).map((d) => d.slug)).toEqual(["x-uno"]);
    expect(filterDashboards(list, { updatedFrom: "2026-12-01" }).map((d) => d.slug)).toEqual(["x-dos"]);
    expect(filterDashboards(list, { updatedTo: "2026-11-30" }).map((d) => d.slug)).toEqual(["x-uno"]);
    expect(listClients(list).map((c) => c.client)).toEqual(["Demo Beta Logística", "Demo Gamma Retail"]);
  });
});

describe("política de recursos", () => {
  it("solo permite https de CDNs conocidos para scripts", () => {
    expect(isAllowedAssetUrl("https://cdn.jsdelivr.net/npm/x.js", "script")).toBe(true);
    expect(isAllowedAssetUrl("http://cdn.jsdelivr.net/npm/x.js", "script")).toBe(false);
    expect(isAllowedAssetUrl("https://evil.example/x.js", "script")).toBe(false);
    expect(isAllowedAssetUrl("https://cdn.jsdelivr.net.evil.com/x.js", "script")).toBe(false);
    expect(isAllowedAssetUrl("https://user:pw@cdn.jsdelivr.net/x.js", "script")).toBe(false);
    expect(isAllowedAssetUrl("data:text/javascript,alert(1)", "script")).toBe(false);
    expect(isAllowedAssetUrl("//cdn.jsdelivr.net/x.js", "script")).toBe(false);
    expect(isAllowedAssetUrl("data:image/png;base64,AAA", "image")).toBe(true);
  });
});

describe("validación de HTML", () => {
  it("acepta un dashboard autocontenido", () => {
    const r = validateDashboardHtml(GOOD_HTML);
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.stats.externalScripts).toHaveLength(1);
  });
  it.each([
    ["script de host no permitido", `<script src="https://evil.example/a.js"></script>`, "html.script-src"],
    ["iframe", `<iframe src="https://x.com"></iframe>`, "html.forbidden-element.iframe"],
    ["object", `<object data="x"></object>`, "html.forbidden-element.object"],
    ["base", `<base href="https://x.com/">`, "html.forbidden-element.base"],
    ["meta refresh", `<meta http-equiv="refresh" content="0;url=https://x.com">`, "html.meta-refresh"],
    ["form externo", `<form action="https://x.com/steal"><input name=a></form>`, "html.form-action"],
    ["javascript url", `<a href="javascript:alert(1)">x</a>`, "html.javascript-url"],
    ["imagen remota (tracking)", `<img src="https://tracker.example/p.gif">`, "html.media-src"],
    ["css externo", `<link rel="stylesheet" href="https://evil.example/a.css">`, "html.stylesheet-href"],
    ["iframe dentro de template", `<template><iframe></iframe></template>`, "html.forbidden-element.iframe"]
  ])("rechaza %s", (_name, html, rule) => {
    const r = validateDashboardHtml(`<title>t</title>${html}`);
    expect(r.ok).toBe(false);
    expect(r.errors.map((e) => e.rule)).toContain(rule);
  });
  it("rechaza HTML vacío y demasiado grande", () => {
    expect(validateDashboardHtml("   ").ok).toBe(false);
    expect(validateDashboardHtml(`<title>t</title>${"x".repeat(3 * 1024 * 1024 + 1)}`).errors.map((e) => e.rule)).toContain("html.too-large");
  });
  it("advierte sobre fetch y localStorage", () => {
    const r = validateDashboardHtml(`<title>t</title><script>fetch('/x');localStorage.setItem('a','b')</script>`);
    expect(r.ok).toBe(true);
    expect(r.warnings.map((w) => w.rule)).toEqual(expect.arrayContaining(["js.network", "js.storage"]));
  });
});

describe("información sensible", () => {
  it("detecta secretos y tarjetas", () => {
    expect(findSecrets("key=AKIAABCDEFGHIJKLMNOP").map((f) => f.rule)).toContain("secret.aws-access-key");
    expect(findSecrets("ghp_" + "a".repeat(36)).map((f) => f.rule)).toContain("secret.github-token");
    expect(findSecrets("-----BEGIN PRIVATE KEY-----").map((f) => f.rule)).toContain("secret.private-key");
    expect(findSecrets("tarjeta 4111 1111 1111 1111").map((f) => f.rule)).toContain("pii.card-number");
    expect(findSecrets("pedido 1234567890123")).toEqual([]);
    expect(findSecrets("postgres://admin:s3cr3t@db.internal:5432/x").map((f) => f.rule)).toContain("secret.connection-string");
  });
  it("bloquea términos configurados sin importar tildes ni mayúsculas, por palabra completa", () => {
    const terms = parseBlockedTerms("Compañía Real, ACME Corp;  x ");
    expect(terms).toEqual(["Compañía Real", "ACME Corp"]);
    expect(findBlockedTerms("Informe de COMPANIA REAL 2026", terms)).toHaveLength(1);
    expect(findBlockedTerms("acmecorporation", terms)).toHaveLength(0);
    const r = validateDashboardHtml("<title>Acme Corp</title>", { blockedTerms: terms });
    expect(r.errors.map((e) => e.rule)).toContain("content.blocked-term");
    // el mensaje no repite el término completo
    expect(r.errors[0]?.message).not.toContain("ACME Corp");
  });
  it("valida los metadatos contra términos bloqueados", () => {
    expect(validateMetadataText({ title: "Panel Acme Corp", tags: ["x"] }, { blockedTerms: ["acme corp"] })).toHaveLength(1);
  });
});

describe("idiomas", () => {
  it("acepta traducciones y devuelve el texto del idioma pedido", () => {
    const m = DashboardMetaSchema.parse(meta({ translations: { en: { title: "Q4 sales", description: "Sales by channel" } } }));
    expect(localizedMeta(m, "en")).toEqual({ title: "Q4 sales", description: "Sales by channel", translated: true });
    expect(localizedMeta(m, "es").title).toBe("Ventas Q4");
    const sinEn = DashboardMetaSchema.parse(meta());
    expect(localizedMeta(sinEn, "en")).toMatchObject({ title: "Ventas Q4", translated: false });
  });
  it("rechaza idiomas no soportados y traducciones con caracteres de control", () => {
    expect(DashboardMetaSchema.safeParse(meta({ lang: "fr" as never })).success).toBe(false);
    expect(DashboardMetaSchema.safeParse(meta({ translations: { en: { title: "x\u202E", description: "" } } })).success).toBe(false);
  });
  it("busca también en el título traducido", () => {
    const m = DashboardMetaSchema.parse(meta({ translations: { en: { title: "Fleet operations", description: "" } } }));
    expect(filterDashboards([m], { query: "fleet" })).toHaveLength(1);
  });
});

describe("datos de plantilla (Excel)", () => {
  const spec: DashboardSpec = {
    dataAsOf: "2026-10-31",
    months: ["2026-09", "2026-10"],
    segments: ["Norte", "Sur"],
    segmentLabels: { Norte: { es: "Norte", en: "North" }, Sur: { es: "Sur", en: "South" } },
    dimensionLabel: { es: "Región", en: "Region" },
    measures: { km: { label: { es: "Distancia recorrida", en: "Distance driven" }, format: "km", agg: "sum" }, atiempo: { label: { es: "Entregas a tiempo", en: "On-time" }, format: "pct", agg: "avg" } },
    rows: [{ m: "2026-09", s: "Norte", v: { km: 1, atiempo: 90 } }]
  };
  const html = `<!doctype html><html><head><title>x</title><script id="dashboard-spec" type="application/json">${JSON.stringify(spec)}</script></head><body></body></html>`;

  it("extrae y reemplaza el bloque de datos de forma segura", () => {
    expect(extractSpec(html).segments).toEqual(["Norte", "Sur"]);
    const out = replaceSpec(html, { ...spec, rows: [{ m: "2026-11", s: "</script><script>alert(1)</script>", v: { km: 2, atiempo: 1 } }] });
    expect(out).not.toContain("</script><script>alert");
    expect(extractSpec(out).rows[0]?.s).toBe("</script><script>alert(1)</script>");
    expect(() => extractSpec("<html></html>")).toThrow(/plantilla/);
  });

  it("importa la tabla con encabezados por clave o etiqueta (es/en) y segmentos por nombre traducido", () => {
    const r = importTable(spec, ["Mes", "Region", "Distance driven", "atiempo", "notas"], [
      ["2026-11", "North", "1.234,5", 92],
      ["2026-11-30", "Sur", 800, "88,5"],
      [46330, "Este", 10, 70]
    ]);
    expect(r.errors).toEqual([]);
    expect(r.months).toEqual(["2026-11"]);
    expect(r.rows[0]).toEqual({ m: "2026-11", s: "Norte", v: { km: 1234.5, atiempo: 92 } });
    expect(r.rows[1]?.v.atiempo).toBe(88.5);
    expect(r.newSegments).toEqual(["Este"]);
    expect(r.warnings.join(" ")).toMatch(/notas/);
  });

  it("explica qué falta cuando la estructura no coincide", () => {
    const r = importTable(spec, ["fecha", "km"], [["2026-11", 1]]);
    expect(r.errors.join(" ")).toMatch(/segmento/);
    expect(r.errors.join(" ")).toMatch(/atiempo/);
    const dup = importTable(spec, ["mes", "segmento", "km", "atiempo"], [["2026-11", "Norte", 1, 1], ["2026-11", "Norte", 2, 2], ["nov", "Sur", "x", 1]]);
    expect(dup.errors.join(" ")).toMatch(/repetido/);
    expect(dup.errors.join(" ")).toMatch(/mes inválido/);
  });

  it("calcula meses y fin de mes", () => {
    expect(toMonth("2026-2")).toBe("2026-02");
    expect(toMonth("2026-13")).toBeNull();
    expect(endOfMonth("2026-02")).toBe("2026-02-28");
  });
});
