/**
 * Genera los datos publicados del sitio a partir de `content/`:
 *   content/catalog.json            -> apps/web/public/data/catalog.json
 *   content/dashboards/<slug>.html  -> apps/web/public/data/d/<slug>.json  ({ slug, html })
 *
 * El HTML se publica dentro de un JSON a propósito: así el navegador nunca lo ejecuta en el
 * origen del sitio aunque alguien abra la URL directamente. Solo el visor aislado lo renderiza.
 *
 * Falla (exit 1) si el catálogo no cumple el esquema, si un HTML no pasa la validación de
 * seguridad o si su hash no coincide con el registrado en el catálogo.
 *
 * Con QUARANTINE_INVALID=1 (lo usa el despliegue): un dashboard que no pasa la validación NO se
 * publica (queda fuera del catálogo público) pero el resto del sitio sí se despliega. Así un
 * publicador no puede bloquear el portal ni publicar contenido inseguro.
 */
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CatalogSchema, formatFindings, parseBlockedTerms, validateDashboardHtml, validateMetadataText } from "@dashboards/core";
import { sha256Hex } from "./lib/hash.js";
import { viewerHtml } from "./lib/viewer-html.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const contentDir = join(root, "content");
const publicDir = join(root, "apps/web/public");
const outDir = join(publicDir, "data");

async function main(): Promise<void> {
  const blockedTerms = parseBlockedTerms(process.env.BLOCKED_TERMS);
  const raw = JSON.parse(await readFile(join(contentDir, "catalog.json"), "utf8")) as unknown;
  const parsed = CatalogSchema.safeParse(raw);
  if (!parsed.success) {
    console.error("content/catalog.json no es válido:\n" + parsed.error.issues.map((i) => `- ${i.path.join(".")}: ${i.message}`).join("\n"));
    process.exit(1);
  }
  const catalog = parsed.data;

  await rm(outDir, { recursive: true, force: true });
  await mkdir(join(outDir, "d"), { recursive: true });

  const quarantine = process.env.QUARANTINE_INVALID === "1";
  const rejected = new Set<string>();
  let failed = false;
  const fail = (slug: string, msg: string) => {
    if (quarantine) {
      rejected.add(slug);
      console.log(`::warning title=Dashboard no publicado (${slug})::${msg.replace(/\r?\n/g, " | ")}`);
    } else {
      console.error(msg);
      failed = true;
    }
  };
  for (const d of catalog.dashboards) {
    const html = await readFile(join(contentDir, "dashboards", `${d.slug}.html`), "utf8").catch(() => null);
    if (html === null) {
      fail(d.slug, `✖ ${d.slug}: falta content/dashboards/${d.slug}.html`);
      continue;
    }
    const sha = sha256Hex(html);
    if (sha !== d.htmlSha256) {
      fail(d.slug, `✖ ${d.slug}: el hash del HTML no coincide con el catálogo (¿editado a mano?). Actualízalo con el MCP o con "npm run demo:generate".`);
      continue;
    }
    const result = validateDashboardHtml(html, { blockedTerms });
    const metaFindings = validateMetadataText({ title: d.title, client: d.client, description: d.description, tags: d.tags }, { blockedTerms });
    if (!result.ok || metaFindings.length) {
      fail(d.slug, `✖ ${d.slug}:\n${formatFindings({ errors: [...result.errors, ...metaFindings], warnings: [] })}`);
      continue;
    }
    if (result.warnings.length) console.warn(`⚠ ${d.slug}:\n${formatFindings({ errors: [], warnings: result.warnings })}`);
    await writeFile(join(outDir, "d", `${d.slug}.json`), JSON.stringify({ slug: d.slug, html }));
  }

  const known = new Set(catalog.dashboards.map((d) => `${d.slug}.html`));
  for (const file of await readdir(join(contentDir, "dashboards"))) {
    if (file.endsWith(".html") && !known.has(file)) console.warn(`⚠ ${file} no está en el catálogo; no se publica.`);
  }

  if (failed) {
    console.error("El build se detuvo: corrige los errores anteriores.");
    process.exit(1);
  }
  const published = { ...catalog, dashboards: catalog.dashboards.filter((d) => !rejected.has(d.slug)) };
  await writeFile(join(outDir, "catalog.json"), JSON.stringify(published));
  await writeFile(join(publicDir, "viewer.html"), viewerHtml());
  console.log(`✔ ${published.dashboards.length} dashboards publicados en apps/web/public/data${rejected.size ? ` (${rejected.size} fuera por no pasar la validación: ${[...rejected].join(", ")})` : ""}`);
}

await main();
