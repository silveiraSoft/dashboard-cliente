import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, mkdir, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { CatalogSchema, extractSpec } from "@dashboards/core";
import { loadConfig } from "../src/config.js";
import { parseDelimited, readSpreadsheet, resolveInside } from "../src/spreadsheet.js";
import { DashboardService, GitHubStore, ValidationFailed, sha256 } from "@dashboards/publisher";
import { startFakeGitHub, type FakeGitHub } from "./fake-github.js";

const HTML = (n = 1) => `<!doctype html><html><head><title>Demo ${n}</title></head><body><script>const DATA=[${n}];</script></body></html>`;

let gh: FakeGitHub;
let store: DashboardService;

function makeStore(extra: Record<string, string> = {}) {
  const config = loadConfig({
    GITHUB_TOKEN: gh.token,
    GITHUB_REPO: `${gh.owner}/${gh.repo}`,
    GITHUB_API_URL: gh.url,
    SITE_URL: "https://demo-owner.github.io/dashboard-cliente/",
    ...extra
  } as NodeJS.ProcessEnv);
  expect(config.problems).toEqual([]);
  return new DashboardService(new GitHubStore(config), config.blockedTerms);
}

beforeEach(async () => {
  gh = await startFakeGitHub({ "README.md": "hola" });
  store = makeStore();
});
afterEach(async () => {
  await gh.close();
});

describe("configuración", () => {
  it("reporta problemas accionables y no lanza al arrancar", () => {
    const c = loadConfig({ GITHUB_REPO: "malo", GITHUB_TOKEN: "${user_config.github_token}" } as NodeJS.ProcessEnv);
    expect(c.mode).toBe("github");
    expect(c.problems.join(" ")).toMatch(/credenciales/);
    const d = loadConfig({ GITHUB_REPO: "malo", GITHUB_TOKEN: "github_pat_abc" } as NodeJS.ProcessEnv);
    expect(d.problems.join(" ")).toMatch(/GITHUB_REPO/);
  });
  it("deriva la URL del sitio de GitHub Pages", () => {
    const c = loadConfig({ GITHUB_TOKEN: "github_pat_abc", GITHUB_REPO: "SilveiraSoft/dashboard-cliente" } as NodeJS.ProcessEnv);
    expect(c.siteUrl).toBe("https://silveirasoft.github.io/dashboard-cliente/");
  });
  it("rechaza APIs que no son https salvo localhost", () => {
    const c = loadConfig({ GITHUB_TOKEN: "github_pat_abc", GITHUB_REPO: "a/b", GITHUB_API_URL: "http://evil.example" } as NodeJS.ProcessEnv);
    expect(c.problems.join(" ")).toMatch(/https/);
  });
});

describe("CRUD sobre GitHub", () => {
  it("crea, lista, actualiza y elimina en commits atómicos", async () => {
    const created = await store.create({ title: "Ventas Q4 2026", client: "Demo Gamma Retail", tags: ["ventas"], html: HTML(1), dataAsOf: "2026-11-30" });
    expect(created.meta.slug).toBe("ventas-q4-2026");
    expect(created.url).toBe("https://demo-owner.github.io/dashboard-cliente/#/d/ventas-q4-2026");
    expect(gh.files().get("content/dashboards/ventas-q4-2026.html")).toBe(HTML(1));
    const catalog = CatalogSchema.parse(JSON.parse(gh.files().get("content/catalog.json")!));
    expect(catalog.dashboards[0]?.htmlSha256).toBe(await sha256(HTML(1)));
    expect(gh.commits()).toBe(1);

    // mismo título y cliente -> no se duplica; mismo título con otro cliente -> slug único
    await expect(store.create({ title: "ventas q4 2026", client: "Demo Gamma Retail", html: HTML(9) })).rejects.toThrow(/no se crean duplicados/);
    const second = await store.create({ title: "Ventas Q4 2026", client: "Demo Delta Energía", html: HTML(2) });
    expect(second.meta.slug).toBe("ventas-q4-2026-2");

    const updated = await store.update({ slug: "ventas-q4-2026", html: HTML(3), description: "Nueva" });
    expect(updated.meta.description).toBe("Nueva");
    expect(updated.meta.createdAt).toBe(created.meta.createdAt);
    expect(gh.files().get("content/dashboards/ventas-q4-2026.html")).toBe(HTML(3));

    await expect(store.update({ slug: "ventas-q4-2026" })).rejects.toThrow(/No hay cambios/);

    const meta = await store.update({ slug: "ventas-q4-2026", dataAsOf: null });
    expect(meta.meta.dataAsOf).toBeUndefined();

    await store.remove("ventas-q4-2026-2");
    expect(gh.files().has("content/dashboards/ventas-q4-2026-2.html")).toBe(false);
    const after = await store.readCatalog();
    expect(after.dashboards.map((d: { slug: string }) => d.slug)).toEqual(["ventas-q4-2026"]);
    expect(gh.files().get("README.md")).toBe("hola");
  });

  it("reintenta si la rama avanzó (sin perder el cambio concurrente)", async () => {
    gh.raceOnce();
    await store.create({ title: "Concurrencia", client: "Demo", html: HTML() });
    expect(gh.files().get("README.md")).toBe("cambio concurrente");
    expect(gh.files().has("content/dashboards/concurrencia.html")).toBe(true);
  });

  it("no publica HTML inseguro ni términos bloqueados", async () => {
    await expect(store.create({ title: "X", client: "Demo", html: `<title>x</title><script src="https://evil.example/x.js"></script>` })).rejects.toBeInstanceOf(ValidationFailed);
    const strict = makeStore({ BLOCKED_TERMS: "Empresa Real S.A." });
    await expect(strict.create({ title: "Panel de empresa real s.a.", client: "Demo", html: HTML() })).rejects.toThrow(/término bloqueado/);
    await expect(strict.create({ title: "Panel", client: "Demo", html: `<title>Empresa Real S.A.</title>` })).rejects.toThrow(/término bloqueado/);
    expect(gh.commits()).toBe(0);
  });

  it("rechaza slugs duplicados explícitos y dashboards inexistentes", async () => {
    await store.create({ title: "Uno", client: "Demo", html: HTML(), slug: "tablero-uno" });
    await expect(store.create({ title: "Otro", client: "Demo", html: HTML(7), slug: "tablero-uno" })).rejects.toThrow(/Ya existe/);
    await expect(store.create({ title: "Otro", client: "Demo", html: HTML() })).rejects.toThrow(/mismo contenido ya está publicado/);
    expect(await store.duplicateIssues({ title: "UNO", client: "demo", html: HTML(5) })).toHaveLength(1);
    expect(await store.duplicateIssues({ title: "Nuevo", client: "Demo", html: HTML(5) })).toEqual([]);
    await expect(store.remove("no-existe")).rejects.toThrow(/No existe/);
  });

  it("informa un token inválido con un mensaje claro", async () => {
    const bad = new DashboardService(new GitHubStore(loadConfig({ GITHUB_TOKEN: "github_pat_wrong", GITHUB_REPO: `${gh.owner}/${gh.repo}`, GITHUB_API_URL: gh.url } as NodeJS.ProcessEnv)), []);
    await expect(bad.readCatalog()).rejects.toThrow(/401|token/);
  });
});

describe("idiomas y actualización de datos desde Excel", () => {
  const TEMPLATE = readFileSync(new URL("../../../content/dashboards/operacion-de-flota.html", import.meta.url), "utf8");

  it("guarda idioma y traducciones, y valida términos bloqueados también en la traducción", async () => {
    const r = await store.create({ title: "Flota", client: "Demo", html: HTML(), translations: { en: { title: "Fleet", description: "Fleet ops" } } });
    expect(r.meta.lang).toBe("es");
    expect(r.meta.translations?.en?.title).toBe("Fleet");
    const u = await store.update({ slug: r.meta.slug, translations: null });
    expect(u.meta.translations).toBeUndefined();
    const strict = makeStore({ BLOCKED_TERMS: "Empresa Real" });
    await expect(strict.create({ title: "X", client: "Demo", html: HTML(), translations: { en: { title: "Empresa Real report", description: "" } } })).rejects.toThrow(/bloqueado/);
  });

  it("revisa (dry run) y luego publica los datos nuevos conservando el diseño", async () => {
    await store.create({ title: "Operación de flota", client: "Demo Beta Logística", html: TEMPLATE, slug: "operacion-de-flota" });
    const header = ["mes", "región", "km", "litros", "atiempo", "entregas"];
    const rows = [
      ["2026-12", "Norte", 500000, 160000, 93.1, 24000],
      ["2026-12", "Central", 700000, 220000, 95.0, 37000],
      ["2027-01", "Norte", 480000, 150000, 92.4, 22000],
      ["2027-01", "Centro", 690000, 210000, 94.1, 36000]
    ];
    const commitsBefore = gh.commits();
    const dry = await store.updateDataFromTable("operacion-de-flota", header, rows, { dryRun: true });
    expect(dry.committed).toBe(false);
    expect(gh.commits()).toBe(commitsBefore);
    expect(dry.after.dataAsOf).toBe("2027-01-31");
    expect(dry.after.segments).toEqual(["Norte", "Centro"]);
    expect(dry.warnings.join(" ")).toMatch(/ya no aparecen/);

    const done = await store.updateDataFromTable("operacion-de-flota", header, rows, { dryRun: false });
    expect(done.committed).toBe(true);
    const html = gh.files().get("content/dashboards/operacion-de-flota.html")!;
    const spec = extractSpec(html);
    expect(spec.months).toEqual(["2026-12", "2027-01"]);
    expect(spec.rows).toHaveLength(4);
    expect(html.replace(/<script id="dashboard-spec"[\s\S]*?<\/script>/, "")).toBe(TEMPLATE.replace(/<script id="dashboard-spec"[\s\S]*?<\/script>/, ""));
    const cat = await store.readCatalog();
    expect(cat.dashboards.find((d: { slug: string }) => d.slug === "operacion-de-flota")?.dataAsOf).toBe("2027-01-31");
    await expect(store.updateDataFromTable("operacion-de-flota", ["mes", "km"], rows, { dryRun: true })).rejects.toThrow(/estructura/);
  });
});

describe("varios publicadores", () => {
  it("registra quién publica y evita que otra persona lo modifique o elimine por error", async () => {
    const mine = await store.create({ title: "Mi tablero", client: "Demo", html: HTML() });
    expect(mine.meta.publishedBy).toBe("demo-owner");
    gh.setUser("otra-persona");
    const other = makeStore();
    await expect(other.update({ slug: mine.meta.slug, description: "cambio" })).rejects.toThrow(/@demo-owner/);
    await expect(other.remove(mine.meta.slug)).rejects.toThrow(/allow_other_owner/);
    const forced = await other.update({ slug: mine.meta.slug, description: "con permiso" }, undefined, { allowOtherOwner: true });
    expect(forced.meta.publishedBy).toBe("demo-owner");
    const theirs = await other.create({ title: "Su tablero", client: "Demo", html: HTML(2) });
    expect(theirs.meta.publishedBy).toBe("otra-persona");
  });
});

describe("lectura de archivos de datos", () => {
  it("parsea CSV con ; y comillas", () => {
    expect(parseDelimited('mes;"región; norte";valor\n2026-01;"A ""x""";1,5\n')).toEqual([
      ["mes", "región; norte", "valor"],
      ["2026-01", 'A "x"', 1.5]
    ]);
  });
  it("no permite salir de la carpeta de datos (.. ni enlaces simbólicos)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "datos-"));
    const outside = await mkdtemp(join(tmpdir(), "fuera-"));
    await writeFile(join(outside, "secreto.csv"), "a,b\n1,2\n");
    await mkdir(join(dir, "sub"));
    await writeFile(join(dir, "sub", "ventas.csv"), "mes,total\n2026-01,10\n2026-02,12\n");
    await symlink(join(outside, "secreto.csv"), join(dir, "link.csv"));
    await expect(resolveInside(dir, "../" + outside.split("/").pop() + "/secreto.csv")).rejects.toThrow(/carpeta de datos|No existe/);
    await expect(resolveInside(dir, join(outside, "secreto.csv"))).rejects.toThrow(/carpeta de datos/);
    await expect(resolveInside(dir, "link.csv")).rejects.toThrow(/carpeta de datos/);
    const r = await readSpreadsheet(dir, "sub/ventas.csv", { maxRows: 1 });
    expect(r.previews[0]?.header).toEqual(["mes", "total"]);
    expect(r.previews[0]?.rows).toEqual([["2026-01", 10]]);
    expect(r.previews[0]?.truncated).toBe(true);
  });
});

describe("publicadores con cliente fijo (modo pasarela)", () => {
  const cfg = () => {
    const c = loadConfig({ GITHUB_TOKEN: gh.token, GITHUB_REPO: `${gh.owner}/${gh.repo}`, GITHUB_API_URL: gh.url } as NodeJS.ProcessEnv);
    return c;
  };
  it("fuerza su cliente, solo modifica sus cards y no puede saltarse la regla", async () => {
    const ana = new GitHubStore(cfg(), { actor: { id: "ana", name: "Ana", client: "Demo Gamma Retail", role: "publisher" } });
    const beto = new GitHubStore(cfg(), { actor: { id: "beto", name: "Beto", client: "Demo Beta Logística", role: "publisher" } });
    const a = await ana.create({ title: "Ventas", client: "Demo Delta Energía", html: HTML(1) });
    expect(a.meta.client).toBe("Demo Gamma Retail");
    expect(a.meta.publishedBy).toBe("ana");
    await expect(beto.update({ slug: a.meta.slug, description: "x" })).rejects.toThrow(/Solo puedes modificar tus propios/);
    await expect(beto.update({ slug: a.meta.slug, description: "x" }, undefined, { allowOtherOwner: true })).rejects.toThrow(/administrador/);
    await expect(beto.remove(a.meta.slug)).rejects.toThrow(/Solo puedes modificar tus propios/);
    await expect(ana.update({ slug: a.meta.slug, client: "Demo Beta Logística" })).rejects.toThrow(/solo permite publicar para el cliente/);
    const ok = await ana.update({ slug: a.meta.slug, description: "Mía" });
    expect(ok.meta.description).toBe("Mía");
    const admin = new GitHubStore(cfg(), { actor: { id: "admin", role: "admin" } });
    // Cards sin autor (demostración) y de otro cliente: un publicador no puede tocarlas.
    const demo = await admin.create({ title: "Demo sin autor", client: "Demo Gamma Retail", html: HTML(5) });
    await admin.update({ slug: demo.meta.slug, description: "x" });
    const owner = new GitHubStore(cfg(), { actor: { id: "dueno", role: "owner" } });
    const legacy = await owner.create({ title: "Legacy", client: "Demo Gamma Retail", html: HTML(6) });
    // Simula una card de demostración sin autor (como las 7 del portal).
    const files = gh.files();
    const cat = JSON.parse(files.get("content/catalog.json")!);
    for (const d of cat.dashboards) if (d.slug === legacy.meta.slug) delete d.publishedBy;
    files.set("content/catalog.json", JSON.stringify(cat, null, 2) + "\n");
    await expect(ana.update({ slug: legacy.meta.slug, description: "x" })).rejects.toThrow(/Solo puedes modificar tus propios/);
    await expect(ana.remove(legacy.meta.slug)).rejects.toThrow(/Solo puedes modificar tus propios/);
    await admin.remove(a.meta.slug, undefined, { allowOtherOwner: true });
  });
  it("en modo light no valida el HTML (lo hace el build) pero sí los metadatos", async () => {
    const light = new GitHubStore({ ...cfg(), blockedTerms: ["acme"], htmlValidation: "light" }, { actor: { id: "ana", client: "Demo", role: "publisher" } });
    await expect(light.create({ title: "Reporte ACME", client: "Demo", html: HTML(1) })).rejects.toThrow(/seguridad/);
    const r = await light.create({ title: "Reporte", client: "Demo", html: HTML(2) });
    expect(r.meta.slug).toBe("reporte");
  });
});
