/**
 * Backend "pasarela": el conector de un cliente publica a través de la API de la pasarela con la
 * clave de su archivo de credenciales. El token de GitHub nunca sale de la pasarela.
 */
import { CatalogSchema, type Catalog } from "@dashboards/core";
import type { Actor, CreateInput, DashboardBackend, DeployStatus, PublicPublisher, UpdateInput, WriteResult } from "@dashboards/publisher";
import { assertReady } from "@dashboards/publisher";
import type { Config } from "./config.js";

export class GatewayBackend implements DashboardBackend {
  constructor(
    private readonly config: Config,
    // Envoltorio: evita llamar a `fetch` con un `this` incorrecto ("Illegal invocation").
    private readonly fetchImpl: typeof fetch = (input, init) => fetch(input, init)
  ) {}

  get siteUrl(): string | null {
    return this.config.siteUrl;
  }

  private async call<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    assertReady(this.config);
    const cred = this.config.credential!;
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.config.apiUrl}/v1${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${cred.api_key}`,
          Accept: "application/json",
          "User-Agent": "dashboards-mcp-server",
          ...(body !== undefined ? { "Content-Type": "application/json" } : {})
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        redirect: "manual",
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(60_000)]) : AbortSignal.timeout(60_000)
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === "TimeoutError") throw new Error("La pasarela de publicación no respondió en 60 segundos. Inténtalo de nuevo.");
      throw new Error(`No se pudo conectar con la pasarela de publicación (${this.config.apiUrl}): ${err instanceof Error ? err.message : String(err)}`);
    }
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      /* respuesta no JSON */
    }
    if (!res.ok) {
      const msg = (data as { error?: unknown } | null)?.error;
      if (res.status === 401) throw new Error("La pasarela rechazó tu credencial (401): puede estar revocada o mal copiada. Pide al administrador un archivo de credenciales nuevo.");
      throw new Error(typeof msg === "string" ? msg : `La pasarela respondió HTTP ${res.status}.`);
    }
    return data as T;
  }

  me(signal?: AbortSignal): Promise<Actor> {
    return this.call<Actor>("GET", "/me", undefined, signal);
  }
  async readCatalog(signal?: AbortSignal): Promise<Catalog> {
    return CatalogSchema.parse(await this.call("GET", "/catalog", undefined, signal));
  }
  async readHtml(slug: string, signal?: AbortSignal): Promise<string | null> {
    try {
      return (await this.call<{ html: string }>("GET", `/dashboards/${encodeURIComponent(slug)}/html`, undefined, signal)).html;
    } catch (e) {
      if (e instanceof Error && /No existe/.test(e.message)) return null;
      throw e;
    }
  }
  create(input: CreateInput, signal?: AbortSignal): Promise<WriteResult> {
    return this.call("POST", "/dashboards", input, signal);
  }
  update(input: UpdateInput, signal?: AbortSignal, opts: { allowOtherOwner?: boolean } = {}): Promise<WriteResult> {
    return this.call("PATCH", `/dashboards/${encodeURIComponent(input.slug)}`, { input, allowOtherOwner: opts.allowOtherOwner ?? false }, signal);
  }
  remove(slug: string, signal?: AbortSignal, opts: { allowOtherOwner?: boolean } = {}) {
    return this.call<{ meta: WriteResult["meta"]; commitSha: string }>("DELETE", `/dashboards/${encodeURIComponent(slug)}${opts.allowOtherOwner ? "?allow_other_owner=1" : ""}`, undefined, signal);
  }
  deployStatus(signal?: AbortSignal): Promise<DeployStatus> {
    return this.call("GET", "/status", undefined, signal);
  }

  // ---- Administración (solo credenciales con role=admin) ----
  listPublishers(signal?: AbortSignal) {
    return this.call<{ publishers: PublicPublisher[] }>("GET", "/admin/publishers", undefined, signal);
  }
  createPublisher(body: { name: string; client?: string; role?: "publisher" | "admin" }, signal?: AbortSignal) {
    return this.call<{ publisher: PublicPublisher; api_key: string }>("POST", "/admin/publishers", body, signal);
  }
  revokePublisher(id: string, signal?: AbortSignal) {
    return this.call<{ publisher: PublicPublisher }>("DELETE", `/admin/publishers/${encodeURIComponent(id)}`, undefined, signal);
  }
}
