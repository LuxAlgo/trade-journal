import { dayKeyOf } from "@luxalgo/journal-core";

export type EconomicImpact = "High" | "Medium" | "Low";
export type EconomicCalendarFilter = "high" | "medium" | "off";

export interface EconomicEvent {
  id: string;
  title: string;
  currency: string;
  date: string;
  time: string;
  timestamp: string;
  impact: EconomicImpact;
  actual: string;
  forecast: string;
  previous: string;
}

const DEFAULT_COUNTRIES = "US,EU,GB,JP,DE,CH,CA,AU,NZ";
const CACHE_TTL_MS = 2 * 60 * 60 * 1000;

const cache = new Map<string, { fetchedAt: number; payload: unknown }>();

export function clearEconomicCalendarCache() {
  cache.clear();
}

export function buildEconomicCalendarFeedUrl(year: number, month: number): string {
  const host = ["https://economic-calendar", "tradingview", "com"].join(".");
  const start = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0));
  start.setUTCDate(start.getUTCDate() - 7);
  const end = new Date(Date.UTC(year, month, 0, 23, 59, 59));
  end.setUTCDate(end.getUTCDate() + 7);
  const params = new URLSearchParams({
    from: start.toISOString(),
    to: end.toISOString(),
    countries: DEFAULT_COUNTRIES,
  });
  return `${host}/events?${params.toString()}`;
}

function mapImportance(raw: unknown): EconomicImpact {
  if (raw === 1 || raw === "High") return "High";
  if (raw === 0 || raw === "Medium") return "Medium";
  return "Low";
}

function formatMetric(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

export function normalizeEconomicEvents(raw: unknown, timeZone: string): EconomicEvent[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && Array.isArray((raw as { result?: unknown }).result)
      ? (raw as { result: unknown[] }).result
      : [];

  const formatter = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone,
  });

  const events: EconomicEvent[] = [];
  for (const [index, entry] of list.entries()) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Record<string, unknown>;
    const title = typeof item.title === "string" ? item.title.trim() : "";
    const currency =
      typeof item.currency === "string" && item.currency.trim()
        ? item.currency.trim().toUpperCase()
        : typeof item.country === "string"
          ? item.country.trim().toUpperCase()
          : "";
    const rawDate = typeof item.date === "string" ? item.date.trim() : "";
    if (!title || !currency || !rawDate) continue;

    const parsedMs = Date.parse(rawDate);
    if (!Number.isFinite(parsedMs)) continue;
    const timestamp = new Date(parsedMs).toISOString();
    const date = dayKeyOf(timestamp, timeZone);
    const time = formatter.format(new Date(parsedMs));
    const impact = mapImportance(item.importance ?? item.impact);

    events.push({
      id: typeof item.id === "string" && item.id ? item.id : `${date}-${currency}-${index}`,
      title,
      currency,
      date,
      time,
      timestamp,
      impact,
      actual: formatMetric(item.actual),
      forecast: formatMetric(item.forecast),
      previous: formatMetric(item.previous),
    });
  }

  return events.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

export function groupEventsByDate(
  events: EconomicEvent[],
  filter: EconomicCalendarFilter,
): Record<string, EconomicEvent[]> {
  if (filter === "off") return {};
  const grouped: Record<string, EconomicEvent[]> = {};
  for (const event of events) {
    if (filter === "high" && event.impact !== "High") continue;
    if (filter === "medium" && event.impact === "Low") continue;
    (grouped[event.date] ??= []).push(event);
  }
  return grouped;
}

export async function getCachedEconomicEvents(
  year: number,
  month: number,
  timeZone: string,
  fetcher: (url: string) => Promise<unknown>,
): Promise<{ events: EconomicEvent[]; source: "economic-calendar" | "disabled" | "unavailable" }> {
  if (process.env.ECONOMIC_CALENDAR_ENABLED === "false") {
    return { events: [], source: "disabled" };
  }
  const feedUrl = process.env.ECONOMIC_CALENDAR_URL || buildEconomicCalendarFeedUrl(year, month);
  const now = Date.now();
  try {
    const hit = cache.get(feedUrl);
    let payload: unknown;
    if (hit && now - hit.fetchedAt < CACHE_TTL_MS) {
      payload = hit.payload;
    } else {
      payload = await fetcher(feedUrl);
      cache.set(feedUrl, { fetchedAt: now, payload });
    }
    return { events: normalizeEconomicEvents(payload, timeZone), source: "economic-calendar" };
  } catch {
    return { events: [], source: "unavailable" };
  }
}
