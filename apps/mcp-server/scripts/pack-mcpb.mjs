// Empaqueta la extensión de Claude Desktop (.mcpb): manifest + servidor compilado.
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";

const stage = "dist/mcpb";
rmSync(stage, { recursive: true, force: true });
mkdirSync(`${stage}/server`, { recursive: true });
cpSync("manifest.json", `${stage}/manifest.json`);
cpSync("dist/index.js", `${stage}/server/index.js`);
cpSync("README.md", `${stage}/README.md`);
execFileSync("npx", ["-y", "@anthropic-ai/mcpb@2", "validate", `${stage}/manifest.json`], { stdio: "inherit" });
execFileSync("npx", ["-y", "@anthropic-ai/mcpb@2", "pack", stage, "dist/dashboards-portal.mcpb"], { stdio: "inherit" });
console.log("✔ dist/dashboards-portal.mcpb");
