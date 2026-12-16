/**
 * Prueba de humo: arranca el servidor COMPILADO (dist/index.js) por stdio, contra un GitHub
 * falso local, y recorre el flujo completo como lo haría Claude Desktop.
 * Uso: npm run build && npm run smoke
 */
import { strict as assert } from "node:assert";
import { copyFile, cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { startFakeGitHub } from "../test/fake-github.js";
import { ADMIN_KEY, makeEnv, serveGateway } from "../../gateway/test/helpers.js";

const gh = await startFakeGitHub({ "README.md": "x" });
const dataDir = await mkdtemp(join(tmpdir(), "datos-"));
await writeFile(join(dataDir, "ventas.csv"), "mes;canal;ventas\n2026-10;Tiendas;100\n2026-11;Tiendas;120\n");
await copyFile("../../datos/plantillas/ventas-por-canal.xlsx", join(dataDir, "ventas-por-canal.xlsx"));
await cp("../../tests/fixtures/dashboard-carpeta", join(dataDir, "ventas-gamma"), { recursive: true });
const TEMPLATE = await readFile("../../content/dashboards/ventas-por-canal.html", "utf8");

async function connect(env: Record<string, string>): Promise<Client> {
  const c = new Client({ name: "smoke-test", version: "1.0.0" });
  await c.connect(new StdioClientTransport({ command: "node", args: ["dist/index.js"], env: { ...getDefaultEnvironment(), ...env } }));
  return c;
}
async function callOn(c: Client, name: string, args: Record<string, unknown> = {}) {
  const r = await c.callTool({ name, arguments: args });
  const text = (r.content as Array<{ type: string; text?: string }>).map((x) => x.text ?? "").join("\n");
  return { ...r, text };
}

const client = await connect({
  GITHUB_TOKEN: gh.token,
  GITHUB_REPO: `${gh.owner}/${gh.repo}`,
  GITHUB_API_URL: gh.url,
  DASHBOARDS_DATA_DIR: dataDir,
  BLOCKED_TERMS: "Empresa Real"
});
const call = (name: string, args: Record<string, unknown> = {}) => callOn(client, name, args);

const { tools } = await client.listTools();
const names = tools.map((t) => t.name).sort();
assert.deepEqual(names, [
  "dashboards_create",
  "dashboards_create_from_folder",
  "dashboards_delete",
  "dashboards_export_to_folder",
  "dashboards_get",
  "dashboards_get_authoring_guide",
  "dashboards_get_data_template",
  "dashboards_list",
  "dashboards_list_clients",
  "dashboards_list_data_files",
  "dashboards_list_local_folders",
  "dashboards_publish_status",
  "dashboards_read_spreadsheet",
  "dashboards_save_draft",
  "dashboards_update",
  "dashboards_update_data",
  "dashboards_update_from_folder",
  "dashboards_validate_html"
]);
for (const t of tools) assert.ok(t.annotations, `${t.name} sin annotations`);

const html = `<!doctype html><html><head><title>Ventas</title></head><body><h1>Ventas</h1><script>const D=[1,2];</script></body></html>`;

let r = await call("dashboards_get_authoring_guide");
assert.match(r.text, /Reglas técnicas/);

r = await call("dashboards_validate_html", { html: `<title>x</title><iframe src="https://x.example"></iframe>` });
assert.match(r.text, /No se puede publicar/);

r = await call("dashboards_read_spreadsheet", { path: "ventas.csv" });
assert.ok(!r.isError, r.text);
assert.match(r.text, /Tiendas/);

r = await call("dashboards_read_spreadsheet", { path: "../../etc/passwd" });
assert.equal(r.isError, true);

r = await call("dashboards_create", { title: "Ventas por canal", client: "Demo Gamma Retail", tags: ["ventas"], data_as_of: "2026-11-30", html });
assert.ok(!r.isError, r.text);
assert.match(r.text, /ventas-por-canal/);

r = await call("dashboards_create", { title: "Panel Empresa Real", client: "Demo", html });
assert.equal(r.isError, true, "debe bloquear términos configurados");

r = await call("dashboards_list", { client: "demo gamma retail", response_format: "json" });
assert.equal((r.structuredContent as { total: number }).total, 1);

r = await call("dashboards_update", { slug: "ventas-por-canal", html: html.replace("[1,2]", "[3,4]") });
assert.ok(!r.isError, r.text);

r = await call("dashboards_get", { slug: "ventas-por-canal", include_html: true });
assert.match(r.text, /\[3,4\]/);

r = await call("dashboards_delete", { slug: "ventas-por-canal", confirm_slug: "otro" });
assert.equal(r.isError, true, "confirmación incorrecta debe fallar");

r = await call("dashboards_delete", { slug: "ventas-por-canal", confirm_slug: "ventas-por-canal" });
assert.ok(!r.isError, r.text);

// Flujo Excel: dashboard de plantilla + actualización desde el .xlsx
r = await call("dashboards_create", { title: "Ventas por canal", client: "Demo Gamma Retail", slug: "ventas-por-canal", html: TEMPLATE, translations: { en: { title: "Sales by channel", description: "" } } });
assert.ok(!r.isError, r.text);
r = await call("dashboards_get_data_template", { slug: "ventas-por-canal", save_csv: true });
assert.ok(!r.isError, r.text);
assert.match(r.text, /ingresos/);
assert.match(r.text, /Guardado/);
r = await call("dashboards_update_data", { slug: "ventas-por-canal", path: "ventas-por-canal.xlsx" });
assert.ok(!r.isError, r.text);
assert.match(r.text, /no se publicó nada/);
r = await call("dashboards_update_data", { slug: "ventas-por-canal", table: { header: ["mes", "segmento", "ingresos", "pedidos", "conversion"], rows: [["2026-12", "Tiendas", 100, 10, 5]] }, dry_run: false });
assert.ok(!r.isError, r.text);
assert.match(r.text, /publicados/);
r = await call("dashboards_update_data", { slug: "ventas-por-canal", table: { header: ["mes", "x"], rows: [["2026-12", 1]] } });
assert.equal(r.isError, true);

// Flujo carpeta: index.html + archivos -> card, con la carpeta de trabajo ordenada
r = await call("dashboards_list_local_folders");
assert.match(r.text, /\[sin clasificar\] ventas-gamma/);
r = await call("dashboards_create_from_folder", { folder: "ventas-gamma", title: "Ventas Gamma (carpeta)", client: "Demo Gamma Retail", data_as_of: "2026-11-30" });
assert.ok(!r.isError, r.text);
assert.match(r.text, /no se publicó nada/);
r = await call("dashboards_create_from_folder", { folder: "ventas-gamma", title: "Ventas Gamma (carpeta)", client: "Demo Gamma Retail" });
assert.equal(r.isError, true, "la fecha de corte es obligatoria");
r = await call("dashboards_create_from_folder", { folder: "ventas-gamma", title: "Ventas Gamma (carpeta)", client: "Demo Gamma Retail", data_as_of: "2026-11-30", slug: "ventas-gamma", dry_run: false });
assert.ok(!r.isError, r.text);
assert.match(r.text, /Publicado/);
assert.match(r.text, /Carpeta local: dashboards\/ventas-gamma/);
r = await call("dashboards_list_local_folders");
assert.match(r.text, /\[publicado\] dashboards\/ventas-gamma .*card "Ventas Gamma \(carpeta\)"/);
r = await call("dashboards_create_from_folder", { folder: "dashboards/ventas-gamma", title: "Copia", client: "Demo Gamma Retail", data_as_of: "2026-11-30" });
assert.match(r.text, /no duplicar/);
r = await call("dashboards_save_draft", { folder: "ventas-gamma-v2", html: "<!doctype html><title>v2</title><p>v2</p>" });
assert.ok(!r.isError, r.text);
assert.match(r.text, /borradores\/ventas-gamma-v2/);
r = await call("dashboards_update_from_folder", { slug: "ventas-gamma", folder: "ventas-gamma-v2", dry_run: false });
assert.ok(!r.isError, r.text);
assert.match(r.text, /versión anterior en historial\/ventas-gamma\//);
r = await call("dashboards_get", { slug: "ventas-gamma", include_html: true });
assert.match(r.text, /<p>v2<\/p>/);
r = await call("dashboards_export_to_folder", { slug: "ventas-por-canal" });
assert.ok(!r.isError, r.text);
assert.match(r.text, /dashboards\/ventas-por-canal\/index.html/);
r = await call("dashboards_create_from_folder", { folder: "../../etc", title: "x", client: "x", data_as_of: "2026-11-30" });
assert.equal(r.isError, true);
r = await call("dashboards_list", { published_by: "me", response_format: "json" });
assert.ok((r.structuredContent as { total: number }).total >= 2);
r = await call("dashboards_delete", { slug: "ventas-gamma", confirm_slug: "ventas-gamma" });
assert.match(r.text, /historial\/ventas-gamma\/.*-eliminado/);

r = await call("dashboards_publish_status");
assert.match(r.text, /publicado/);
assert.match(r.text, /@demo-owner/);

r = await call("dashboards_list", { limit: 0 });
assert.equal(r.isError, true, "argumentos inválidos deben rechazarse");
await client.close();
const ownerTools = names.length;

/* ------------------- Modo pasarela: administrador y cliente ------------------- */
const gwEnv = await makeEnv(gh);
const gw = await serveGateway(gwEnv);
const credDir = await mkdtemp(join(tmpdir(), "cred-"));
const adminCred = join(credDir, "admin.json");
await writeFile(adminCred, JSON.stringify({ type: "dashboards-portal-credential", version: 1, api_url: gw.url, site_url: "https://demo-owner.github.io/dashboard-cliente/", publisher_id: "admin", name: "Administrador", role: "admin", api_key: ADMIN_KEY }));
const adminDir = await mkdtemp(join(tmpdir(), "admin-"));
const admin = await connect({ DASHBOARDS_CREDENTIALS: adminCred, DASHBOARDS_DATA_DIR: adminDir });
const adminTools = (await admin.listTools()).tools.map((t) => t.name);
for (const t of ["dashboards_admin_create_publisher", "dashboards_admin_list_publishers", "dashboards_admin_revoke_publisher"]) assert.ok(adminTools.includes(t), t);
r = await callOn(admin, "dashboards_admin_create_publisher", { name: "Ana Pérez", client: "Demo Gamma Retail" });
assert.ok(!r.isError, r.text);
assert.match(r.text, /credenciales\/ana-perez.json/);
assert.doesNotMatch(r.text, /dpk_/, "la clave nunca se muestra en el chat");
const anaCred = join(adminDir, "credenciales", "ana-perez.json");

const anaDir = await mkdtemp(join(tmpdir(), "ana-"));
await cp("../../tests/fixtures/dashboard-carpeta", join(anaDir, "borradores", "ventas"), { recursive: true });
const ana = await connect({ DASHBOARDS_CREDENTIALS: anaCred, DASHBOARDS_DATA_DIR: anaDir });
const anaTools = (await ana.listTools()).tools.map((t) => t.name);
assert.ok(!anaTools.includes("dashboards_admin_create_publisher"), "un cliente no ve herramientas de administración");
r = await callOn(ana, "dashboards_publish_status");
assert.match(r.text, /Ana Pérez \(@ana-perez, publicador\) · cliente fijo: Demo Gamma Retail/);
r = await callOn(ana, "dashboards_create_from_folder", { folder: "ventas", title: "Ventas Ana", data_as_of: "2026-12-31", dry_run: false });
assert.ok(!r.isError, r.text);
assert.match(r.text, /para Demo Gamma Retail, por @ana-perez/);
assert.match(r.text, /dashboards\/ventas-ana/);
r = await callOn(ana, "dashboards_update", { slug: "ventas-por-canal", description: "intento" });
assert.equal(r.isError, true);
assert.match(r.text, /Solo puedes modificar tus propios/);
r = await callOn(ana, "dashboards_delete", { slug: "ventas-ana", confirm_slug: "ventas-ana" });
assert.ok(!r.isError, r.text);
r = await callOn(admin, "dashboards_admin_revoke_publisher", { id: "ana-perez", confirm_id: "ana-perez" });
assert.ok(!r.isError, r.text);
r = await callOn(ana, "dashboards_list");
assert.equal(r.isError, true);
assert.match(r.text, /revocada/);
await ana.close();
await admin.close();
await gw.close();
await gh.close();
console.error(`✔ Smoke test OK (${ownerTools} herramientas en modo dueño, ${adminTools.length} en modo administrador, ${gh.commits()} commits simulados)`);
