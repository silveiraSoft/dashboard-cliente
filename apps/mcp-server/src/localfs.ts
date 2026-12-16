/**
 * Carpeta de trabajo local (DASHBOARDS_DATA_DIR), organizada así:
 *
 *   dashboards/<slug>/     una carpeta por card PUBLICADA (index.html + archivos). Nunca se repite:
 *                          el nombre es el identificador (slug) de la card.
 *   borradores/<nombre>/   dashboards en preparación (aún no publicados).
 *   fuentes/<slug>/        Excel/CSV de origen de cada dashboard.
 *   historial/<slug>/<fecha-hora>/   versiones anteriores: al actualizar o eliminar una card, su
 *                          carpeta se MUEVE aquí (nunca se borra nada).
 *   credenciales/          (solo administrador) archivos de credenciales generados para clientes.
 *
 * Todo queda DENTRO de la carpeta de trabajo; nada se sobrescribe sin overwrite=true.
 */
import { cp, mkdir, readdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";

export const FOLDER_RE = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,63}(?:\/[A-Za-z0-9][A-Za-z0-9._ -]{0,63}){0,2}$/;

export const AREAS = {
  published: "dashboards",
  drafts: "borradores",
  sources: "fuentes",
  history: "historial",
  credentials: "credenciales"
} as const;

const README = `# Carpeta de trabajo de dashboards

El conector de Claude Desktop mantiene esta carpeta ordenada:

| Carpeta | Contenido |
|---|---|
| dashboards/<slug>/ | Una carpeta por card publicada (index.html + archivos). El nombre es el identificador de la card: no se repite. |
| borradores/<nombre>/ | Dashboards en preparación. Al publicarlos, el conector los mueve a dashboards/<slug>/. |
| fuentes/<slug>/ | Los Excel o CSV de origen de cada dashboard. |
| historial/<slug>/<fecha>/ | Versiones anteriores. Al actualizar o eliminar una card, su carpeta se mueve aquí; nunca se borra. |

Pide a Claude, por ejemplo: "lista mis carpetas de dashboards" o "publica la carpeta borradores/ventas como card nueva".
`;

export type FolderStatus = "publicado" | "borrador" | "otro";

export interface LocalFolder {
  folder: string;
  status: FolderStatus;
  /** Para carpetas en dashboards/: el slug de la card. */
  slug?: string;
  files: number;
  bytes: number;
  modified: string;
}

function assertFolderName(folder: string): void {
  if (!FOLDER_RE.test(folder) || folder.split("/").some((p) => p === "." || p === "..")) {
    throw new Error('Nombre de carpeta no válido. Usa letras, números, guiones o espacios (p. ej. "ventas-por-canal").');
  }
}

async function exists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

/** Crea la estructura (idempotente) y el LEEME.md si falta. */
export async function ensureLayout(workDir: string): Promise<void> {
  for (const a of [AREAS.published, AREAS.drafts, AREAS.sources, AREAS.history]) await mkdir(join(workDir, a), { recursive: true });
  const readme = join(workDir, "LEEME-carpetas.md");
  if (!(await exists(readme))) await writeFile(readme, README, { flag: "wx" }).catch(() => undefined);
}

async function inside(workDir: string, abs: string): Promise<string> {
  const real = await realpath(abs);
  const rel = relative(workDir, real);
  if (rel === "" || rel.startsWith("..") || rel.split(sep)[0] === "..") throw new Error("La carpeta debe quedar dentro de la carpeta de trabajo.");
  return real;
}

const toRel = (workDir: string, abs: string) => relative(workDir, abs).split(sep).join("/");

function statusOf(rel: string): { status: FolderStatus; slug?: string } {
  const [area, name, extra] = rel.split("/");
  if (area === AREAS.published && name && !extra) return { status: "publicado", slug: name };
  if (area === AREAS.drafts) return { status: "borrador" };
  return { status: "otro" };
}

export async function listLocalFolders(workDir: string): Promise<LocalFolder[]> {
  const out: LocalFolder[] = [];
  async function scan(dir: string, depth: number): Promise<void> {
    if (depth > 3 || out.length >= 300) return;
    for (const e of await readdir(dir, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name.startsWith(".") || e.name === "node_modules") continue;
      if (depth === 0 && (e.name === AREAS.history || e.name === AREAS.credentials || e.name === AREAS.sources)) continue;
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
        const rel = toRel(workDir, abs);
        out.push({ folder: rel, ...statusOf(rel), files: files + subdirs, bytes, modified: new Date(modified).toISOString() });
      } else await scan(abs, depth + 1);
    }
  }
  await scan(workDir, 0);
  const rank: Record<FolderStatus, number> = { publicado: 0, borrador: 1, otro: 2 };
  return out.sort((a, b) => rank[a.status] - rank[b.status] || b.modified.localeCompare(a.modified));
}

/**
 * Encuentra la carpeta que el usuario nombra: ruta exacta ("borradores/ventas"), o solo el nombre,
 * buscándolo en borradores/ y dashboards/. Devuelve la ruta relativa.
 */
export async function findFolder(workDir: string, folder: string): Promise<string> {
  assertFolderName(folder);
  const candidates = folder.includes("/") ? [folder] : [folder, `${AREAS.drafts}/${folder}`, `${AREAS.published}/${folder}`];
  const found: string[] = [];
  for (const c of candidates) if (await exists(join(workDir, ...c.split("/"), "index.html"))) found.push(c);
  if (found.length === 1) return found[0]!;
  if (found.length > 1) throw new Error(`Hay varias carpetas llamadas "${folder}": ${found.join(", ")}. Indica la ruta completa.`);
  throw new Error(`No encontré la carpeta "${folder}" con un index.html. Usa dashboards_list_local_folders para ver las disponibles.`);
}

function stamp(d = new Date()): string {
  return d.toISOString().slice(0, 19).replace("T", "_").replace(/:/g, "");
}

/** Mueve una carpeta (rename; si cruza discos, copia y luego quita el origen). */
async function moveDir(from: string, to: string): Promise<void> {
  await mkdir(join(to, ".."), { recursive: true });
  try {
    await rename(from, to);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EXDEV") throw err;
    await cp(from, to, { recursive: true, errorOnExist: true, force: false });
    await rm(from, { recursive: true });
  }
}

/** Mueve dashboards/<slug> a historial/<slug>/<fecha>[-sufijo]. Devuelve la ruta relativa o null si no existía. */
export async function archivePublished(workDir: string, slug: string, suffix = ""): Promise<string | null> {
  const src = join(workDir, AREAS.published, slug);
  if (!(await exists(src))) return null;
  await inside(workDir, src);
  let dest = join(workDir, AREAS.history, slug, `${stamp()}${suffix}`);
  for (let i = 2; await exists(dest); i++) dest = join(workDir, AREAS.history, slug, `${stamp()}${suffix}-${i}`);
  await moveDir(src, dest);
  return toRel(workDir, dest);
}

/**
 * Tras publicar: deja la carpeta como dashboards/<slug>. Si ya había una (versión anterior), la
 * archiva en historial/. Si la carpeta de origen ya es dashboards/<slug>, no mueve nada.
 */
export async function adoptAsPublished(workDir: string, sourceRel: string, slug: string): Promise<{ folder: string; archived: string | null }> {
  const target = `${AREAS.published}/${slug}`;
  if (sourceRel === target) return { folder: target, archived: null };
  const src = await inside(workDir, join(workDir, ...sourceRel.split("/")));
  const archived = await archivePublished(workDir, slug);
  await moveDir(src, join(workDir, AREAS.published, slug));
  return { folder: target, archived };
}

/**
 * Escribe <area>/<folder>/index.html. En dashboards/ con overwrite=true, la versión anterior se
 * archiva primero. Devuelve la ruta relativa escrita.
 */
export async function writeIndexHtml(workDir: string, area: "drafts" | "published", folder: string, html: string, overwrite: boolean): Promise<{ file: string; archived: string | null }> {
  assertFolderName(folder);
  if (folder.includes("/")) throw new Error("Indica solo el nombre de la carpeta, sin subcarpetas.");
  const rel = `${AREAS[area]}/${folder}`;
  const dir = join(workDir, AREAS[area], folder);
  let archived: string | null = null;
  if (await exists(join(dir, "index.html"))) {
    if (!overwrite) throw new Error(`Ya existe ${rel}/index.html. Si quieres reemplazarlo, repite con overwrite=true (confírmalo con el usuario)${area === "published" ? "; la versión actual se guardará en historial/" : ""}.`);
    if (area === "published") archived = await archivePublished(workDir, folder);
  }
  await mkdir(dir, { recursive: true });
  const realDir = await inside(workDir, dir);
  await writeFile(join(realDir, "index.html"), html, { flag: overwrite ? "w" : "wx" });
  return { file: `${rel}/index.html`, archived };
}

/** Escribe un archivo de credenciales en credenciales/<id>.json sin sobrescribir. */
export async function writeCredentialFile(workDir: string, id: string, content: string): Promise<string> {
  if (!/^[a-z0-9-]{1,40}$/.test(id)) throw new Error("Identificador de publicador no válido.");
  const dir = join(workDir, AREAS.credentials);
  await mkdir(dir, { recursive: true });
  const realDir = await inside(workDir, dir);
  let name = `${id}.json`;
  for (let i = 2; await exists(join(realDir, name)); i++) name = `${id}-${i}.json`;
  await writeFile(join(realDir, name), content, { flag: "wx", mode: 0o600 });
  return `${AREAS.credentials}/${name}`;
}
