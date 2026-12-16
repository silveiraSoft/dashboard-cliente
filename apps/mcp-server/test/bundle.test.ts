import { describe, expect, it } from "vitest";
import { cp, mkdtemp, mkdir, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { validateDashboardHtml } from "@dashboards/core";
import { bundleFolder, resolveFolder } from "../src/bundle.js";
import { listLocalFolders, writeIndexHtml } from "../src/localfs.js";

const FIXTURE = fileURLToPath(new URL("../../../tests/fixtures/dashboard-carpeta", import.meta.url));

async function workDirWithFixture() {
  const work = await mkdtemp(join(tmpdir(), "trabajo-"));
  await cp(FIXTURE, join(work, "ventas-gamma"), { recursive: true });
  return work;
}

describe("empaquetado de carpetas", () => {
  it("incrusta CSS, JS, imágenes y datos leídos con fetch, y el resultado pasa la validación", async () => {
    const work = await workDirWithFixture();
    const b = await bundleFolder(await resolveFolder(work, "ventas-gamma"));
    expect(b.entry).toBe("index.html");
    expect(b.inlined.styles).toEqual(["estilos.css"]);
    expect(b.inlined.scripts).toEqual(["app.js"]);
    expect(b.inlined.dataFiles.sort()).toEqual(["data/detalle.csv", "data/ventas.json"]);
    expect(b.unused).toEqual(["notas.txt"]);
    expect(b.html).not.toMatch(/href="estilos\.css"|src="app\.js"|src="img\//);
    expect(b.html).toContain("data:image/svg+xml;base64,");
    expect(b.html).toContain('id="dashboard-files"');
    const v = validateDashboardHtml(b.html);
    expect(v.errors).toEqual([]);
  });

  it("no permite salir de la carpeta de trabajo ni seguir enlaces externos", async () => {
    const work = await workDirWithFixture();
    const outside = await mkdtemp(join(tmpdir(), "fuera-"));
    await writeFile(join(outside, "index.html"), "<title>x</title>");
    await symlink(outside, join(work, "enlace"));
    await expect(resolveFolder(work, "../" + outside.split("/").pop())).rejects.toThrow();
    await expect(resolveFolder(work, "enlace")).rejects.toThrow(/carpeta de trabajo/);
    // Una referencia con ../ dentro del index.html no se resuelve fuera de la carpeta
    await mkdir(join(work, "escapa"));
    await writeFile(join(work, "escapa", "index.html"), `<title>x</title><link rel="stylesheet" href="../ventas-gamma/estilos.css">`);
    const b = await bundleFolder(await resolveFolder(work, "escapa"));
    expect(b.html).not.toContain("#0e6b74");
    expect(b.warnings.join(" ")).toMatch(/No se encontró/);
  });

  it("explica qué hacer con módulos que importan archivos locales y con carpetas sin index.html", async () => {
    const work = await mkdtemp(join(tmpdir(), "trabajo-"));
    await mkdir(join(work, "mod"));
    await writeFile(join(work, "mod", "index.html"), `<title>x</title><script type="module" src="main.js"></script>`);
    await writeFile(join(work, "mod", "main.js"), `import { a } from "./util.js";\nconsole.log(a);`);
    await expect(bundleFolder(await resolveFolder(work, "mod"))).rejects.toThrow(/un solo archivo JS/);
    await mkdir(join(work, "vacia"));
    await expect(bundleFolder(await resolveFolder(work, "vacia"))).rejects.toThrow(/index.html/);
  });

  it("no cierra el <script> si el JS contiene </script>", async () => {
    const work = await mkdtemp(join(tmpdir(), "trabajo-"));
    await mkdir(join(work, "x"));
    await writeFile(join(work, "x", "index.html"), `<title>x</title><script src="a.js"></script><p id="fin">ok</p>`);
    await writeFile(join(work, "x", "a.js"), `var s = "</script><img src=x onerror=alert(1)>";`);
    const b = await bundleFolder(await resolveFolder(work, "x"));
    expect(b.html).toContain("<\\/script>");
    expect(validateDashboardHtml(b.html).ok).toBe(true);
  });

  it("guarda borradores y lista carpetas sin sobrescribir por defecto", async () => {
    const work = await workDirWithFixture();
    expect((await writeIndexHtml(work, "drafts", "nuevo-tablero", "<title>a</title>", false)).file).toBe("borradores/nuevo-tablero/index.html");
    await expect(writeIndexHtml(work, "drafts", "nuevo-tablero", "<title>b</title>", false)).rejects.toThrow(/overwrite/);
    await expect(writeIndexHtml(work, "drafts", "../fuera", "<title>b</title>", false)).rejects.toThrow(/no válido/);
    const folders = (await listLocalFolders(work)).map((f) => `${f.status}:${f.folder}`).sort();
    expect(folders).toEqual(["borrador:borradores/nuevo-tablero", "otro:ventas-gamma"]);
  });
});
