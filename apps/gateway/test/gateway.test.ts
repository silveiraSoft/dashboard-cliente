import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CatalogSchema } from "@dashboards/core";
import { handle, type Env } from "../src/index.js";
import { ADMIN_KEY, MemoryKV, makeEnv, serveGateway } from "./helpers.js";
import { startFakeGitHub, type FakeGitHub } from "../../mcp-server/test/fake-github.js";
import { loadConfig } from "../../mcp-server/src/config.js";
import { GatewayBackend } from "../../mcp-server/src/gateway-client.js";

const HTML = (n = 1) => `<!doctype html><html><head><title>Demo ${n}</title></head><body><script>const DATA=[${n}];</script></body></html>`;

let gh: FakeGitHub;
let env: Env;

async function call(method: string, path: string, key: string | null, body?: unknown) {
  const headers: Record<string, string> = {};
  if (key) headers.authorization = `Bearer ${key}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const r = await handle(new Request(`https://gw.example${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
  return { status: r.status, data: (await r.json()) as any, headers: r.headers };
}

async function newPublisher(name: string, client: string) {
  const r = await call("POST", "/v1/admin/publishers", ADMIN_KEY, { name, client });
  expect(r.status).toBe(201);
  return r.data as { publisher: { id: string }; api_key: string };
}

beforeEach(async () => {
  gh = await startFakeGitHub({ "README.md": "hola" });
  env = await makeEnv(gh);
});
afterEach(async () => {
  await gh.close();
});

describe("pasarela: autenticación", () => {
  it("rechaza peticiones sin clave, con clave mal formada o desconocida", async () => {
    expect((await call("GET", "/v1/me", null)).status).toBe(401);
    expect((await call("GET", "/v1/me", "abc")).status).toBe(401);
    expect((await call("GET", "/v1/me", "dpk_" + "z".repeat(43))).status).toBe(401);
    const ok = await call("GET", "/v1/me", ADMIN_KEY);
    expect(ok.data).toMatchObject({ id: "admin", role: "admin" });
    expect(ok.headers.get("cache-control")).toBe("no-store");
  });
  it("guarda solo el hash de la clave y la revocación surte efecto al instante", async () => {
    const p = await newPublisher("Ana Pérez", "Demo Gamma Retail");
    const kv = env.PUBLISHERS as MemoryKV;
    expect([...kv.data.values()].join("\n")).not.toContain(p.api_key);
    expect((await call("GET", "/v1/me", p.api_key)).data).toMatchObject({ id: "ana-perez", client: "Demo Gamma Retail", role: "publisher" });
    expect((await call("DELETE", `/v1/admin/publishers/${p.publisher.id}`, ADMIN_KEY)).status).toBe(200);
    expect((await call("GET", "/v1/me", p.api_key)).status).toBe(401);
    const list = await call("GET", "/v1/admin/publishers", ADMIN_KEY);
    expect(list.data.publishers[0]).toMatchObject({ id: "ana-perez", active: false });
    expect(JSON.stringify(list.data)).not.toMatch(/keyHash/);
  });
  it("solo el administrador gestiona publicadores", async () => {
    const p = await newPublisher("Ana", "Demo Gamma Retail");
    expect((await call("GET", "/v1/admin/publishers", p.api_key)).status).toBe(403);
    expect((await call("POST", "/v1/admin/publishers", p.api_key, { name: "Yo", client: "X" })).status).toBe(403);
    expect((await call("POST", "/v1/admin/publishers", ADMIN_KEY, { name: "Sin cliente" })).status).toBe(400);
  });
});

describe("pasarela: permisos por publicador", () => {
  it("fija el cliente, separa las cards de cada publicador y registra al autor en el commit", async () => {
    const ana = await newPublisher("Ana", "Demo Gamma Retail");
    const beto = await newPublisher("Beto", "Demo Beta Logística");
    const c = await call("POST", "/v1/dashboards", ana.api_key, { title: "Ventas", client: "Demo Delta Energía", html: HTML(1) });
    expect(c.status).toBe(201);
    expect(c.data.meta).toMatchObject({ client: "Demo Gamma Retail", publishedBy: "ana" });
    const slug = c.data.meta.slug;
    expect((await call("PATCH", `/v1/dashboards/${slug}`, beto.api_key, { input: { slug, description: "x" } })).status).toBe(409);
    expect((await call("PATCH", `/v1/dashboards/${slug}`, beto.api_key, { input: { slug, description: "x" }, allowOtherOwner: true })).status).toBe(403);
    expect((await call("DELETE", `/v1/dashboards/${slug}?allow_other_owner=1`, beto.api_key)).status).toBe(403);
    expect((await call("DELETE", `/v1/dashboards/${slug}`, beto.api_key)).status).toBe(409);
    const upd = await call("PATCH", `/v1/dashboards/${slug}`, ana.api_key, { input: { slug, html: HTML(2), dataAsOf: "2027-01-31" } });
    expect(upd.status).toBe(200);
    expect(upd.data.meta.dataAsOf).toBe("2027-01-31");
    const cat = CatalogSchema.parse((await call("GET", "/v1/catalog", beto.api_key)).data);
    expect(cat.dashboards).toHaveLength(1);
    expect((await call("GET", `/v1/dashboards/${slug}/html`, beto.api_key)).data.html).toBe(HTML(2));
    expect((await call("DELETE", `/v1/dashboards/${slug}`, ana.api_key)).status).toBe(200);
  });
  it("no crea duplicados y rechaza cuerpos inválidos o enormes", async () => {
    const ana = await newPublisher("Ana", "Demo Gamma Retail");
    expect((await call("POST", "/v1/dashboards", ana.api_key, { title: "Ventas", html: HTML(1) })).status).toBe(201);
    const dup = await call("POST", "/v1/dashboards", ana.api_key, { title: "VENTAS", html: HTML(2) });
    expect(dup.status).toBe(409);
    expect(dup.data.error).toMatch(/no se crean duplicados/);
    expect((await call("POST", "/v1/dashboards", ana.api_key, { title: "Otra", html: HTML(1) })).status).toBe(409);
    expect((await call("POST", "/v1/dashboards", ana.api_key, { title: "X", html: HTML(3), extra: 1 })).status).toBe(400);
    expect((await call("POST", "/v1/dashboards", ana.api_key, { title: "X", html: "a".repeat(4 * 1024 * 1024) })).status).toBe(413);
    expect((await call("PATCH", "/v1/dashboards/otro", ana.api_key, { input: { slug: "distinto" } })).status).toBe(400);
  });
  it("valida los metadatos con los términos bloqueados y limita las escrituras por hora", async () => {
    env = await makeEnv(gh, { BLOCKED_TERMS: "Acme Real", MAX_WRITES_PER_HOUR: "2" });
    const ana = await newPublisher("Ana", "Demo Gamma Retail");
    const bad = await call("POST", "/v1/dashboards", ana.api_key, { title: "Informe acme real", html: HTML(1) });
    expect(bad.status).toBe(422);
    expect((await call("POST", "/v1/dashboards", ana.api_key, { title: "Uno", html: HTML(2) })).status).toBe(201);
    const limited = await call("POST", "/v1/dashboards", ana.api_key, { title: "Dos", html: HTML(3) });
    expect(limited.status).toBe(429);
  });
  it("con HTML_VALIDATION=full rechaza HTML inseguro en la pasarela", async () => {
    env = await makeEnv(gh, { HTML_VALIDATION: "full" });
    const ana = await newPublisher("Ana", "Demo Gamma Retail");
    const r = await call("POST", "/v1/dashboards", ana.api_key, { title: "Malo", html: `<html><body><script src="https://evil.example/x.js"></script></body></html>` });
    expect(r.status).toBe(422);
    expect(gh.commits()).toBe(0);
  });
});

describe("conector MCP en modo pasarela (archivo de credenciales)", () => {
  it("lee el archivo de credenciales y publica a través de la pasarela", async () => {
    const served = await serveGateway(env);
    try {
      const created = await call("POST", "/v1/admin/publishers", ADMIN_KEY, { name: "Ana", client: "Demo Gamma Retail" });
      const dir = await mkdtemp(join(tmpdir(), "cred-"));
      const file = join(dir, "ana.json");
      await writeFile(file, JSON.stringify({ type: "dashboards-portal-credential", version: 1, api_url: served.url, publisher_id: "ana", name: "Ana", client: "Demo Gamma Retail", role: "publisher", api_key: created.data.api_key }));
      const config = loadConfig({ DASHBOARDS_CREDENTIALS: file, SITE_URL: "https://demo-owner.github.io/dashboard-cliente/" } as NodeJS.ProcessEnv);
      expect(config.problems).toEqual([]);
      expect(config.mode).toBe("gateway");
      const backend = new GatewayBackend(config);
      expect(await backend.me()).toMatchObject({ id: "ana", client: "Demo Gamma Retail" });
      const r = await backend.create({ title: "Ventas", client: "ignorado", html: HTML(1) });
      expect(r.meta.client).toBe("Demo Gamma Retail");
      expect(r.url).toBe("https://demo-owner.github.io/dashboard-cliente/#/d/ventas");
      expect(await backend.readHtml("ventas")).toBe(HTML(1));
      expect(await backend.readHtml("no-existe")).toBeNull();
      await expect(backend.update({ slug: "ventas", client: "Otro" })).rejects.toThrow(/solo permite publicar/);
      await backend.remove("ventas");
      expect((await backend.readCatalog()).dashboards).toHaveLength(0);
    } finally {
      await served.close();
    }
  });
  it("informa de credenciales inválidas, revocadas o con URL insegura", async () => {
    const dir = await mkdtemp(join(tmpdir(), "cred-"));
    const bad = join(dir, "x.json");
    await writeFile(bad, JSON.stringify({ type: "dashboards-portal-credential", version: 1, api_url: "http://evil.example", publisher_id: "x", name: "X", role: "publisher", api_key: "dpk_" + "a".repeat(43) }));
    expect(loadConfig({ DASHBOARDS_CREDENTIALS: bad } as NodeJS.ProcessEnv).problems.join(" ")).toMatch(/https/);
    expect(loadConfig({ DASHBOARDS_CREDENTIALS: join(dir, "no.json") } as NodeJS.ProcessEnv).problems.join(" ")).toMatch(/No se pudo leer/);
    const served = await serveGateway(env);
    try {
      const revoked = join(dir, "r.json");
      await writeFile(revoked, JSON.stringify({ type: "dashboards-portal-credential", version: 1, api_url: served.url, publisher_id: "r", name: "R", role: "publisher", api_key: "dpk_" + "b".repeat(43) }));
      await expect(new GatewayBackend(loadConfig({ DASHBOARDS_CREDENTIALS: revoked } as NodeJS.ProcessEnv)).me()).rejects.toThrow(/revocada o mal copiada/);
    } finally {
      await served.close();
    }
  });
});
