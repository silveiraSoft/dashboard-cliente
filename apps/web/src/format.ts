import { getLang } from "./i18n.js";

export const TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

const locale = () => (getLang() === "en" ? "en-US" : "es");

export function formatDate(iso: string): string {
  return new Intl.DateTimeFormat(locale(), { day: "numeric", month: "short", year: "numeric", timeZone: TIME_ZONE }).format(new Date(iso));
}

export function formatDateTime(iso: string): string {
  return new Intl.DateTimeFormat(locale(), { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: TIME_ZONE }).format(new Date(iso));
}

/** Fecha de corte AAAA-MM-DD (sin hora): se formatea en UTC para no correr el día. */
export function formatPlainDate(day: string): string {
  return new Intl.DateTimeFormat(locale(), { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
}

export function monthLabel(d: Date): string {
  return new Intl.DateTimeFormat(locale(), { month: "short", year: "numeric" }).format(d);
}

export function relative(iso: string, now = Date.now()): string {
  const rtf = new Intl.RelativeTimeFormat(locale(), { numeric: "auto" });
  const diff = new Date(iso).getTime() - now;
  const abs = Math.abs(diff);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (abs < hour) return rtf.format(Math.round(diff / minute), "minute");
  if (abs < day) return rtf.format(Math.round(diff / hour), "hour");
  if (abs < 30 * day) return rtf.format(Math.round(diff / day), "day");
  if (abs < 365 * day) return rtf.format(Math.round(diff / (30 * day)), "month");
  return rtf.format(Math.round(diff / (365 * day)), "year");
}

/** AAAA-MM-DD en la zona del visitante, n días antes de hoy. */
export function daysAgo(n: number, now = new Date()): string {
  const d = new Date(now.getTime() - n * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}
