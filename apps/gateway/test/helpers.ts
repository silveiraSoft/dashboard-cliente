/** Utilidades de prueba: KV en memoria y la pasarela servida por HTTP local. */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { sha256Hex } from "@dashboards/publisher";
import { handle, type Env, type KV } from "../src/index.js";

export class MemoryKV implements KV {
  readonly data = new Map<string, string>();
  async get(key: string) {
    return this.data.get(key) ?? null;
  }
  async put(key: string, value: string) {
    this.data.set(key, value);
  }
  async delete(key: string) {
    this.data.delete(key);
  }
  async list({ prefix }: { prefix: string }) {
    return { keys: [...this.data.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true };
  }
}

export const ADMIN_KEY = "dpk_" + "A".repeat(43);

export async function makeEnv(gh: { url: string; token: string; owner: string; repo: string }, extra: Partial<Env> = {}): Promise<Env> {
  return {
    PUBLISHERS: new MemoryKV(),
    GITHUB_TOKEN: gh.token,
    GITHUB_REPO: `${gh.owner}/${gh.repo}`,
    GITHUB_API_URL: gh.url,
    SITE_URL: "https://demo-owner.github.io/dashboard-cliente/",
    ADMIN_KEY_SHA256: await sha256Hex(ADMIN_KEY),
    ...extra
  };
}

/** Sirve la pasarela en 127.0.0.1 (como lo haría Cloudflare) para probar el conector real. */
export async function serveGateway(env: Env): Promise<{ url: string; close(): Promise<void> }> {
  const server: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    const r = await handle(new Request(`http://127.0.0.1${req.url}`, { method: req.method, headers, body: req.method === "GET" || req.method === "HEAD" ? undefined : body }), env);
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, close: () => new Promise((ok) => server.close(() => ok())) };
}
