/**
 * Configuración del conector (variables de entorno que define Claude Desktop o la extensión .mcpb).
 *
 * Dos modos:
 *  - "gateway" (clientes y administrador): se usa un ARCHIVO DE CREDENCIALES que entrega el
 *    administrador. El conector habla con la pasarela de publicación; nunca ve el token de GitHub.
 *  - "github" (dueño del portal, opcional): escribe directamente en el repositorio con un token.
 * Si hay archivo de credenciales, manda el modo "gateway".
 */
import { readFileSync, realpathSync, statSync } from "node:fs";
import * as z from "zod/v4";
import { parseBlockedTerms } from "@dashboards/core";
import type { StoreConfig } from "@dashboards/publisher";

export const CredentialSchema = z.strictObject({
  type: z.literal("dashboards-portal-credential"),
  version: z.literal(1),
  api_url: z.string().regex(/^(https:\/\/[^\s]+|http:\/\/(127\.0\.0\.1|localhost)(:\d+)?)$/, "api_url debe ser https"),
  site_url: z.string().regex(/^https:\/\/[^\s]+\/$/).optional(),
  publisher_id: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,38})$/),
  name: z.string().min(1).max(80),
  client: z.string().min(1).max(80).optional(),
  role: z.enum(["publisher", "admin"]),
  api_key: z.string().regex(/^dpk_[A-Za-z0-9_-]{40,100}$/, "api_key no tiene el formato esperado"),
  issued_at: z.string().optional()
});
export type Credential = z.infer<typeof CredentialSchema>;

export interface Config extends StoreConfig {
  mode: "gateway" | "github";
  credential: Credential | null;
  dataDir: string | null;
  problems: string[];
}

const REPO_RE = /^([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})$/;
const BRANCH_RE = /^(?!.*\.\.)(?!\/)[A-Za-z0-9._\/-]{1,100}(?<!\/)$/;

function clean(value: string | undefined): string {
  const v = (value ?? "").trim();
  // Claude Desktop sustituye ${user_config.x} vacíos por la cadena literal: trátalos como vacíos.
  return /^\$\{.*\}$/.test(v) ? "" : v;
}

function normalizeSiteUrl(raw: string, problems: string[]): string | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:") throw new Error();
    return u.toString().replace(/\/?$/, "/");
  } catch {
    problems.push("SITE_URL debe ser una URL https (p. ej. https://usuario.github.io/dashboard-cliente/).");
    return null;
  }
}

export function readCredentialFile(path: string): Credential {
  let raw: string;
  try {
    if (statSync(path).size > 16 * 1024) throw new Error("demasiado grande");
    raw = readFileSync(path, "utf8");
  } catch (e) {
    throw new Error(`No se pudo leer el archivo de credenciales (${path}): ${e instanceof Error ? e.message : String(e)}`);
  }
  let data: unknown;
  try {
    data = JSON.parse(raw.replace(/^﻿/, ""));
  } catch {
    throw new Error("El archivo de credenciales no es JSON válido. Pide al administrador uno nuevo.");
  }
  const parsed = CredentialSchema.safeParse(data);
  if (!parsed.success) throw new Error(`El archivo de credenciales no es válido: ${parsed.error.issues[0]?.message ?? "formato"}. Pide al administrador uno nuevo.`);
  return parsed.data;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const problems: string[] = [];

  let dataDir: string | null = null;
  const dataRaw = clean(env.DASHBOARDS_DATA_DIR);
  if (dataRaw) {
    try {
      dataDir = realpathSync(dataRaw);
    } catch {
      problems.push(`La carpeta de trabajo (DASHBOARDS_DATA_DIR) no existe: ${dataRaw}`);
    }
  }
  const blockedTerms = parseBlockedTerms(clean(env.BLOCKED_TERMS));

  // ---- Modo pasarela (archivo de credenciales) ----
  const credPath = clean(env.DASHBOARDS_CREDENTIALS);
  if (credPath) {
    let credential: Credential | null = null;
    try {
      credential = readCredentialFile(credPath);
    } catch (e) {
      problems.push(e instanceof Error ? e.message : String(e));
    }
    const siteRaw = clean(env.SITE_URL) || credential?.site_url || "";
    return {
      mode: "gateway",
      credential,
      token: null,
      owner: "",
      repo: "",
      branch: "main",
      apiUrl: credential?.api_url.replace(/\/+$/, "") ?? "",
      siteUrl: siteRaw ? normalizeSiteUrl(siteRaw, problems) : null,
      blockedTerms,
      dataDir,
      problems
    };
  }

  // ---- Modo GitHub directo (dueño) ----
  const token = clean(env.GITHUB_TOKEN) || null;
  if (!token) problems.push("Falta el archivo de credenciales (DASHBOARDS_CREDENTIALS). Pide al administrador del portal tu archivo de credenciales y selecciónalo en la configuración del conector.");
  else if (!/^(github_pat_|ghp_|gho_|ghs_)[A-Za-z0-9_]+$/.test(token)) problems.push("GITHUB_TOKEN no parece un token de GitHub válido.");

  const repoRaw = clean(env.GITHUB_REPO);
  const m = REPO_RE.exec(repoRaw);
  if (token && !m) problems.push(`GITHUB_REPO debe tener la forma propietario/repositorio (recibido: "${repoRaw || "vacío"}").`);

  const branch = clean(env.GITHUB_BRANCH) || "main";
  if (!BRANCH_RE.test(branch)) problems.push("GITHUB_BRANCH no es un nombre de rama válido.");

  const apiUrl = (clean(env.GITHUB_API_URL) || "https://api.github.com").replace(/\/+$/, "");
  // https obligatorio; http solo para pruebas locales (servidor falso en 127.0.0.1).
  if (!/^https:\/\//.test(apiUrl) && !/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(apiUrl)) problems.push("GITHUB_API_URL debe usar https.");

  const siteRaw = clean(env.SITE_URL);
  const siteUrl = siteRaw ? normalizeSiteUrl(siteRaw, problems) : m ? `https://${m[1]!.toLowerCase()}.github.io/${m[2]}/` : null;

  return { mode: "github", credential: null, token, owner: m?.[1] ?? "", repo: m?.[2] ?? "", branch, apiUrl, siteUrl, blockedTerms, dataDir, problems };
}
