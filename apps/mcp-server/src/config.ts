/**
 * Configuración del servidor MCP (variables de entorno). En Claude Desktop se definen en
 * claude_desktop_config.json o en la pantalla de la extensión .mcpb (el token se guarda
 * cifrado en el llavero del sistema).
 */
import { realpathSync } from "node:fs";
import { parseBlockedTerms } from "@dashboards/core";

export interface Config {
  token: string | null;
  owner: string;
  repo: string;
  branch: string;
  apiUrl: string;
  siteUrl: string | null;
  blockedTerms: string[];
  dataDir: string | null;
  /** Problemas de configuración que impiden escribir; se devuelven al modelo como error accionable. */
  problems: string[];
}

const REPO_RE = /^([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})$/;
const BRANCH_RE = /^(?!.*\.\.)(?!\/)[A-Za-z0-9._\/-]{1,100}(?<!\/)$/;

function clean(value: string | undefined): string {
  const v = (value ?? "").trim();
  // Claude Desktop sustituye ${user_config.x} vacíos por la cadena literal: trátalos como vacíos.
  return /^\$\{.*\}$/.test(v) ? "" : v;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const problems: string[] = [];
  const token = clean(env.GITHUB_TOKEN) || null;
  if (!token) problems.push("Falta GITHUB_TOKEN: crea un token fine-grained con permiso Contents: Read and write solo para el repositorio del portal.");
  else if (!/^(github_pat_|ghp_|gho_|ghs_)[A-Za-z0-9_]+$/.test(token)) problems.push("GITHUB_TOKEN no parece un token de GitHub válido.");

  const repoRaw = clean(env.GITHUB_REPO);
  const m = REPO_RE.exec(repoRaw);
  if (!m) problems.push(`GITHUB_REPO debe tener la forma propietario/repositorio (recibido: "${repoRaw || "vacío"}").`);

  const branch = clean(env.GITHUB_BRANCH) || "main";
  if (!BRANCH_RE.test(branch)) problems.push("GITHUB_BRANCH no es un nombre de rama válido.");

  const apiUrl = (clean(env.GITHUB_API_URL) || "https://api.github.com").replace(/\/+$/, "");
  // https obligatorio; http solo para pruebas locales (servidor falso en 127.0.0.1).
  if (!/^https:\/\//.test(apiUrl) && !/^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(apiUrl)) problems.push("GITHUB_API_URL debe usar https.");

  let siteUrl = clean(env.SITE_URL) || null;
  if (siteUrl) {
    try {
      const u = new URL(siteUrl);
      if (u.protocol !== "https:") throw new Error();
      siteUrl = u.toString().replace(/\/?$/, "/");
    } catch {
      problems.push("SITE_URL debe ser una URL https (p. ej. https://usuario.github.io/dashboard-cliente/).");
      siteUrl = null;
    }
  } else if (m) {
    siteUrl = `https://${m[1]!.toLowerCase()}.github.io/${m[2]}/`;
  }

  let dataDir: string | null = null;
  const dataRaw = clean(env.DASHBOARDS_DATA_DIR);
  if (dataRaw) {
    try {
      dataDir = realpathSync(dataRaw);
    } catch {
      problems.push(`DASHBOARDS_DATA_DIR no existe: ${dataRaw}`);
    }
  }

  return {
    token,
    owner: m?.[1] ?? "",
    repo: m?.[2] ?? "",
    branch,
    apiUrl,
    siteUrl,
    blockedTerms: parseBlockedTerms(clean(env.BLOCKED_TERMS)),
    dataDir,
    problems
  };
}

export function assertReady(config: Config): void {
  if (config.problems.length) {
    throw new Error(`El conector de dashboards no está configurado:\n- ${config.problems.join("\n- ")}\nRevisa la configuración del servidor MCP en Claude Desktop (docs/MCP-SETUP.md).`);
  }
}
