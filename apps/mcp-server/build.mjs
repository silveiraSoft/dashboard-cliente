// Empaqueta el servidor en un único archivo (dist/index.js) para Claude Desktop y .mcpb:
// no hace falta npm install en la máquina del usuario, solo Node.js.
import { build } from "esbuild";

await build({
  entryPoints: ["src/index.ts"],
  outfile: "dist/index.js",
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  minify: false,
  sourcemap: false,
  legalComments: "eof",
  banner: {
    js: "#!/usr/bin/env node\nimport { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);"
  }
});
console.log("✔ dist/index.js");
