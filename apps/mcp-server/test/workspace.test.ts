import { describe, expect, it } from "vitest";
import { mkdtemp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { adoptAsPublished, archivePublished, ensureLayout, findFolder, listLocalFolders, writeCredentialFile, writeIndexHtml } from "../src/localfs.js";

async function work() {
  const dir = await mkdtemp(join(tmpdir(), "trabajo-"));
  await ensureLayout(dir);
  return dir;
}

describe("carpeta de trabajo organizada", () => {
  it("crea la estructura y el LEEME sin pisar nada", async () => {
    const dir = await work();
    expect((await readdir(dir)).sort()).toEqual(["LEEME-carpetas.md", "borradores", "dashboards", "fuentes", "historial"]);
    await writeFile(join(dir, "LEEME-carpetas.md"), "mío");
    await ensureLayout(dir);
    expect(await readFile(join(dir, "LEEME-carpetas.md"), "utf8")).toBe("mío");
  });

  it("publicar mueve el borrador a dashboards/<slug>; actualizar archiva la versión anterior", async () => {
    const dir = await work();
    await writeIndexHtml(dir, "drafts", "ventas", "<title>v1</title>", false);
    expect(await findFolder(dir, "ventas")).toBe("borradores/ventas");
    const first = await adoptAsPublished(dir, "borradores/ventas", "ventas-por-canal");
    expect(first).toEqual({ folder: "dashboards/ventas-por-canal", archived: null });
    expect(existsSync(join(dir, "borradores", "ventas"))).toBe(false);

    await writeIndexHtml(dir, "drafts", "ventas-v2", "<title>v2</title>", false);
    const second = await adoptAsPublished(dir, "borradores/ventas-v2", "ventas-por-canal");
    expect(second.archived).toMatch(/^historial\/ventas-por-canal\/\d{4}-\d{2}-\d{2}_\d{6}$/);
    expect(await readFile(join(dir, "dashboards", "ventas-por-canal", "index.html"), "utf8")).toBe("<title>v2</title>");
    expect(await readFile(join(dir, ...second.archived!.split("/"), "index.html"), "utf8")).toBe("<title>v1</title>");

    // Publicar desde la propia carpeta publicada no mueve nada.
    expect(await adoptAsPublished(dir, "dashboards/ventas-por-canal", "ventas-por-canal")).toEqual({ folder: "dashboards/ventas-por-canal", archived: null });

    const list = await listLocalFolders(dir);
    expect(list.map((f) => [f.status, f.folder, f.slug])).toEqual([["publicado", "dashboards/ventas-por-canal", "ventas-por-canal"]]);
  });

  it("al eliminar, la carpeta va al historial; nunca se borra", async () => {
    const dir = await work();
    await writeIndexHtml(dir, "published", "flota", "<title>f</title>", false);
    const archived = await archivePublished(dir, "flota", "-eliminado");
    expect(archived).toMatch(/^historial\/flota\/.*-eliminado$/);
    expect(existsSync(join(dir, "dashboards", "flota"))).toBe(false);
    expect(await archivePublished(dir, "flota")).toBeNull();
  });

  it("exportar con overwrite archiva la copia local; rechaza rutas peligrosas y nombres ambiguos", async () => {
    const dir = await work();
    await writeIndexHtml(dir, "published", "nps", "<title>1</title>", false);
    await expect(writeIndexHtml(dir, "published", "nps", "<title>2</title>", false)).rejects.toThrow(/historial/);
    const w = await writeIndexHtml(dir, "published", "nps", "<title>2</title>", true);
    expect(w.archived).toMatch(/^historial\/nps\//);
    await expect(findFolder(dir, "../etc")).rejects.toThrow(/no válido/);
    await expect(findFolder(dir, "no-existe")).rejects.toThrow(/No encontré/);
    await writeIndexHtml(dir, "drafts", "nps", "<title>borrador</title>", false);
    await expect(findFolder(dir, "nps")).rejects.toThrow(/varias carpetas/);
    expect(await findFolder(dir, "borradores/nps")).toBe("borradores/nps");
  });

  it("no lista el historial ni las fuentes como dashboards y escribe credenciales sin sobrescribir", async () => {
    const dir = await work();
    await mkdir(join(dir, "historial", "x", "2026"), { recursive: true });
    await writeFile(join(dir, "historial", "x", "2026", "index.html"), "<title>viejo</title>");
    await mkdir(join(dir, "mi-dashboard"));
    await writeFile(join(dir, "mi-dashboard", "index.html"), "<title>suelto</title>");
    expect((await listLocalFolders(dir)).map((f) => `${f.status}:${f.folder}`)).toEqual(["otro:mi-dashboard"]);
    expect(await writeCredentialFile(dir, "ana", "{}")).toBe("credenciales/ana.json");
    expect(await writeCredentialFile(dir, "ana", "{}")).toBe("credenciales/ana-2.json");
    await expect(writeCredentialFile(dir, "../x", "{}")).rejects.toThrow(/no válido/);
  });
});
