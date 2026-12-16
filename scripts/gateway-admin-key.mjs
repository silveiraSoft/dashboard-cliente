#!/usr/bin/env node
/**
 * Genera la clave del ADMINISTRADOR de la pasarela y su archivo de credenciales.
 *
 *   node scripts/gateway-admin-key.mjs --api-url https://dashboards-gateway.<tu-subdominio>.workers.dev
 *
 * - Escribe datos/credenciales/admin.json (ignorado por Git). Ese archivo se carga en TU extensión
 *   de Claude Desktop; no se comparte con nadie.
 * - Imprime el SHA-256 de la clave, que se guarda en Cloudflare como secreto ADMIN_KEY_SHA256.
 *   La clave en claro solo existe en el archivo.
 */
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const apiUrl = (opt("api-url") ?? "").replace(/\/+$/, "");
const siteUrl = opt("site-url", "https://silveirasoft.github.io/dashboard-cliente/");
const out = resolve(opt("out", "datos/credenciales/admin.json"));
if (!/^https:\/\/[^\s/]+$/.test(apiUrl)) {
  console.error("Uso: node scripts/gateway-admin-key.mjs --api-url https://dashboards-gateway.<subdominio>.workers.dev [--out ruta.json]");
  process.exit(1);
}
const key = `dpk_${randomBytes(32).toString("base64url")}`;
const hash = createHash("sha256").update(key).digest("hex");
mkdirSync(dirname(out), { recursive: true });
const credential = { type: "dashboards-portal-credential", version: 1, api_url: apiUrl, site_url: siteUrl, publisher_id: "admin", name: "Administrador", role: "admin", api_key: key, issued_at: new Date().toISOString() };
try {
  writeFileSync(out, JSON.stringify(credential, null, 2) + "\n", { flag: "wx", mode: 0o600 });
} catch (e) {
  if (e.code === "EEXIST") {
    console.error(`Ya existe ${out}. Bórralo o usa --out con otra ruta si de verdad quieres una clave nueva (la anterior dejará de servir cuando cambies el secreto).`);
    process.exit(1);
  }
  throw e;
}
console.log(`✔ Credencial de administrador: ${out}`);
console.log("\nGuarda la huella en Cloudflare (pega este valor cuando lo pida):");
console.log(`  cd apps/gateway && npx wrangler@4 secret put ADMIN_KEY_SHA256`);
console.log(`  ${hash}`);
