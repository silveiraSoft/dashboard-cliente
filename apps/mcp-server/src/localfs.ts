/**
 * Operaciones sobre la carpeta de trabajo local (DASHBOARDS_DATA_DIR): listar carpetas de
 * dashboards, guardar borradores y descargar dashboards publicados para editarlos.
 * Todo queda DENTRO de la carpeta de trabajo; nada se sobrescribe sin overwrite=true.
 */
import { mkdir, readdir, realpath, stat, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";

export const FOLDER_RE = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,63}(?:\/[A-Za-z0-9][A-Za-z0-9._ -]{0,63})?$/;

export interface LocalFolder {
  folder: string;
  files: number;
  bytes: number;
  modified: string;
}

export async function listLocalFolders(workDir: string): Promise<LocalFolder[]> {
  const out: LocalFolder[] = [];
  async function scan(dir: string, depth: number): Promise<void> {
    if (depth > 2 || out.length >= 200) return;
    for (const e of await readdir(dir, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name.startsWith(".") || e.name === "node_modules") continue;
      const abs = join(dir, e.name);
      const entries = await readdir(abs, { withFileTypes: true });
      const index = entries.find((x) => x.isFile() && /^index\.html?$/i.test(x.name));
      if (index) {
        let files = 0;
        let bytes = 0;
        let modified = 0;
        for (const x of entries) {
          if (!x.isFile() || x.name.startsWith(".")) continue;
          const s = await stat(join(abs, x.name));
          files++;
          bytes += s.size;
          modified = Math.max(modified, s.mtimeMs);
        }
        const subdirs = entries.filter((x) => x.isDirectory() && !x.name.startsWith(".")).length;
        out.push({
          folder: relative(workDir, abs).split(sep).join("/"),
          files: files + subdirs,
          bytes,
          modified: new Date(modified).toISOString()
        });
      } else await scan(abs, depth + 1);
    }
  }
  await scan(workDir, 0);
  return out.sort((a, b) => b.modified.localeCompare(a.modified));
}

/** Escribe <workDir>/<folder>/index.html. Devuelve la ruta relativa escrita. */
export async function writeIndexHtml(workDir: string, folder: string, html: string, overwrite: boolean): Promise<string> {
  if (!FOLDER_RE.test(folder) || folder.split("/").some((p) => p === "." || p === "..")) {
    throw new Error('Nombre de carpeta no válido. Usa letras, números, guiones o espacios (p. ej. "ventas-por-canal").');
  }
  const dir = join(workDir, ...folder.split("/"));
  await mkdir(dir, { recursive: true });
  const realDir = await realpath(dir);
  const rel = relative(workDir, realDir);
  if (rel.startsWith("..") || rel === "") throw new Error("La carpeta debe quedar dentro de la carpeta de trabajo.");
  const file = join(realDir, "index.html");
  try {
    await writeFile(file, html, { flag: overwrite ? "w" : "wx" });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") {
      throw new Error(`Ya existe ${folder}/index.html. Si quieres reemplazarlo, repite con overwrite=true (confírmalo con el usuario).`);
    }
    throw err;
  }
  return `${folder}/index.html`;
}
