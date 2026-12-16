/**
 * Lectura de Excel (.xlsx) y CSV desde una carpeta permitida (DASHBOARDS_DATA_DIR).
 * Sirve para que Claude tome los datos del archivo del cliente y genere el dashboard.
 *
 * Seguridad: la ruta se resuelve con realpath y debe quedar DENTRO de la carpeta permitida
 * (evita leer ~/.ssh, credenciales, etc. aunque se pidan rutas con ".." o enlaces simbólicos).
 */
import { readFile, realpath, stat, readdir, writeFile, access, mkdir } from "node:fs/promises";
import { extname, isAbsolute, join, relative, sep } from "node:path";
import readXlsxFile from "read-excel-file/node";

const MAX_FILE_BYTES = 15 * 1024 * 1024;
const ALLOWED_EXT = new Set([".xlsx", ".csv", ".tsv"]);

export type Cell = string | number | boolean | null;

export interface SheetPreview {
  sheet: string;
  totalRows: number;
  columns: number;
  header: Cell[];
  rows: Cell[][];
  truncated: boolean;
}

export async function resolveInside(dataDir: string, requested: string): Promise<string> {
  const candidate = isAbsolute(requested) ? requested : join(dataDir, requested);
  let real: string;
  try {
    real = await realpath(candidate);
  } catch {
    throw new Error(`No existe el archivo "${requested}" dentro de la carpeta de datos. Usa dashboards_list_data_files para ver los disponibles.`);
  }
  const rel = relative(dataDir, real);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel) || rel.split(sep).includes("..")) {
    throw new Error("Solo se pueden leer archivos dentro de la carpeta de datos configurada (DASHBOARDS_DATA_DIR).");
  }
  return real;
}

export async function listDataFiles(dataDir: string, maxDepth = 3): Promise<Array<{ path: string; bytes: number; modified: string }>> {
  const out: Array<{ path: string; bytes: number; modified: string }> = [];
  async function walk(dir: string, depth: number): Promise<void> {
    if (depth > maxDepth || out.length >= 200) return;
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || entry.name.startsWith("~$")) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        // El historial y las credenciales no son fuentes de datos.
        if (depth === 0 && (entry.name === "historial" || entry.name === "credenciales" || entry.name === "node_modules")) continue;
        await walk(full, depth + 1);
      }
      else if (entry.isFile() && ALLOWED_EXT.has(extname(entry.name).toLowerCase())) {
        const s = await stat(full);
        out.push({ path: relative(dataDir, full).split(sep).join("/"), bytes: s.size, modified: s.mtime.toISOString() });
      }
    }
  }
  await walk(dataDir, 0);
  return out.sort((a, b) => b.modified.localeCompare(a.modified));
}

function normalizeCell(v: unknown): Cell {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  if (typeof v === "number" || typeof v === "boolean") return v;
  return String(v).slice(0, 500);
}

/** CSV/TSV con comillas; detecta ; , o tabulador. */
export function parseDelimited(text: string): Cell[][] {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const counts = { ";": (firstLine.match(/;/g) ?? []).length, ",": (firstLine.match(/,/g) ?? []).length, "\t": (firstLine.match(/\t/g) ?? []).length };
  const delim = (Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? ",") as string;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === delim) {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows
    .filter((r) => r.some((v) => v.trim() !== ""))
    .map((r) =>
      r.map((v) => {
        const t = v.trim();
        if (t === "") return null;
        const num = t.replace(/\s/g, "");
        if (/^-?\d+(?:[.,]\d+)?$/.test(num)) return Number(num.replace(",", "."));
        return t.slice(0, 500);
      })
    );
}

export async function readSpreadsheet(dataDir: string, requested: string, opts: { sheet?: string; maxRows: number }): Promise<{ file: string; sheets: string[]; previews: SheetPreview[] }> {
  const file = await resolveInside(dataDir, requested);
  const ext = extname(file).toLowerCase();
  if (!ALLOWED_EXT.has(ext)) throw new Error("Formato no soportado. Usa .xlsx, .csv o .tsv (guarda los .xls antiguos como .xlsx).");
  const s = await stat(file);
  if (s.size > MAX_FILE_BYTES) throw new Error(`El archivo pesa ${(s.size / 1024 / 1024).toFixed(1)} MB; el máximo es 15 MB.`);

  let sheets: Array<{ sheet: string; data: Cell[][] }>;
  if (ext === ".xlsx") {
    const all = await readXlsxFile(await readFile(file));
    sheets = all.map((sh) => ({ sheet: sh.sheet, data: sh.data.map((r) => r.map(normalizeCell)) }));
  } else {
    sheets = [{ sheet: "datos", data: parseDelimited(await readFile(file, "utf8")) }];
  }
  const names = sheets.map((x) => x.sheet);
  const chosen = opts.sheet ? sheets.filter((x) => x.sheet === opts.sheet) : sheets;
  if (opts.sheet && chosen.length === 0) throw new Error(`No existe la hoja "${opts.sheet}". Hojas disponibles: ${names.join(", ")}`);

  const previews = chosen.map(({ sheet, data }) => {
    const header = data[0] ?? [];
    const body = data.slice(1);
    return {
      sheet,
      totalRows: body.length,
      columns: Math.max(0, ...data.map((r) => r.length)),
      header,
      rows: body.slice(0, opts.maxRows),
      truncated: body.length > opts.maxRows
    };
  });
  return { file: relative(dataDir, file), sheets: names, previews };
}

/** Escribe un CSV (UTF-8 con BOM para Excel) dentro de la carpeta de datos sin sobrescribir archivos existentes. */
export async function writeCsvInside(dataDir: string, fileName: string, content: string, subdir?: string): Promise<string> {
  if (!/^[a-z0-9][a-z0-9-]{0,100}\.csv$/.test(fileName)) throw new Error("Nombre de archivo no válido.");
  if (subdir !== undefined) {
    if (!/^[a-z]+\/[a-z0-9][a-z0-9-]{0,63}$/.test(subdir)) throw new Error("Subcarpeta no válida.");
    await mkdir(join(dataDir, ...subdir.split("/")), { recursive: true });
    return `${subdir}/${await writeCsvInside(join(dataDir, ...subdir.split("/")), fileName, content)}`;
  }
  let name = fileName;
  for (let i = 2; i < 100; i++) {
    try {
      await access(join(dataDir, name));
      name = fileName.replace(/\.csv$/, `-${i}.csv`);
    } catch {
      break;
    }
  }
  await writeFile(join(dataDir, name), "\ufeff" + content, { flag: "wx" });
  return name;
}
