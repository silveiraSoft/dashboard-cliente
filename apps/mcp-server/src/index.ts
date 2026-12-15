/**
 * dashboards-mcp-server
 * Servidor MCP local (stdio) que permite a Claude Desktop gestionar los dashboards del portal
 * público: listar, ver, validar, crear, actualizar y eliminar. Cada escritura es un commit en el
 * repositorio de GitHub; GitHub Actions publica el sitio.
 *
 * Nunca escribe en stdout (lo usa el protocolo): los registros van a stderr.
 */
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { loadConfig } from "./config.js";
import { DashboardStore } from "./store.js";
import { registerTools } from "./tools.js";

const VERSION = "1.2.0";
const config = loadConfig();
const store = new DashboardStore(config);

function createServer(): McpServer {
  const server = new McpServer(
    { name: "dashboards-mcp-server", version: VERSION },
    {
      instructions:
        "Gestiona los dashboards de un portal PÚBLICO en internet. Flujo principal: cada dashboard es una carpeta (index.html + archivos) en la carpeta de trabajo; publícala como card con dashboards_create_from_folder o reemplaza una card con dashboards_update_from_folder (siempre dry_run=true primero y confirmación del usuario). Para actualizar un dashboard con un Excel nuevo de la misma estructura usa dashboards_update_data (primero dry_run=true y confirma). Antes de crear o actualizar el HTML: consulta dashboards_get_authoring_guide, valida con dashboards_validate_html y confirma con el usuario. Nunca publiques datos personales, credenciales ni nombres reales que el usuario no haya autorizado. Para eliminar, confirma siempre con el usuario."
    }
  );
  registerTools(server, config, store);
  return server;
}

serveStdio(createServer, { onerror: (e) => console.error("[dashboards-mcp-server]", e.message) });
console.error(
  `[dashboards-mcp-server] v${VERSION} listo (repo: ${config.owner || "?"}/${config.repo || "?"}, rama: ${config.branch}${config.problems.length ? `; configuración incompleta: ${config.problems.length} problema(s)` : ""})`
);
