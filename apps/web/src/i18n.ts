/**
 * Textos del portal en español e inglés. El idioma se elige con el selector ES/EN, se recuerda
 * en este navegador y se puede fijar en la URL (#/?lang=en). También se pasa a cada dashboard.
 */
import { LANGS, type Lang } from "@dashboards/core/schema";

const STORAGE_KEY = "tableros.lang";

const es = {
  htmlTitle: "Tableros",
  brand: "Tableros",
  skip: "Saltar al contenido",
  loading: "Cargando…",
  ledeSome: (n: number, c: number, rel: string) =>
    `${n} ${n === 1 ? "tablero publicado" : "tableros publicados"} para ${c} ${c === 1 ? "cliente" : "clientes"}. Última actualización ${rel}.`,
  ledeNone: "Aún no hay tableros publicados.",
  langLabel: "Idioma",
  search: "Buscar",
  searchPlaceholder: "Ej.: ventas, flota, nps…",
  client: "Cliente",
  allClients: "Todos los clientes",
  updatedBetween: "Actualizado entre",
  from: "Desde",
  to: "Hasta",
  and: "y",
  quickRange: "Rango rápido de actualización",
  days: (n: number) => `${n} días`,
  anyDate: "Cualquier fecha",
  filters: "Filtros",
  countFiltered: (n: number) => `${n} ${n === 1 ? "tablero coincide" : "tableros coinciden"} con los filtros`,
  countAll: (n: number) => `${n} ${n === 1 ? "tablero" : "tableros"}, del más reciente al más antiguo`,
  clearFilters: "Quitar filtros",
  loadError: "No se pudo cargar el catálogo. ",
  loadErrorDetail: (d: string) => `Detalle: ${d}. Recarga la página en unos segundos.`,
  emptyFilteredTitle: "Ningún tablero coincide con esos filtros.",
  emptyFilteredHint: "Prueba con otro texto, otro cliente o un rango de fechas más amplio.",
  emptyTitle: "Todavía no hay tableros.",
  emptyHint: "Publica el primero desde Claude Desktop con el conector de tableros.",
  seeAll: "Ver todos los tableros",
  dashboards: "Tableros",
  tags: "Etiquetas",
  updatedOn: (d: string) => `Actualizado el ${d}`,
  timelineAria: "Línea de tiempo de actualizaciones",
  timelineImg: "Fechas de actualización de los tableros",
  clients: "Clientes",
  dotAria: (title: string, client: string, date: string) => `${title}, ${client}, actualizado el ${date}`,
  notFound: "Ese tablero no existe o fue retirado.",
  badRoute: "Esta dirección no corresponde a ningún tablero.",
  catalogError: (d: string) => `No se pudo cargar el catálogo (${d}).`,
  back: "Todos los tableros",
  dataAsOf: (d: string) => `Datos al ${d}`,
  fullscreen: "Pantalla completa",
  loadingBoard: "Cargando tablero…",
  boardError: (d: string) => `No se pudo cargar el tablero (${d}). Vuelve a intentarlo en unos segundos.`,
  frameTitle: (t: string) => `Tablero: ${t}`,
  notTranslated: "Disponible solo en español",
  footer: (d: string) => `Catálogo actualizado el ${d}. Los tableros se publican y actualizan desde Claude Desktop.`,
  framed: "Este portal no se puede mostrar dentro de otro sitio."
};

type Dict = typeof es;

const en: Dict = {
  htmlTitle: "Dashboards",
  brand: "Dashboards",
  skip: "Skip to content",
  loading: "Loading…",
  ledeSome: (n, c, rel) => `${n} ${n === 1 ? "dashboard" : "dashboards"} published for ${c} ${c === 1 ? "client" : "clients"}. Last updated ${rel}.`,
  ledeNone: "No dashboards have been published yet.",
  langLabel: "Language",
  search: "Search",
  searchPlaceholder: "E.g. sales, fleet, nps…",
  client: "Client",
  allClients: "All clients",
  updatedBetween: "Updated between",
  from: "From",
  to: "To",
  and: "and",
  quickRange: "Quick update range",
  days: (n) => `${n} days`,
  anyDate: "Any date",
  filters: "Filters",
  countFiltered: (n) => `${n} ${n === 1 ? "dashboard matches" : "dashboards match"} the filters`,
  countAll: (n) => `${n} ${n === 1 ? "dashboard" : "dashboards"}, newest first`,
  clearFilters: "Clear filters",
  loadError: "The catalog could not be loaded. ",
  loadErrorDetail: (d) => `Details: ${d}. Reload the page in a few seconds.`,
  emptyFilteredTitle: "No dashboards match those filters.",
  emptyFilteredHint: "Try different text, another client or a wider date range.",
  emptyTitle: "There are no dashboards yet.",
  emptyHint: "Publish the first one from Claude Desktop with the dashboards connector.",
  seeAll: "See all dashboards",
  dashboards: "Dashboards",
  tags: "Tags",
  updatedOn: (d) => `Updated ${d}`,
  timelineAria: "Update timeline",
  timelineImg: "Dashboard update dates",
  clients: "Clients",
  dotAria: (title, client, date) => `${title}, ${client}, updated ${date}`,
  notFound: "That dashboard does not exist or was removed.",
  badRoute: "This address does not match any dashboard.",
  catalogError: (d) => `The catalog could not be loaded (${d}).`,
  back: "All dashboards",
  dataAsOf: (d) => `Data as of ${d}`,
  fullscreen: "Full screen",
  loadingBoard: "Loading dashboard…",
  boardError: (d) => `The dashboard could not be loaded (${d}). Try again in a few seconds.`,
  frameTitle: (t) => `Dashboard: ${t}`,
  notTranslated: "Available in Spanish only",
  footer: (d) => `Catalog updated ${d}. Dashboards are published and updated from Claude Desktop.`,
  framed: "This portal cannot be displayed inside another site."
};

const DICTS: Record<Lang, Dict> = { es, en };

export function isLang(v: unknown): v is Lang {
  return typeof v === "string" && (LANGS as readonly string[]).includes(v);
}

function detect(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (isLang(saved)) return saved;
  } catch {
    /* almacenamiento no disponible */
  }
  const nav = (navigator.languages?.[0] ?? navigator.language ?? "es").slice(0, 2).toLowerCase();
  return nav === "en" ? "en" : "es";
}

let current: Lang = detect();

export function getLang(): Lang {
  return current;
}

export function setLang(lang: Lang, remember = true): void {
  current = lang;
  document.documentElement.lang = lang;
  if (remember) {
    try {
      localStorage.setItem(STORAGE_KEY, lang);
    } catch {
      /* sin almacenamiento: solo dura esta visita */
    }
  }
}

export function t(): Dict {
  return DICTS[current];
}

export const LANG_NAMES: Record<Lang, { short: string; long: string }> = {
  es: { short: "ES", long: "Español" },
  en: { short: "EN", long: "English" }
};
