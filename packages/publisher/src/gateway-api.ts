/**
 * Contrato HTTP de la pasarela de publicación (Cloudflare Worker) que usan los clientes.
 * Autenticación: `Authorization: Bearer dpk_…` (clave del archivo de credenciales).
 *
 *   GET    /v1/me                        -> Actor
 *   GET    /v1/catalog                   -> Catalog
 *   GET    /v1/dashboards/:slug/html     -> { html }
 *   POST   /v1/dashboards                -> WriteResult           body: CreateInput
 *   PATCH  /v1/dashboards/:slug          -> WriteResult           body: { input: UpdateInput, allowOtherOwner? }
 *   DELETE /v1/dashboards/:slug          -> { meta, commitSha }   query: allow_other_owner=1 (solo admin)
 *   GET    /v1/status                    -> DeployStatus
 *   (admin) GET    /v1/admin/publishers
 *   (admin) POST   /v1/admin/publishers  body: { name, client?, role? } -> { publisher, api_key }
 *   (admin) DELETE /v1/admin/publishers/:id
 *
 * Errores: HTTP 4xx/5xx con { error: "mensaje en español" }.
 */
export const GATEWAY_PREFIX = "/v1";

export interface PublisherRecord {
  id: string;
  name: string;
  /** Cliente fijo: todas sus cards se publican con este cliente. Vacío = cualquiera (solo admin). */
  client?: string;
  role: "publisher" | "admin";
  /** SHA-256 hex de la clave. La clave en claro nunca se guarda. */
  keyHash: string;
  active: boolean;
  createdAt: string;
  revokedAt?: string;
}

export type PublicPublisher = Omit<PublisherRecord, "keyHash">;

export const API_KEY_RE = /^dpk_[A-Za-z0-9_-]{40,100}$/;
