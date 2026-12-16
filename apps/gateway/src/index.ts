/**
 * Pasarela de publicación del portal de dashboards (Cloudflare Worker).
 *
 * Los clientes NO tienen acceso a GitHub. Su conector MCP (Claude Desktop) se autentica aquí con la
 * clave de su archivo de credenciales; la pasarela valida todo de nuevo y hace el commit con el token
 * del dueño, que vive solo como secreto del Worker.
 *
 * Garantías:
 *  - Cada publicador solo crea/modifica/elimina SUS dashboards y siempre con SU cliente.
 *  - Solo se escriben `content/catalog.json` y `content/dashboards/<slug>.html` (nunca código).
 *  - Validación de seguridad del HTML y de los metadatos en el servidor (no se confía en el cliente).
 *  - Claves guardadas como SHA-256, comparación en tiempo constante, límite de escrituras por hora.
 */
import * as z from "zod/v4";
import { CatalogSchema, IsoDateSchema, LangSchema, LIMITS, SlugSchema, TagSchema, TranslationsSchema, parseBlockedTerms, slugify } from "@dashboards/core";
import { API_KEY_RE, GitHubStore, ValidationFailed, sha256Hex, timingSafeEqualHex, type Actor, type PublicPublisher, type PublisherRecord } from "@dashboards/publisher";

export interface KV {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
  list(opts: { prefix: string; cursor?: string }): Promise<{ keys: Array<{ name: string }>; list_complete: boolean; cursor?: string }>;
}

export interface Env {
  PUBLISHERS: KV;
  GITHUB_TOKEN: string;
  GITHUB_REPO: string;
  GITHUB_BRANCH?: string;
  GITHUB_API_URL?: string;
  SITE_URL?: string;
  BLOCKED_TERMS?: string;
  ADMIN_KEY_SHA256?: string;
  MAX_WRITES_PER_HOUR?: string;
  /** "full" valida el HTML completo en la pasarela (recomendado en el plan pagado). Por defecto "light". */
  HTML_VALIDATION?: string;
}

const MAX_BODY = LIMITS.maxHtmlBytes + 512 * 1024;

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'"
    }
  });
}

/* ------------------------------ Esquemas ------------------------------ */

const title = z.string().trim().min(1).max(120);
const CreateBody = z.strictObject({
  title,
  client: z.string().trim().min(1).max(80).optional(),
  description: z.string().max(400).optional(),
  lang: LangSchema.optional(),
  translations: TranslationsSchema.optional(),
  tags: z.array(TagSchema).max(8).optional(),
  html: z.string().min(1).max(LIMITS.maxHtmlBytes),
  slug: SlugSchema.optional(),
  dataAsOf: IsoDateSchema.optional()
});
const UpdateBody = z.strictObject({
  input: z.strictObject({
    slug: SlugSchema,
    title: title.optional(),
    client: z.string().trim().min(1).max(80).optional(),
    description: z.string().max(400).optional(),
    lang: LangSchema.optional(),
    translations: TranslationsSchema.nullable().optional(),
    tags: z.array(TagSchema).max(8).optional(),
    html: z.string().min(1).max(LIMITS.maxHtmlBytes).optional(),
    dataAsOf: IsoDateSchema.nullable().optional()
  }),
  allowOtherOwner: z.boolean().default(false)
});
const NewPublisherBody = z.strictObject({
  name: z.string().trim().min(2).max(80),
  client: z.string().trim().min(1).max(80).optional(),
  role: z.enum(["publisher", "admin"]).default("publisher")
});

async function readJson<T>(req: Request, schema: z.ZodType<T>): Promise<T> {
  const len = Number(req.headers.get("content-length") ?? "0");
  if (len > MAX_BODY) throw new HttpError(413, `La publicación pesa más de ${(MAX_BODY / 1024 / 1024).toFixed(1)} MB.`);
  const text = await req.text();
  if (text.length > MAX_BODY) throw new HttpError(413, "La publicación es demasiado grande.");
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new HttpError(400, "El cuerpo de la petición no es JSON válido.");
  }
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    const i = parsed.error.issues[0];
    throw new HttpError(400, `Datos no válidos${i?.path.length ? ` en ${i.path.join(".")}` : ""}: ${i?.message ?? "formato"}`);
  }
  return parsed.data;
}

/* ------------------------------ Autenticación ------------------------------ */

async function authenticate(req: Request, env: Env): Promise<Actor> {
  const auth = req.headers.get("authorization") ?? "";
  const key = /^Bearer\s+(\S+)$/i.exec(auth)?.[1] ?? "";
  if (!API_KEY_RE.test(key)) throw new HttpError(401, "Falta la credencial o no tiene el formato esperado.");
  const hash = await sha256Hex(key);
  if (env.ADMIN_KEY_SHA256 && timingSafeEqualHex(hash, env.ADMIN_KEY_SHA256.trim().toLowerCase())) {
    return { id: "admin", name: "Administrador", role: "admin" };
  }
  const id = await env.PUBLISHERS.get(`key:${hash}`);
  if (!id) throw new HttpError(401, "Credencial no válida o revocada.");
  const raw = await env.PUBLISHERS.get(`pub:${id}`);
  const rec = raw ? (JSON.parse(raw) as PublisherRecord) : null;
  if (!rec || !rec.active || !timingSafeEqualHex(rec.keyHash, hash)) throw new HttpError(401, "Credencial no válida o revocada.");
  return { id: rec.id, name: rec.name, client: rec.client, role: rec.role };
}

async function rateLimit(env: Env, actor: Actor): Promise<void> {
  const max = Number(env.MAX_WRITES_PER_HOUR ?? "60") || 60;
  const bucket = `rl:${actor.id}:${new Date().toISOString().slice(0, 13)}`;
  const n = Number((await env.PUBLISHERS.get(bucket)) ?? "0");
  if (n >= max) throw new HttpError(429, `Límite de ${max} publicaciones por hora alcanzado. Inténtalo más tarde.`);
  await env.PUBLISHERS.put(bucket, String(n + 1), { expirationTtl: 7200 });
}

function storeFor(env: Env, actor: Actor): GitHubStore {
  const [owner = "", repo = ""] = (env.GITHUB_REPO ?? "").split("/");
  const problems: string[] = [];
  if (!env.GITHUB_TOKEN) problems.push("La pasarela no tiene configurado GITHUB_TOKEN (avisa al administrador).");
  if (!owner || !repo) problems.push("La pasarela no tiene configurado GITHUB_REPO.");
  return new GitHubStore(
    {
      token: env.GITHUB_TOKEN ?? null,
      owner,
      repo,
      branch: env.GITHUB_BRANCH || "main",
      apiUrl: (env.GITHUB_API_URL || "https://api.github.com").replace(/\/+$/, ""),
      siteUrl: env.SITE_URL ?? null,
      blockedTerms: parseBlockedTerms(env.BLOCKED_TERMS),
      problems,
      htmlValidation: env.HTML_VALIDATION === "full" ? "full" : "light"
    },
    { actor, via: `dashboards-gateway (publicador: ${actor.id})` }
  );
}

const publicView = (r: PublisherRecord): PublicPublisher => {
  const { keyHash: _k, ...rest } = r;
  return rest;
};

function newApiKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const b64 = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `dpk_${b64}`;
}

/* ------------------------------ Rutas ------------------------------ */

export async function handle(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, "");
  const m = req.method;
  try {
    if (m === "GET" && (path === "" || path === "/v1/health")) return json({ ok: true, service: "dashboards-gateway" });
    if (m === "OPTIONS") return new Response(null, { status: 204 });
    if (!path.startsWith("/v1/")) throw new HttpError(404, "Ruta no encontrada.");

    const actor = await authenticate(req, env);
    const store = storeFor(env, actor);

    if (m === "GET" && path === "/v1/me") return json(actor);
    if (m === "GET" && path === "/v1/catalog") return json(CatalogSchema.parse(await store.readCatalog()));
    if (m === "GET" && path === "/v1/status") return json(await store.deployStatus());

    const html = /^\/v1\/dashboards\/([a-z0-9-]{3,64})\/html$/.exec(path);
    if (m === "GET" && html) {
      const text = await store.readHtml(html[1]!);
      if (text === null) throw new HttpError(404, `No existe el dashboard "${html[1]}".`);
      return json({ html: text });
    }

    if (m === "POST" && path === "/v1/dashboards") {
      const body = await readJson(req, CreateBody);
      const client = actor.client ?? body.client;
      if (!client) throw new HttpError(400, "Falta el cliente de la card.");
      await rateLimit(env, actor);
      return json(await store.create({ ...body, client }), 201);
    }

    const one = /^\/v1\/dashboards\/([a-z0-9-]{3,64})$/.exec(path);
    if (one && m === "PATCH") {
      const body = await readJson(req, UpdateBody);
      if (body.input.slug !== one[1]) throw new HttpError(400, "El slug de la URL y el del cuerpo no coinciden.");
      if (body.allowOtherOwner && actor.role !== "admin") throw new HttpError(403, "Solo el administrador puede modificar dashboards de otras personas.");
      await rateLimit(env, actor);
      return json(await store.update(body.input, undefined, { allowOtherOwner: body.allowOtherOwner }));
    }
    if (one && m === "DELETE") {
      const allow = url.searchParams.get("allow_other_owner") === "1";
      if (allow && actor.role !== "admin") throw new HttpError(403, "Solo el administrador puede eliminar dashboards de otras personas.");
      await rateLimit(env, actor);
      return json(await store.remove(one[1]!, undefined, { allowOtherOwner: allow }));
    }

    // ---- Administración de publicadores ----
    if (path.startsWith("/v1/admin/")) {
      if (actor.role !== "admin") throw new HttpError(403, "Esta operación es solo para el administrador del portal.");
      if (m === "GET" && path === "/v1/admin/publishers") {
        const out: PublicPublisher[] = [];
        let cursor: string | undefined;
        do {
          const page = await env.PUBLISHERS.list({ prefix: "pub:", cursor });
          for (const k of page.keys) {
            const raw = await env.PUBLISHERS.get(k.name);
            if (raw) out.push(publicView(JSON.parse(raw) as PublisherRecord));
          }
          cursor = page.list_complete ? undefined : page.cursor;
        } while (cursor);
        return json({ publishers: out.sort((a, b) => a.name.localeCompare(b.name, "es")) });
      }
      if (m === "POST" && path === "/v1/admin/publishers") {
        const body = await readJson(req, NewPublisherBody);
        if (body.role === "publisher" && !body.client) throw new HttpError(400, "Indica el cliente al que pertenece el publicador (sus cards siempre llevarán ese cliente).");
        let id = slugify(body.name).slice(0, 36).replace(/-+$/, "");
        if (id === "admin") id = "admin-1";
        for (let i = 2; await env.PUBLISHERS.get(`pub:${id}`); i++) id = `${slugify(body.name).slice(0, 33).replace(/-+$/, "")}-${i}`;
        const apiKey = newApiKey();
        const rec: PublisherRecord = { id, name: body.name, client: body.client, role: body.role, keyHash: await sha256Hex(apiKey), active: true, createdAt: new Date().toISOString() };
        await env.PUBLISHERS.put(`pub:${id}`, JSON.stringify(rec));
        await env.PUBLISHERS.put(`key:${rec.keyHash}`, id);
        return json({ publisher: publicView(rec), api_key: apiKey }, 201);
      }
      const del = /^\/v1\/admin\/publishers\/([a-z0-9-]{1,39})$/.exec(path);
      if (m === "DELETE" && del) {
        const raw = await env.PUBLISHERS.get(`pub:${del[1]}`);
        if (!raw) throw new HttpError(404, `No existe el publicador "${del[1]}".`);
        const rec = JSON.parse(raw) as PublisherRecord;
        rec.active = false;
        rec.revokedAt = new Date().toISOString();
        await env.PUBLISHERS.put(`pub:${rec.id}`, JSON.stringify(rec));
        await env.PUBLISHERS.delete(`key:${rec.keyHash}`);
        return json({ publisher: publicView(rec) });
      }
    }
    throw new HttpError(404, "Ruta no encontrada.");
  } catch (err) {
    if (err instanceof HttpError) return json({ error: err.message }, err.status);
    if (err instanceof ValidationFailed) return json({ error: (err as Error).message }, 422);
    const msg = err instanceof Error ? err.message : String(err);
    // Errores de negocio (no existe, duplicado, propiedad...) son mensajes pensados para el usuario.
    const status = /No existe/.test(msg) ? 404 : /publicó|Solo|credencial solo|Ya existe|ya está publicado|No hay cambios|idénticos/.test(msg) ? 409 : /GitHub|pasarela/.test(msg) ? 502 : 500;
    if (status === 500) console.error("[gateway]", msg);
    return json({ error: status === 500 ? "Error interno de la pasarela. Inténtalo de nuevo." : msg }, status);
  }
}

export default {
  fetch(req: Request, env: Env): Promise<Response> {
    return handle(req, env);
  }
};
