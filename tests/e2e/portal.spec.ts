import { expect, test, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { bundleFolder } from "../../apps/mcp-server/src/bundle.js";

const cards = (page: Page) => page.locator("li.card");

test.describe("catálogo", () => {
  test("muestra todos los tableros con nombre, cliente y fecha", async ({ page }) => {
    await page.goto("./");
    await expect(cards(page)).toHaveCount(7);
    const first = cards(page).first();
    await expect(first.locator(".card__title")).toHaveText("Siniestralidad por ramo");
    await expect(first.locator(".card__client")).toHaveText("Demo Alfa Seguros");
    await expect(first.locator("time")).toContainText("Actualizado el");
  });

  test("filtra por texto (sin tildes), cliente y rango de fechas, y lo refleja en la URL", async ({ page }) => {
    await page.goto("./");
    await page.getByLabel("Buscar", { exact: true }).fill("operacion");
    await expect(cards(page)).toHaveCount(1);
    await expect(page).toHaveURL(/q=operacion/);
    await page.getByLabel("Buscar", { exact: true }).fill("");
    await expect(cards(page)).toHaveCount(7);

    await page.getByLabel("Cliente", { exact: true }).selectOption("Demo Beta Logística");
    await expect(cards(page)).toHaveCount(2);

    await page.getByLabel("Desde", { exact: true }).fill("2026-12-01");
    await expect(cards(page)).toHaveCount(1);
    await expect(cards(page).first().locator(".card__title")).toHaveText("Operación de flota");

    await page.getByRole("button", { name: "Quitar filtros" }).click();
    await expect(cards(page)).toHaveCount(7);
  });

  test("muestra un estado vacío útil", async ({ page }) => {
    await page.goto("./#/?q=zzzz-no-existe");
    await expect(page.getByText("Ningún tablero coincide con esos filtros.")).toBeVisible();
    await page.getByRole("button", { name: "Ver todos los tableros" }).click();
    await expect(cards(page)).toHaveCount(7);
  });
});

test.describe("idiomas", () => {
  test("el selector ES/EN traduce el portal, las tarjetas y el contenido del dashboard", async ({ page }) => {
    await page.goto("./");
    await expect(page.locator("html")).toHaveAttribute("lang", "es");
    await page.getByRole("button", { name: "English" }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Dashboards");
    await expect(page.getByLabel("Search", { exact: true })).toBeVisible();
    await expect(cards(page).filter({ hasText: "Fleet operations" })).toHaveCount(1);
    await page.getByLabel("Search", { exact: true }).fill("fleet");
    await expect(cards(page)).toHaveCount(1);

    await cards(page).first().locator("a").click();
    await expect(page.getByRole("heading", { level: 1, name: "Fleet operations" })).toBeVisible();
    const inner = page.frameLocator("iframe.stage__frame").frameLocator("iframe");
    await expect(inner.locator(".kpi__label").first()).toHaveText("Distance driven");
    await expect(inner.locator("#seg option").nth(1)).toHaveText("North");

    // Cambiar a español dentro del visor vuelve a pintar el dashboard en español
    await page.getByRole("button", { name: "Español" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Operación de flota" })).toBeVisible();
    const inner2 = page.frameLocator("iframe.stage__frame").frameLocator("iframe");
    await expect(inner2.locator(".kpi__label").first()).toHaveText("Distancia recorrida");
  });

  test("recuerda el idioma y acepta ?lang=en en la URL", async ({ page }) => {
    await page.goto("./#/?lang=en");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Dashboards");
    await page.goto("./");
    await page.reload();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Dashboards");
  });
});

test.describe("visor aislado", () => {
  test("abre un tablero en un iframe sandbox y lo renderiza", async ({ page }) => {
    await page.goto("./");
    await cards(page).filter({ hasText: "Operación de flota" }).locator("a").click();
    await expect(page).toHaveURL(/#\/d\/operacion-de-flota$/);
    await expect(page.getByRole("heading", { level: 1, name: "Operación de flota" })).toBeVisible();
    const frame = page.locator("iframe.stage__frame");
    await expect(frame).toHaveAttribute("sandbox", "allow-scripts allow-downloads");
    const inner = page.frameLocator("iframe.stage__frame").frameLocator("iframe");
    await expect(inner.locator(".kpi")).toHaveCount(4);
    await expect(inner.locator("path.line")).toHaveCount(5);
    await expect(inner.locator(".bar")).toHaveCount(5);
    await expect(inner.locator(".panel").nth(2).locator("table.data tbody tr")).toHaveCount(5);
    // Interactividad del tablero: filtro por región
    await inner.locator("#seg").selectOption("Norte");
    await expect(inner.locator(".period")).toContainText("Norte");
    await page.getByRole("link", { name: /Todos los tableros/ }).click();
    await expect(cards(page)).toHaveCount(7);
  });

  test("una carpeta empaquetada (index.html + CSS/JS/datos) funciona en el visor aislado, incluido fetch de datos locales", async ({ page }) => {
    const folder = fileURLToPath(new URL("../fixtures/dashboard-carpeta", import.meta.url));
    const { html } = await bundleFolder(folder);
    await page.route("**/data/d/ventas-por-canal.json", (route) => route.fulfill({ json: { slug: "ventas-por-canal", html } }));
    await page.goto("./#/d/ventas-por-canal");
    const inner = page.frameLocator("iframe.stage__frame").frameLocator("iframe");
    await expect(inner.locator("#t")).toHaveText("Ventas Demo Gamma Retail");
    await expect(inner.locator("#total")).toHaveText("Total: 200");
    await expect(inner.locator("h1")).toHaveCSS("color", "rgb(14, 107, 116)");
  });

  test("slug inexistente o inválido muestra un mensaje", async ({ page }) => {
    await page.goto("./#/d/no-existe");
    await expect(page.getByText("Ese tablero no existe o fue retirado.")).toBeVisible();
    await page.goto("./#/d/..%2F..%2Fetc");
    await expect(page.getByText("Esta dirección no corresponde a ningún tablero.")).toBeVisible();
  });

  test("viewer.html abierto directamente no ejecuta nada", async ({ page }) => {
    await page.goto("./viewer.html");
    await expect(page.getByText("Este visor solo funciona dentro del portal de dashboards.")).toBeVisible();
  });
});

test.describe("seguridad", () => {
  test("un catálogo con HTML en los textos no inyecta código (XSS)", async ({ page }) => {
    let executed = false;
    await page.exposeFunction("__pwned", () => {
      executed = true;
    });
    await page.route("**/data/catalog.json", async (route) => {
      const res = await route.fetch();
      const data = await res.json();
      data.dashboards[0].title = `<img src=x onerror="window.__pwned()">`;
      data.dashboards[0].client = `<script>window.__pwned()</script>`;
      await route.fulfill({ response: res, json: data });
    });
    await page.goto("./");
    await expect(cards(page).first().locator(".card__title")).toHaveText(`<img src=x onerror="window.__pwned()">`);
    await page.waitForTimeout(300);
    expect(executed).toBe(false);
  });

  test("un dashboard malicioso no puede leer el portal, usar la red ni guardar datos", async ({ page }) => {
    const evil = `<!doctype html><html><head><title>x</title></head><body><pre id="out"></pre><p id="net">net:pending</p><script>
      const out = [];
      try { out.push("parent:" + window.parent.parent.document.title); } catch (e) { out.push("parent:blocked"); }
      try { localStorage.setItem("a", "b"); out.push("storage:open"); } catch (e) { out.push("storage:blocked"); }
      try { out.push("cookie:" + document.cookie); } catch (e) { out.push("cookie:blocked"); }
      fetch("https://example.com/").then(() => { document.getElementById("net").textContent = "net:open"; }).catch(() => { document.getElementById("net").textContent = "net:blocked"; });
      document.getElementById("out").textContent = out.join("|");
    </script></body></html>`;
    await page.route("**/data/d/operacion-de-flota.json", (route) => route.fulfill({ json: { slug: "operacion-de-flota", html: evil } }));
    await page.goto("./#/d/operacion-de-flota");
    const inner = page.frameLocator("iframe.stage__frame").frameLocator("iframe");
    await expect(inner.locator("#out")).toHaveText(/parent:blocked\|storage:blocked\|cookie:blocked/);
    await expect(inner.locator("#net")).toHaveText("net:blocked");
  });

  test("permite librerías de CDNs autorizados y bloquea otros orígenes", async ({ page }) => {
    await page.route("https://cdn.jsdelivr.net/npm/lib-prueba.js", (route) =>
      route.fulfill({ contentType: "application/javascript", body: "window.LIB_OK = true;" })
    );
    let evilRequested = false;
    await page.route("https://evil.example/**", (route) => {
      evilRequested = true;
      return route.fulfill({ contentType: "application/javascript", body: "window.EVIL = true;" });
    });
    const html = `<!doctype html><html><head><title>cdn</title>
      <script src="https://cdn.jsdelivr.net/npm/lib-prueba.js"></script>
      <script src="https://evil.example/x.js"></script></head>
      <body><p id="r"></p><script>document.getElementById("r").textContent = "lib:" + !!window.LIB_OK + "|evil:" + !!window.EVIL;</script></body></html>`;
    await page.route("**/data/d/ventas-por-canal.json", (route) => route.fulfill({ json: { slug: "ventas-por-canal", html } }));
    await page.goto("./#/d/ventas-por-canal");
    const inner = page.frameLocator("iframe.stage__frame").frameLocator("iframe");
    await expect(inner.locator("#r")).toHaveText("lib:true|evil:false");
    expect(evilRequested).toBe(false);
  });

  test("el portal declara CSP estricta y no-referrer", async ({ page }) => {
    await page.goto("./");
    const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toContain("unsafe-inline");
    await expect(page.locator('meta[name="referrer"]')).toHaveAttribute("content", "no-referrer");
  });
});
