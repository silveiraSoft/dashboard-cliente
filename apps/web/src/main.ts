import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "@fontsource/ibm-plex-sans-condensed/500.css";
import "@fontsource/ibm-plex-sans-condensed/600.css";
import "./styles.css";

import { filterDashboards, listClients, sortByUpdatedDesc, type DashboardFilter } from "@dashboards/core/catalog";
import { CatalogSchema, LANGS, SITE_PATHS, SLUG_PATTERN, localizedMeta, type Catalog, type DashboardMeta, type Lang } from "@dashboards/core/schema";
import { append, clear, h, svg } from "./dom.js";
import { daysAgo, formatDate, formatDateTime, formatPlainDate, monthLabel, relative, TIME_ZONE } from "./format.js";
import { getLang, isLang, LANG_NAMES, setLang, t } from "./i18n.js";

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
    if (!parsed.success) throw new Error("invalid catalog format");
    catalog = { ...parsed.data, dashboards: sortByUpdatedDesc(parsed.data.dashboards) };
  } catch (err) {
    loadError = err instanceof Error ? err.message : String(err);
  }
}

const loc = (d: DashboardMeta) => localizedMeta(d, getLang());

/* ------------------------------------------------------------------ */
/* Rutas: #/  (catálogo, con filtros en la URL)  y  #/d/<slug> (visor) */
/* ------------------------------------------------------------------ */

type Route = { name: "list"; filter: DashboardFilter } | { name: "view"; slug: string } | { name: "not-found" };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseRoute(): Route {
  const hash = location.hash.replace(/^#/, "") || "/";
  const [path = "/", query = ""] = hash.split("?");
  const p = new URLSearchParams(query);
  // ?lang=en en la URL fija el idioma (útil para compartir enlaces).
  const urlLang = p.get("lang");
  if (isLang(urlLang) && urlLang !== getLang()) setLang(urlLang);
  if (path === "/" || path === "") {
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
  document.documentElement.lang = getLang();
  const skip = document.querySelector(".skip-link");
  if (skip) skip.textContent = t().skip;
  if (route.name === "list") {
    lastListHash = listHash(route.filter);
    renderList(route.filter);
  } else if (route.name === "view") {
    void renderViewer(route.slug);
  } else {
    renderMessage(t().badRoute, t().seeAll);
  }
}

/** Selector de idioma ES / EN (botones con aria-pressed). */
function langSwitch(): HTMLElement {
  return h(
    "div",
    { className: "lang", role: "group", "aria-label": t().langLabel },
    ...LANGS.map((l: Lang) =>
      h(
        "button",
        {
          type: "button",
          className: "lang__btn",
          lang: l,
          "aria-pressed": l === getLang() ? "true" : "false",
          title: LANG_NAMES[l].long,
          onclick: () => {
            if (l === getLang()) return;
            setLang(l);
            // Quita ?lang= de la URL para que no fuerce el idioma anterior.
            if (/[?&]lang=/.test(location.hash)) history.replaceState(null, "", location.hash.replace(/([?&])lang=[^&]*&?/, "$1").replace(/[?&]$/, ""));
            render();
            document.querySelector<HTMLButtonElement>(`.lang__btn[lang="${l}"]`)?.focus();
          }
        },
        h("span", { "aria-hidden": "true" }, LANG_NAMES[l].short),
        h("span", { className: "sr-only" }, LANG_NAMES[l].long)
      )
    )
  );
}

/* ------------------------------------------------------------------ */
/* Vista: catálogo                                                     */
/* ------------------------------------------------------------------ */

let searchDebounce: number | undefined;

function renderList(filter: DashboardFilter): void {
  const T = t();
  document.title = T.htmlTitle;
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
      h("h1", { className: "brand" }, h("a", { className: "brand__link", href: "#/" }, h("span", { className: "brand__mark", "aria-hidden": "true" }), T.brand)),
      h("p", { className: "masthead__lede" }, all.length ? T.ledeSome(all.length, clients.length, relative(all[0]!.updatedAt)) : T.ledeNone),
      langSwitch()
    )
  );

  const search = h("input", {
    id: "f-q",
    name: "q",
    type: "search",
    className: "field__input",
    placeholder: T.searchPlaceholder,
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
    h("option", { value: "" }, T.allClients),
    ...clients.map((c) => h("option", { value: c, selected: c === filter.client, translate: "no" }, c))
  );
  clientSelect.addEventListener("change", () => go({ ...filter, client: clientSelect.value || undefined }));

  const from = h("input", { id: "f-from", name: "desde", type: "date", className: "field__input", value: filter.updatedFrom ?? "", max: filter.updatedTo ?? "" });
  const to = h("input", { id: "f-to", name: "hasta", type: "date", className: "field__input", value: filter.updatedTo ?? "", min: filter.updatedFrom ?? "" });
  from.addEventListener("change", () => go({ ...filter, updatedFrom: from.value || undefined }));
  to.addEventListener("change", () => go({ ...filter, updatedTo: to.value || undefined }));

  const presets: Array<{ label: string; days: number | null }> = [
    { label: T.days(7), days: 7 },
    { label: T.days(30), days: 30 },
    { label: T.days(90), days: 90 },
    { label: T.anyDate, days: null }
  ];
  const presetRow = h(
    "div",
    { className: "presets", role: "group", "aria-label": T.quickRange },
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
    { className: "filters", "aria-label": T.filters },
    h("div", { className: "field field--grow" }, h("label", { className: "field__label", for: "f-q" }, T.search), search),
    h("div", { className: "field" }, h("label", { className: "field__label", for: "f-client" }, T.client), clientSelect),
    h(
      "fieldset",
      { className: "field field--range" },
      h("legend", { className: "field__label" }, T.updatedBetween),
      h(
        "div",
        { className: "range" },
        h("label", { className: "sr-only", for: "f-from" }, T.from),
        from,
        h("span", { className: "range__sep", "aria-hidden": "true" }, T.and),
        h("label", { className: "sr-only", for: "f-to" }, T.to),
        to
      )
    ),
    presetRow
  );

  const summary = h(
    "div",
    { className: "summary" },
    h("p", { className: "summary__count", role: "status" }, hasFilter ? T.countFiltered(results.length) : T.countAll(results.length)),
    hasFilter ? h("button", { type: "button", className: "link-button", onclick: () => go({}) }, T.clearFilters) : null
  );

  const main = h("main", { id: "main", className: "page" }, filters, all.length ? timeline(all, results, filter, clients) : null, summary);

  if (loadError) {
    append(main, h("div", { className: "notice notice--error", role: "alert" }, h("strong", {}, T.loadError), T.loadErrorDetail(loadError)));
  } else if (results.length === 0) {
    append(
      main,
      h(
        "div",
        { className: "empty" },
        h("p", { className: "empty__title" }, all.length ? T.emptyFilteredTitle : T.emptyTitle),
        h("p", {}, all.length ? T.emptyFilteredHint : T.emptyHint),
        all.length ? h("button", { type: "button", className: "button", onclick: () => go({}) }, T.seeAll) : null
      )
    );
  } else {
    append(main, h("ul", { className: "grid", "aria-label": T.dashboards }, ...results.map((d) => card(d, clients))));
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
  const T = t();
  const fresh = Date.now() - new Date(d.updatedAt).getTime() < 7 * 86_400_000;
  const l = loc(d);
  return h(
    "li",
    { className: "card", "data-client": String(clientIndex(d.client, clients)) },
    h(
      "a",
      { className: "card__link", href: `#/d/${d.slug}`, "aria-describedby": `upd-${d.slug}` },
      h("span", { className: "card__client", translate: "no" }, d.client),
      h("h2", { className: "card__title", lang: l.translated ? getLang() : d.lang }, l.title),
      l.description ? h("span", { className: "card__desc", lang: l.translated ? getLang() : d.lang }, l.description) : null,
      l.translated ? null : h("span", { className: "card__note" }, T.notTranslated)
    ),
    d.tags.length ? h("ul", { className: "tags", "aria-label": T.tags }, ...d.tags.map((tag) => h("li", { className: "tag" }, tag))) : null,
    h(
      "p",
      { className: "card__meta", id: `upd-${d.slug}` },
      h("time", { datetime: d.updatedAt, title: formatDateTime(d.updatedAt) }, T.updatedOn(formatDate(d.updatedAt))),
      h("span", { className: fresh ? "card__age card__age--fresh" : "card__age" }, relative(d.updatedAt))
    )
  );
}

/**
 * Línea de tiempo de actualizaciones: cada punto es un tablero (color = cliente). El rango
 * filtrado aparece sombreado. Es la vista rápida de "qué tan al día" está el portal.
 */
function timeline(all: DashboardMeta[], visible: DashboardMeta[], filter: DashboardFilter, clients: string[]): HTMLElement {
  const T = t();
  const W = 1000;
  const H = 84;
  const padX = 12;
  const today = new Date();
  const times = all.map((d) => new Date(d.updatedAt).getTime());
  const minT = Math.min(...times, today.getTime() - 90 * 86_400_000);
  const maxT = today.getTime() + 2 * 86_400_000;
  const x = (tm: number) => padX + ((tm - minT) / (maxT - minT)) * (W - 2 * padX);
  const visibleSet = new Set(visible.map((d) => d.slug));

  const root = svg("svg", { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "none", role: "img", "aria-label": T.timelineImg });
  root.setAttribute("class", "timeline__svg");

  if (filter.updatedFrom || filter.updatedTo) {
    const a = filter.updatedFrom ? new Date(`${filter.updatedFrom}T00:00:00`).getTime() : minT;
    const b = filter.updatedTo ? new Date(`${filter.updatedTo}T23:59:59`).getTime() : maxT;
    const x0 = Math.max(padX, x(a));
    const x1 = Math.min(W - padX, x(b));
    if (x1 > x0) root.appendChild(svg("rect", { x: x0, y: 6, width: x1 - x0, height: H - 26, rx: 4, class: "timeline__range" }));
  }

  root.appendChild(svg("line", { x1: padX, x2: W - padX, y1: H - 20, y2: H - 20, class: "timeline__axis" }));
  const cursor = new Date(minT);
  cursor.setDate(1);
  cursor.setHours(0, 0, 0, 0);
  const labels: Node[] = [];
  while (cursor.getTime() <= maxT) {
    const tm = cursor.getTime();
    if (tm >= minT) {
      root.appendChild(svg("line", { x1: x(tm), x2: x(tm), y1: H - 24, y2: H - 16, class: "timeline__tick" }));
      labels.push(h("span", { className: "timeline__label", style: `left:${(x(tm) / W) * 100}%` }, monthLabel(cursor)));
    }
    cursor.setMonth(cursor.getMonth() + 1);
  }
  root.appendChild(svg("line", { x1: x(today.getTime()), x2: x(today.getTime()), y1: 4, y2: H - 20, class: "timeline__today" }));

  // Puntos: se apilan cuando quedan a menos de ~1,6 % del ancho de otro punto.
  const placed: Array<{ cx: number; stack: number }> = [];
  const dots: Node[] = [];
  for (const d of [...all].reverse()) {
    const cx = (x(new Date(d.updatedAt).getTime()) / W) * 100;
    const near = placed.filter((p) => Math.abs(p.cx - cx) < 1.6);
    const stack = near.length ? Math.max(...near.map((p) => p.stack)) + 1 : 0;
    placed.push({ cx, stack });
    const dim = !visibleSet.has(d.slug);
    const title = loc(d).title;
    dots.push(
      h(
        "a",
        {
          className: dim ? "timeline__dot is-dim" : "timeline__dot",
          href: `#/d/${d.slug}`,
          style: `left:${cx}%;bottom:${24 + stack * 14}px`,
          "data-client": String(clientIndex(d.client, clients)),
          "aria-label": T.dotAria(title, d.client, formatDate(d.updatedAt))
        },
        h("span", { className: "timeline__tip", role: "tooltip" }, h("strong", {}, title), h("span", {}, d.client), h("span", {}, formatDate(d.updatedAt)))
      )
    );
  }

  return h(
    "section",
    { className: "timeline", "aria-label": T.timelineAria },
    h("div", { className: "timeline__plot" }, root, ...dots, h("div", { className: "timeline__labels", "aria-hidden": "true" }, ...labels)),
    h("ul", { className: "legend", "aria-label": T.clients }, ...clients.map((c) => h("li", { className: "legend__item", "data-client": String(clientIndex(c, clients)) }, c)))
  );
}

/* ------------------------------------------------------------------ */
/* Vista: visor aislado                                                */
/* ------------------------------------------------------------------ */

let viewerToken = 0;
let viewerCleanup: (() => void) | null = null;

async function renderViewer(slug: string): Promise<void> {
  const T = t();
  const token = ++viewerToken;
  viewerCleanup?.();
  viewerCleanup = null;
  const meta = catalog?.dashboards.find((d) => d.slug === slug);
  if (!meta) {
    renderMessage(loadError ? T.catalogError(loadError) : T.notFound, T.seeAll);
    return;
  }
  const l = loc(meta);
  const lang = getLang();
  document.title = `${l.title} · ${T.htmlTitle}`;
  clear(app);

  const stage = h("div", { className: "stage", "aria-busy": "true" }, h("p", { className: "stage__loading" }, T.loadingBoard));
  const fullBtn = h("button", { type: "button", className: "button button--quiet", onclick: () => void stage.requestFullscreen?.() }, T.fullscreen);

  const bar = h(
    "header",
    { className: "viewbar" },
    h("a", { className: "viewbar__back", href: lastListHash }, h("span", { "aria-hidden": "true" }, "‹ "), T.back),
    h(
      "div",
      { className: "viewbar__titles" },
      h("h1", { className: "viewbar__title", lang: l.translated ? lang : meta.lang }, l.title),
      h(
        "p",
        { className: "viewbar__meta" },
        h("span", { translate: "no" }, meta.client),
        h("time", { datetime: meta.updatedAt }, T.updatedOn(formatDateTime(meta.updatedAt))),
        meta.dataAsOf ? h("span", {}, T.dataAsOf(formatPlainDate(meta.dataAsOf))) : null
      )
    ),
    h("div", { className: "viewbar__actions" }, langSwitch(), fullBtn)
  );
  append(app, bar, h("main", { id: "main", className: "viewer" }, stage));

  let html: string;
  try {
    const res = await fetch(SITE_PATHS.dashboard(slug), { cache: "no-cache", credentials: "omit" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as { slug?: unknown; html?: unknown };
    if (body.slug !== slug || typeof body.html !== "string") throw new Error("invalid content");
    html = body.html;
  } catch (err) {
    if (token !== viewerToken) return;
    clear(stage);
    append(stage, h("div", { className: "notice notice--error", role: "alert" }, T.boardError(err instanceof Error ? err.message : "error")));
    return;
  }
  if (token !== viewerToken) return;

  // El dashboard corre en un origen opaco: sin acceso al portal, cookies, almacenamiento ni red.
  const frame = h("iframe", {
    className: "stage__frame",
    src: "viewer.html",
    sandbox: "allow-scripts allow-downloads",
    referrerpolicy: "no-referrer",
    title: T.frameTitle(l.title),
    loading: "eager"
  });
  const onMessage = (ev: MessageEvent) => {
    if (ev.source !== frame.contentWindow) return;
    const data = ev.data as { type?: unknown } | null;
    if (data?.type === "viewer-ready") {
      frame.contentWindow?.postMessage({ type: "render", html, title: l.title, lang }, "*");
    } else if (data?.type === "viewer-rendered") {
      stage.setAttribute("aria-busy", "false");
      stage.querySelector(".stage__loading")?.remove();
    }
  };
  window.addEventListener("message", onMessage);
  viewerCleanup = () => window.removeEventListener("message", onMessage);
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
  return h("footer", { className: "site-footer" }, h("p", {}, catalog ? t().footer(formatDateTime(catalog.updatedAt)) : ""));
}

/* ------------------------------------------------------------------ */

// Defensa básica contra clickjacking (GitHub Pages no permite la cabecera frame-ancestors).
if (window.top !== window.self) {
  document.body.textContent = t().framed;
} else {
  setLang(getLang(), false);
  const skip = document.querySelector(".skip-link");
  if (skip) skip.textContent = t().skip;
  window.addEventListener("hashchange", render);
  app.textContent = t().loading;
  void loadCatalog().then(render);
}
