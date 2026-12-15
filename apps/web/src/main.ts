import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/ibm-plex-sans-condensed/500.css";
import "@fontsource/ibm-plex-sans-condensed/600.css";
import "./styles.css";

import { filterDashboards, listClients, sortByUpdatedDesc, type DashboardFilter } from "@dashboards/core/catalog";
import { CatalogSchema, SITE_PATHS, SLUG_PATTERN, type Catalog, type DashboardMeta } from "@dashboards/core/schema";
import { append, clear, h, svg } from "./dom.js";
import { daysAgo, formatDate, formatDateTime, formatPlainDate, pluralize, relative, TIME_ZONE } from "./format.js";

/* ------------------------------------------------------------------ */
/* Estado y datos                                                      */
/* ------------------------------------------------------------------ */

const app = document.getElementById("app") as HTMLElement;
let catalog: Catalog | null = null;
let loadError: string | null = null;

/** Paleta categórica validada (CVD) para identificar clientes; más de 8 clientes se agrupan en gris. */
const CLIENT_SLOTS = 8;
function clientIndex(client: string, clients: string[]): number {
  const i = clients.indexOf(client);
  return i >= 0 && i < CLIENT_SLOTS ? i + 1 : 0;
}

async function loadCatalog(): Promise<void> {
  try {
    const res = await fetch(SITE_PATHS.catalog, { cache: "no-cache", credentials: "omit" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const parsed = CatalogSchema.safeParse(await res.json());
    if (!parsed.success) throw new Error("el catálogo publicado no tiene el formato esperado");
    catalog = { ...parsed.data, dashboards: sortByUpdatedDesc(parsed.data.dashboards) };
  } catch (err) {
    loadError = err instanceof Error ? err.message : String(err);
  }
}

/* ------------------------------------------------------------------ */
/* Rutas: #/  (catálogo, con filtros en la URL)  y  #/d/<slug> (visor) */
/* ------------------------------------------------------------------ */

type Route = { name: "list"; filter: DashboardFilter } | { name: "view"; slug: string } | { name: "not-found" };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseRoute(): Route {
  const hash = location.hash.replace(/^#/, "") || "/";
  const [path = "/", query = ""] = hash.split("?");
  if (path === "/" || path === "") {
    const p = new URLSearchParams(query);
    const pick = (k: string, max: number) => (p.get(k) ?? "").slice(0, max) || undefined;
    const from = pick("desde", 10);
    const to = pick("hasta", 10);
    return {
      name: "list",
      filter: {
        query: pick("q", 120),
        client: pick("cliente", 80),
        updatedFrom: from && DATE_RE.test(from) ? from : undefined,
        updatedTo: to && DATE_RE.test(to) ? to : undefined
      }
    };
  }
  const m = /^\/d\/([^/]+)$/.exec(path);
  if (m) {
    const slug = decodeURIComponent(m[1] ?? "");
    if (SLUG_PATTERN.test(slug) && slug.length <= 64) return { name: "view", slug };
  }
  return { name: "not-found" };
}

function listHash(f: DashboardFilter): string {
  const p = new URLSearchParams();
  if (f.query) p.set("q", f.query);
  if (f.client) p.set("cliente", f.client);
  if (f.updatedFrom) p.set("desde", f.updatedFrom);
  if (f.updatedTo) p.set("hasta", f.updatedTo);
  const qs = p.toString();
  return qs ? `#/?${qs}` : "#/";
}

/** Último listado visitado, para que "volver" conserve los filtros. */
let lastListHash = "#/";

function render(): void {
  const route = parseRoute();
  document.documentElement.dataset.route = route.name;
  if (route.name === "list") {
    lastListHash = listHash(route.filter);
    renderList(route.filter);
  } else if (route.name === "view") {
    void renderViewer(route.slug);
  } else {
    renderMessage("Esta dirección no corresponde a ningún tablero.", "Ver todos los tableros");
  }
}

/* ------------------------------------------------------------------ */
/* Vista: catálogo                                                     */
/* ------------------------------------------------------------------ */

let searchDebounce: number | undefined;

function renderList(filter: DashboardFilter): void {
  document.title = "Tableros";
  const all = catalog?.dashboards ?? [];
  const clients = listClients(all).map((c) => c.client);
  const results = filterDashboards(all, filter, TIME_ZONE);
  const hasFilter = Boolean(filter.query || filter.client || filter.updatedFrom || filter.updatedTo);

  const go = (next: DashboardFilter) => {
    const target = listHash(next);
    if (target !== location.hash) history.replaceState(null, "", target);
    render();
  };

  // Conserva el foco y la posición del cursor del buscador entre renders.
  const active = document.activeElement as HTMLElement | null;
  const focusId = active?.id;
  const caret = active instanceof HTMLInputElement ? active.selectionStart : null;

  clear(app);

  const header = h(
    "header",
    { className: "masthead" },
    h(
      "div",
      { className: "masthead__inner" },
      h("h1", { className: "brand" }, h("a", { className: "brand__link", href: "#/" }, h("span", { className: "brand__mark", "aria-hidden": "true" }), "Tableros")),
      h(
        "p",
        { className: "masthead__lede" },
        all.length
          ? `${pluralize(all.length, "tablero publicado", "tableros publicados")} para ${pluralize(clients.length, "cliente", "clientes")}. Última actualización ${relative(all[0]!.updatedAt)}.`
          : "Aún no hay tableros publicados."
      )
    )
  );

  const search = h("input", {
    id: "f-q",
    type: "search",
    className: "field__input",
    name: "q",
    placeholder: "Ej.: ventas, flota, nps…",
    value: filter.query ?? "",
    autocomplete: "off",
    spellcheck: "false",
    maxlength: 120
  });
  search.addEventListener("input", () => {
    window.clearTimeout(searchDebounce);
    searchDebounce = window.setTimeout(() => go({ ...filter, query: search.value.trim() || undefined }), 160);
  });

  const clientSelect = h(
    "select",
    { id: "f-client", name: "cliente", className: "field__input" },
    h("option", { value: "" }, "Todos los clientes"),
    ...clients.map((c) => h("option", { value: c, selected: c === filter.client }, c))
  );
  clientSelect.addEventListener("change", () => go({ ...filter, client: clientSelect.value || undefined }));

  const from = h("input", { id: "f-from", name: "desde", type: "date", className: "field__input", value: filter.updatedFrom ?? "", max: filter.updatedTo ?? "" });
  const to = h("input", { id: "f-to", name: "hasta", type: "date", className: "field__input", value: filter.updatedTo ?? "", min: filter.updatedFrom ?? "" });
  from.addEventListener("change", () => go({ ...filter, updatedFrom: from.value || undefined }));
  to.addEventListener("change", () => go({ ...filter, updatedTo: to.value || undefined }));

  const presets: Array<{ label: string; days: number | null }> = [
    { label: "7 días", days: 7 },
    { label: "30 días", days: 30 },
    { label: "90 días", days: 90 },
    { label: "Cualquier fecha", days: null }
  ];
  const presetRow = h(
    "div",
    { className: "presets", role: "group", "aria-label": "Rango rápido de actualización" },
    ...presets.map((p) => {
      const pressed = p.days === null ? !filter.updatedFrom && !filter.updatedTo : filter.updatedFrom === daysAgo(p.days) && !filter.updatedTo;
      return h(
        "button",
        {
          type: "button",
          className: "chip",
          "aria-pressed": pressed ? "true" : "false",
          onclick: () => go({ ...filter, updatedFrom: p.days === null ? undefined : daysAgo(p.days), updatedTo: undefined })
        },
        p.label
      );
    })
  );

  const filters = h(
    "section",
    { className: "filters", "aria-label": "Filtros" },
    h("div", { className: "field field--grow" }, h("label", { className: "field__label", for: "f-q" }, "Buscar"), search),
    h("div", { className: "field" }, h("label", { className: "field__label", for: "f-client" }, "Cliente"), clientSelect),
    h(
      "fieldset",
      { className: "field field--range" },
      h("legend", { className: "field__label" }, "Actualizado entre"),
      h("div", { className: "range" }, h("label", { className: "sr-only", for: "f-from" }, "Desde"), from, h("span", { className: "range__sep", "aria-hidden": "true" }, "y"), h("label", { className: "sr-only", for: "f-to" }, "Hasta"), to)
    ),
    presetRow
  );

  const summary = h(
    "div",
    { className: "summary" },
    h("p", { className: "summary__count", role: "status" }, hasFilter ? `${pluralize(results.length, "tablero coincide", "tableros coinciden")} con los filtros` : `${pluralize(results.length, "tablero", "tableros")}, del más reciente al más antiguo`),
    hasFilter ? h("button", { type: "button", className: "link-button", onclick: () => go({}) }, "Quitar filtros") : null
  );

  const main = h("main", { id: "main", className: "page" }, filters, all.length ? timeline(all, results, filter, clients) : null, summary);

  if (loadError) {
    append(main, h("div", { className: "notice notice--error", role: "alert" }, h("strong", {}, "No se pudo cargar el catálogo. "), `Detalle: ${loadError}. Recarga la página en unos segundos.`));
  } else if (results.length === 0) {
    append(
      main,
      h(
        "div",
        { className: "empty" },
        h("p", { className: "empty__title" }, all.length ? "Ningún tablero coincide con esos filtros." : "Todavía no hay tableros."),
        h("p", {}, all.length ? "Prueba con otro texto, otro cliente o un rango de fechas más amplio." : "Publica el primero desde Claude Desktop con el conector de tableros."),
        all.length ? h("button", { type: "button", className: "button", onclick: () => go({}) }, "Ver todos los tableros") : null
      )
    );
  } else {
    append(main, h("ul", { className: "grid", "aria-label": "Tableros" }, ...results.map((d) => card(d, clients))));
  }

  append(app, header, main, footer());

  if (focusId) {
    const el = document.getElementById(focusId);
    if (el instanceof HTMLElement) {
      el.focus({ preventScroll: true });
      if (el instanceof HTMLInputElement && caret !== null && el.type === "search") el.setSelectionRange(caret, caret);
    }
  }
}

function card(d: DashboardMeta, clients: string[]): HTMLLIElement {
  const fresh = Date.now() - new Date(d.updatedAt).getTime() < 7 * 86_400_000;
  return h(
    "li",
    { className: "card", "data-client": String(clientIndex(d.client, clients)) },
    h(
      "a",
      { className: "card__link", href: `#/d/${d.slug}`, "aria-describedby": `upd-${d.slug}` },
      h("span", { className: "card__client", translate: "no" }, d.client),
      h("h2", { className: "card__title" }, d.title),
      d.description ? h("span", { className: "card__desc" }, d.description) : null
    ),
    d.tags.length ? h("ul", { className: "tags", "aria-label": "Etiquetas" }, ...d.tags.map((t) => h("li", { className: "tag" }, t))) : null,
    h(
      "p",
      { className: "card__meta", id: `upd-${d.slug}` },
      h("time", { datetime: d.updatedAt, title: formatDateTime(d.updatedAt) }, `Actualizado el ${formatDate(d.updatedAt)}`),
      h("span", { className: fresh ? "card__age card__age--fresh" : "card__age" }, relative(d.updatedAt))
    )
  );
}

/**
 * Línea de tiempo de actualizaciones: cada punto es un tablero (color = cliente). El rango
 * filtrado aparece sombreado. Es la vista rápida de "qué tan al día" está el portal.
 */
function timeline(all: DashboardMeta[], visible: DashboardMeta[], filter: DashboardFilter, clients: string[]): HTMLElement {
  const W = 1000;
  const H = 84;
  const padX = 12;
  const today = new Date();
  const times = all.map((d) => new Date(d.updatedAt).getTime());
  const minT = Math.min(...times, today.getTime() - 90 * 86_400_000);
  const maxT = today.getTime() + 2 * 86_400_000;
  const x = (t: number) => padX + ((t - minT) / (maxT - minT)) * (W - 2 * padX);
  const visibleSet = new Set(visible.map((d) => d.slug));

  const root = svg("svg", { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "none", role: "img", "aria-label": "Fechas de actualización de los tableros" });
  root.setAttribute("class", "timeline__svg");

  // Rango seleccionado
  if (filter.updatedFrom || filter.updatedTo) {
    const a = filter.updatedFrom ? new Date(`${filter.updatedFrom}T00:00:00`).getTime() : minT;
    const b = filter.updatedTo ? new Date(`${filter.updatedTo}T23:59:59`).getTime() : maxT;
    const x0 = Math.max(padX, x(a));
    const x1 = Math.min(W - padX, x(b));
    if (x1 > x0) root.appendChild(svg("rect", { x: x0, y: 6, width: x1 - x0, height: H - 26, rx: 4, class: "timeline__range" }));
  }

  // Eje: línea base y meses
  root.appendChild(svg("line", { x1: padX, x2: W - padX, y1: H - 20, y2: H - 20, class: "timeline__axis" }));
  const cursor = new Date(minT);
  cursor.setDate(1);
  cursor.setHours(0, 0, 0, 0);
  const monthFmt = new Intl.DateTimeFormat("es", { month: "short", year: "numeric" });
  const labels: Node[] = [];
  while (cursor.getTime() <= maxT) {
    const t = cursor.getTime();
    if (t >= minT) {
      root.appendChild(svg("line", { x1: x(t), x2: x(t), y1: H - 24, y2: H - 16, class: "timeline__tick" }));
      labels.push(h("span", { className: "timeline__label", style: `left:${(x(t) / W) * 100}%` }, monthFmt.format(cursor)));
    }
    cursor.setMonth(cursor.getMonth() + 1);
  }
  // Hoy
  root.appendChild(svg("line", { x1: x(today.getTime()), x2: x(today.getTime()), y1: 4, y2: H - 20, class: "timeline__today" }));

  // Puntos: se apilan cuando quedan a menos de ~1,6 % del ancho de otro punto (mismo día o días cercanos).
  const placed: Array<{ cx: number; stack: number }> = [];
  const dots: Node[] = [];
  for (const d of [...all].reverse()) {
    const cx = (x(new Date(d.updatedAt).getTime()) / W) * 100;
    const near = placed.filter((p) => Math.abs(p.cx - cx) < 1.6);
    const stack = near.length ? Math.max(...near.map((p) => p.stack)) + 1 : 0;
    placed.push({ cx, stack });
    const dim = !visibleSet.has(d.slug);
    dots.push(
      h(
        "a",
        {
          className: dim ? "timeline__dot is-dim" : "timeline__dot",
          href: `#/d/${d.slug}`,
          style: `left:${cx}%;bottom:${24 + stack * 14}px`,
          "data-client": String(clientIndex(d.client, clients)),
          "aria-label": `${d.title}, ${d.client}, actualizado el ${formatDate(d.updatedAt)}`
        },
        h("span", { className: "timeline__tip", role: "tooltip" }, h("strong", {}, d.title), h("span", {}, `${d.client}`), h("span", {}, formatDate(d.updatedAt)))
      )
    );
  }

  return h(
    "section",
    { className: "timeline", "aria-label": "Línea de tiempo de actualizaciones" },
    h("div", { className: "timeline__plot" }, root, ...dots, h("div", { className: "timeline__labels", "aria-hidden": "true" }, ...labels)),
    h(
      "ul",
      { className: "legend", "aria-label": "Clientes" },
      ...clients.map((c) => h("li", { className: "legend__item", "data-client": String(clientIndex(c, clients)) }, c))
    )
  );
}

/* ------------------------------------------------------------------ */
/* Vista: visor aislado                                                */
/* ------------------------------------------------------------------ */

let viewerToken = 0;

async function renderViewer(slug: string): Promise<void> {
  const token = ++viewerToken;
  const meta = catalog?.dashboards.find((d) => d.slug === slug);
  if (!meta) {
    renderMessage(loadError ? `No se pudo cargar el catálogo (${loadError}).` : "Ese tablero no existe o fue retirado.", "Ver todos los tableros");
    return;
  }
  document.title = `${meta.title} · Tableros`;
  clear(app);

  const stage = h("div", { className: "stage", "aria-busy": "true" }, h("p", { className: "stage__loading" }, "Cargando tablero…"));
  const fullBtn = h("button", { type: "button", className: "button button--quiet", onclick: () => void stage.requestFullscreen?.() }, "Pantalla completa");

  const bar = h(
    "header",
    { className: "viewbar" },
    h("a", { className: "viewbar__back", href: lastListHash }, h("span", { "aria-hidden": "true" }, "‹ "), "Todos los tableros"),
    h(
      "div",
      { className: "viewbar__titles" },
      h("h1", { className: "viewbar__title" }, meta.title),
      h(
        "p",
        { className: "viewbar__meta" },
        h("span", {}, meta.client),
        h("time", { datetime: meta.updatedAt }, `Actualizado el ${formatDateTime(meta.updatedAt)}`),
        meta.dataAsOf ? h("span", {}, `Datos al ${formatPlainDate(meta.dataAsOf)}`) : null
      )
    ),
    h("div", { className: "viewbar__actions" }, fullBtn)
  );
  append(app, bar, h("main", { id: "main", className: "viewer" }, stage));

  let html: string;
  try {
    const res = await fetch(SITE_PATHS.dashboard(slug), { cache: "no-cache", credentials: "omit" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as { slug?: unknown; html?: unknown };
    if (body.slug !== slug || typeof body.html !== "string") throw new Error("contenido inválido");
    html = body.html;
  } catch (err) {
    if (token !== viewerToken) return;
    clear(stage);
    append(stage, h("div", { className: "notice notice--error", role: "alert" }, `No se pudo cargar el tablero (${err instanceof Error ? err.message : "error"}). Vuelve a intentarlo en unos segundos.`));
    return;
  }
  if (token !== viewerToken) return;

  // El dashboard corre en un origen opaco: sin acceso al portal, cookies, almacenamiento ni red.
  const frame = h("iframe", {
    className: "stage__frame",
    src: "viewer.html",
    sandbox: "allow-scripts allow-downloads",
    referrerpolicy: "no-referrer",
    title: `Tablero: ${meta.title}`,
    loading: "eager"
  });
  const onMessage = (ev: MessageEvent) => {
    if (ev.source !== frame.contentWindow) return;
    const data = ev.data as { type?: unknown } | null;
    if (data?.type === "viewer-ready") {
      frame.contentWindow?.postMessage({ type: "render", html, title: meta.title }, "*");
    } else if (data?.type === "viewer-rendered") {
      stage.setAttribute("aria-busy", "false");
      stage.querySelector(".stage__loading")?.remove();
    }
  };
  window.addEventListener("message", onMessage);
  window.addEventListener("hashchange", () => window.removeEventListener("message", onMessage), { once: true });
  append(stage, frame);
}

/* ------------------------------------------------------------------ */

function renderMessage(text: string, cta: string): void {
  clear(app);
  append(
    app,
    h(
      "main",
      { id: "main", className: "page page--message" },
      h("div", { className: "empty" }, h("p", { className: "empty__title" }, text), h("a", { className: "button", href: "#/" }, cta))
    ),
    footer()
  );
}

function footer(): HTMLElement {
  const updated = catalog ? `Catálogo actualizado el ${formatDateTime(catalog.updatedAt)}.` : "";
  return h(
    "footer",
    { className: "site-footer" },
    h("p", {}, `${updated} Los tableros se publican y actualizan desde Claude Desktop.`)
  );
}

/* ------------------------------------------------------------------ */

// Defensa básica contra clickjacking (GitHub Pages no permite la cabecera frame-ancestors).
if (window.top !== window.self) {
  document.body.textContent = "Este portal no se puede mostrar dentro de otro sitio.";
} else {
  window.addEventListener("hashchange", render);
  app.textContent = "Cargando…";
  void loadCatalog().then(render);
}
