import { RESOLUTIONS, type MarketBar, type Resolution } from "@/lib/market-data";
import { MAX_PAGES, readJson } from "./http";
import { MarketDataError, type MarketDataProvider } from "./provider";

const BASE = "https://api.twelvedata.com";
const PAGE_SIZE = 5000;
const MAX_BARS = 20_000;

const INTERVALS: Record<Resolution, string> = {
  "1m": "1min",
  "5m": "5min",
  "15m": "15min",
  "1h": "1h",
  "1d": "1day",
};

const formatUtc = (ms: number) => new Date(ms).toISOString().replace("T", " ").slice(0, 19);

function parseApiKey(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && "apiKey" in parsed) {
      const key = (parsed as { apiKey?: unknown }).apiKey;
      if (typeof key === "string" && key.trim()) return key.trim();
    }
  } catch {
    if (raw.trim()) return raw.trim();
  }
  throw new MarketDataError("Add a Twelve Data API key in Settings first.");
}

async function fetchTwelveData(
  path: string,
  apiKey: string,
  signal?: AbortSignal,
  cache = true,
): Promise<Record<string, unknown>> {
  const payload = await readJson(
    `${BASE}${path}`,
    {
      Authorization: `apikey ${apiKey}`,
      "User-Agent": "LuxAlgo-Trade-Journal/market-data",
    },
    signal,
    { timeoutMs: 30_000, cache },
  );
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new MarketDataError("Unexpected market data response.");
  }
  const record = payload as Record<string, unknown>;
  if (record.status === "error") {
    const code = typeof record.code === "number" ? record.code : 0;
    if (code === 401 || code === 403) {
      throw new MarketDataError("Twelve Data rejected the API key. Check it in Settings.");
    }
    if (code === 429) {
      throw new MarketDataError("Twelve Data rate limit reached. Try again in a minute.");
    }
    const message = typeof record.message === "string" ? record.message : "";
    if (/symbol|figi|isin|not found|invalid/i.test(message)) {
      throw new MarketDataError("Twelve Data could not find that symbol.");
    }
    throw new MarketDataError("Twelve Data could not return candles for this request.");
  }
  return record;
}

export function parseTwelveDataBars(values: unknown, step: number): MarketBar[] {
  if (!Array.isArray(values)) throw new MarketDataError("Unexpected market data response.");
  const bars = values.map((item: unknown) => {
    if (!item || typeof item !== "object") throw new MarketDataError("Invalid market data candle.");
    const row = item as Record<string, unknown>;
    const rawDate = typeof row.datetime === "string" ? row.datetime.trim() : "";
    const normalized = rawDate.includes("T")
      ? rawDate
      : rawDate.includes(" ")
        ? rawDate.replace(" ", "T")
        : rawDate.length === 10
          ? `${rawDate}T00:00:00`
          : "";
    const time = Date.parse(
      /[zZ]$|[+-]\d{2}:\d{2}$/.test(normalized) ? normalized : `${normalized}Z`,
    );
    const num = (v: unknown) =>
      typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
    const bar: MarketBar = {
      time,
      open: num(row.open),
      high: num(row.high),
      low: num(row.low),
      close: num(row.close),
      volume: row.volume == null || row.volume === "" ? 0 : num(row.volume),
    };
    if (
      !Object.values(bar).every(Number.isFinite) ||
      bar.volume < 0 ||
      bar.low > Math.min(bar.open, bar.close) ||
      bar.high < Math.max(bar.open, bar.close) ||
      bar.low > bar.high
    ) {
      throw new MarketDataError("Invalid market data candle. Estimates were not calculated.");
    }
    return bar;
  });

  const unique = new Map<number, MarketBar>();
  for (const bar of bars) {
    if (bar.time % step !== 0) {
      throw new MarketDataError("Provider returned candles at an unexpected resolution.");
    }
    const prior = unique.get(bar.time);
    if (prior && JSON.stringify(prior) !== JSON.stringify(bar)) {
      throw new MarketDataError("Conflicting candles returned by the provider.");
    }
    unique.set(bar.time, bar);
  }
  return [...unique.values()].sort((a, b) => a.time - b.time);
}

export const twelveData: MarketDataProvider = {
  id: "twelve-data",
  name: "Twelve Data",
  environmentKey: "TWELVE_DATA_API_KEY",

  async test(rawKey) {
    const apiKey = parseApiKey(rawKey);
    await fetchTwelveData(
      "/time_series?symbol=AAPL&interval=1day&outputsize=1",
      apiKey,
      undefined,
      false,
    );
  },

  async history(request, rawKey) {
    const apiKey = parseApiKey(rawKey);
    const step = RESOLUTIONS[request.resolution];
    const firstBar = Math.floor(request.from / step) * step;
    const lastBar = Math.floor((request.to - 1) / step) * step;
    const collected = new Map<number, MarketBar>();
    let cursorEnd = lastBar + step;
    let quoteCurrency: string | undefined;
    let truncated = false;

    for (let page = 0; page < MAX_PAGES && cursorEnd > firstBar; page++) {
      const params = new URLSearchParams({
        symbol: request.symbol.trim(),
        interval: INTERVALS[request.resolution],
        start_date: formatUtc(firstBar),
        end_date: formatUtc(cursorEnd),
        timezone: "UTC",
        outputsize: String(PAGE_SIZE),
        order: "DESC",
      });

      const record = await fetchTwelveData(`/time_series?${params}`, apiKey, request.signal);
      if (!quoteCurrency && record.meta && typeof record.meta === "object") {
        const currency = (record.meta as Record<string, unknown>).currency;
        if (typeof currency === "string" && currency.trim()) {
          quoteCurrency = currency.trim().toUpperCase();
        }
      }

      if (record.values == null) break;
      const pageBars = parseTwelveDataBars(record.values, step);
      if (pageBars.length === 0) break;

      const earliestBefore = collected.size > 0 ? Math.min(...collected.keys()) : Infinity;
      for (const bar of pageBars) {
        if (bar.time >= firstBar && bar.time <= lastBar) {
          const prior = collected.get(bar.time);
          if (prior && JSON.stringify(prior) !== JSON.stringify(bar)) {
            throw new MarketDataError("Conflicting candles returned by the provider.");
          }
          collected.set(bar.time, bar);
        }
      }

      if (collected.size > MAX_BARS) {
        throw new MarketDataError("Provider exceeded the requested candle limit.");
      }

      const oldestInPage = pageBars[0]!.time;
      if (pageBars.length < PAGE_SIZE || oldestInPage <= firstBar) break;
      if (oldestInPage >= earliestBefore) {
        throw new MarketDataError("Provider pagination did not advance.");
      }
      cursorEnd = oldestInPage;
      if (page === MAX_PAGES - 1 && cursorEnd > firstBar) {
        truncated = true;
      }
    }

    const bars = [...collected.values()].sort((a, b) => a.time - b.time);
    return {
      provider: this.name,
      symbol: request.symbol,
      resolution: request.resolution,
      ...(quoteCurrency ? { quoteCurrency } : {}),
      bars,
      fetchedAt: new Date().toISOString(),
      truncated,
      warnings: [
        "Provider prices may differ from your execution venue. Verify the exact instrument, contract, quote currency and price adjustment basis.",
        ...(truncated
          ? [
              "History reached a provider or request limit. Select a coarser resolution; estimates are unavailable for incomplete history.",
            ]
          : []),
      ],
    };
  },
};
