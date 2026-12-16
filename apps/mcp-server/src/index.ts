/**
 * dashboards-mcp-server
 * Servidor MCP local (stdio) para que Claude Desktop gestione los dashboards del portal público:
 * listar, ver, validar, crear, actualizar y eliminar cards, y mantener ordenada la carpeta de trabajo.
 *
 * Modos:
 *  - Pasarela (clientes y administrador): con un archivo de credenciales; publica a través de la
 *    pasarela, que tiene el token de GitHub y aplica los permisos de cada publicador.
 *  - GitHub directo (solo el dueño): con un token de GitHub.
 *
 * Nunca escribe en stdout (lo usa el protocolo): los registros van a stderr.
 */
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { DashboardService, GitHubStore } from "@dashboards/publisher";
import { loadConfig } from "./config.js";
import { GatewayBackend } from "./gateway-client.js";
import { ensureLayout } from "./localfs.js";
import { registerTools } from "./tools.js";

const VERSION = "2.0.0";
const config = loadConfig();
const gateway = config.mode === "gateway" ? new GatewayBackend(config) : null;
const store = new DashboardService(gateway ?? new GitHubStore(config), config.blockedTerms);

if (config.dataDir) {
  await ensureLayout(config.dataDir).catch((e: unknown) => console.error("[dashboards-mcp-server] no pude preparar la carpeta de trabajo:", e instanceof Error ? e.message : e));
}

const INSTRUCTIONS = [
  "Gestiona los dashboards de un portal PÚBLICO en internet. Cada dashboard es una card con nombre, cliente y fechas.",
  "Carpeta de trabajo ordenada: dashboards/<slug> (una carpeta por card publicada, sin repetidos), borradores/<nombre> (en preparación), fuentes/<slug> (Excel/CSV de origen) e historial/<slug>/<fecha> (versiones anteriores; nunca se borra nada).",
  "Publicar una carpeta: dashboards_create_from_folder (card nueva) o dashboards_update_from_folder (card existente), siempre con dry_run=true primero.",
  "Antes de una card nueva PREGUNTA al usuario: nombre de la card (y en inglés si lo quiere), descripción breve, fecha de corte de los datos y etiquetas opcionales; no los inventes. La fecha de actualización es automática.",
  "Datos nuevos con la misma estructura: dashboards_update_data (dry_run primero).",
  "No se crean duplicados: si ya existe una card con el mismo nombre y cliente, o el mismo contenido, actualiza esa card.",
  "Nunca publiques datos personales, credenciales ni nombres reales que el usuario no haya autorizado. Para eliminar, confirma siempre con el usuario.",
  config.credential?.role === "publisher" ? `Esta credencial publica solo para el cliente "${config.credential.client}" y solo puede modificar sus propias cards.` : ""
]
  .filter(Boolean)
  .join(" ");

function createServer(): McpServer {
  const server = new McpServer({ name: "dashboards-mcp-server", version: VERSION }, { instructions: INSTRUCTIONS });
  registerTools(server, config, store, gateway);
  return server;
}

serveStdio(createServer, { onerror: (e) => console.error("[dashboards-mcp-server]", e.message) });
console.error(
  `[dashboards-mcp-server] v${VERSION} listo (${config.mode === "gateway" ? `pasarela ${config.apiUrl || "?"} como ${config.credential?.publisher_id ?? "?"}` : `GitHub ${config.owner || "?"}/${config.repo || "?"}`}${config.problems.length ? `; configuración incompleta: ${config.problems.length} problema(s)` : ""})`
);
