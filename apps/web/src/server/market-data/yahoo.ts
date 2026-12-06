import { RESOLUTIONS, type MarketBar, type Resolution } from "@/lib/market-data";
import { readJson } from "./http";
import { MarketDataError, type MarketDataProvider } from "./provider";

const BASE = "https://query1.finance.yahoo.com/v8/finance/chart";
const MAX_BARS = 20_000;

const INTERVALS: Record<Resolution, string> = {
  "1m": "1m",
  "5m": "5m",
  "15m": "15m",
  "1h": "60m",
  "1d": "1d",
};

const HEADERS = {
  "User-Agent": "Mozilla/5.0 (compatible; LuxAlgo-Trade-Journal/1.0)",
  Accept: "application/json",
};

export function parseYahooChart(
  payload: unknown,
  step: number,
): { bars: MarketBar[]; quoteCurrency?: string } {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new MarketDataError("Unexpected market data response.");
  }
  const chart = (payload as Record<string, unknown>).chart;
  if (!chart || typeof chart !== "object" || Array.isArray(chart)) {
    throw new MarketDataError("Unexpected Yahoo Finance chart response.");
  }
  const chartRecord = chart as Record<string, unknown>;
  if (chartRecord.error && typeof chartRecord.error === "object") {
    const err = chartRecord.error as Record<string, unknown>;
    const code = typeof err.code === "string" ? err.code : "";
    const description = typeof err.description === "string" ? err.description : "";
    if (/not found|no data|delisted/i.test(`${code} ${description}`)) {
      throw new MarketDataError("Yahoo Finance could not find that symbol.");
    }
    throw new MarketDataError("Yahoo Finance could not return candles for this request.");
  }

  const results = chartRecord.result;
  if (!Array.isArray(results) || results.length === 0) {
    throw new MarketDataError("Yahoo Finance returned no chart data for this symbol.");
  }

  const first = results[0];
  if (!first || typeof first !== "object") {
    throw new MarketDataError("Invalid Yahoo Finance chart entry.");
  }
  const entry = first as Record<string, unknown>;

  let quoteCurrency: string | undefined;
  if (entry.meta && typeof entry.meta === "object") {
    const currency = (entry.meta as Record<string, unknown>).currency;
    if (typeof currency === "string" && currency.trim()) {
      quoteCurrency = currency.trim().toUpperCase();
    }
  }

  const timestamps = entry.timestamp;
  if (!Array.isArray(timestamps) || timestamps.length === 0) {
    return { bars: [], quoteCurrency };
  }

  const indicators = entry.indicators;
  if (!indicators || typeof indicators !== "object") {
    throw new MarketDataError("Missing price series in Yahoo Finance response.");
  }
  const quotes = (indicators as Record<string, unknown>).quote;
  if (
    !Array.isArray(quotes) ||
    quotes.length === 0 ||
    !quotes[0] ||
    typeof quotes[0] !== "object"
  ) {
    throw new MarketDataError("Missing OHLC quote data in Yahoo Finance response.");
  }

  const quote = quotes[0] as Record<string, unknown>;
  const opens = Array.isArray(quote.open) ? quote.open : [];
  const highs = Array.isArray(quote.high) ? quote.high : [];
  const lows = Array.isArray(quote.low) ? quote.low : [];
  const closes = Array.isArray(quote.close) ? quote.close : [];
  const volumes = Array.isArray(quote.volume) ? quote.volume : [];

  const unique = new Map<number, MarketBar>();
  for (let i = 0; i < timestamps.length; i++) {
    const rawTs = timestamps[i];
    if (typeof rawTs !== "number" || !Number.isFinite(rawTs)) continue;

    const o = opens[i];
    const h = highs[i];
    const l = lows[i];
    const c = closes[i];
    // Yahoo includes null slots during auctions or intervals without trades.
    if (o == null || h == null || l == null || c == null) continue;

    const rawMs = Math.round(rawTs * 1000);
    const time = Math.floor(rawMs / step) * step;
    const v = volumes[i];
    const bar: MarketBar = {
      time,
      open: Number(o),
      high: Number(h),
      low: Number(l),
      close: Number(c),
      volume: v == null ? 0 : Number(v),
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
    unique.set(bar.time, bar);
  }

  return {
    bars: [...unique.values()].sort((a, b) => a.time - b.time),
    quoteCurrency,
  };
}

export const yahooFinance: MarketDataProvider = {
  id: "yahoo-finance",
  name: "Yahoo Finance",
  environmentKey: "",

  async test() {
    await readJson(`${BASE}/AAPL?interval=1d&range=5d`, HEADERS, undefined, {
      timeoutMs: 20_000,
      cache: false,
    });
  },

  async history(request) {
    const symbol = request.symbol.trim();
    if (!symbol) throw new MarketDataError("Enter a symbol before loading market data.");

    const step = RESOLUTIONS[request.resolution];
    const firstBar = Math.floor(request.from / step) * step;
    const lastBar = Math.floor((request.to - 1) / step) * step;

    const params = new URLSearchParams({
      interval: INTERVALS[request.resolution],
      period1: String(Math.floor(firstBar / 1000)),
      period2: String(Math.ceil((lastBar + step) / 1000)),
      includePrePost: "true",
      events: "div,splits",
    });

    let payload: unknown;
    try {
      payload = await readJson(
        `${BASE}/${encodeURIComponent(symbol)}?${params}`,
        HEADERS,
        request.signal,
        { timeoutMs: 30_000, cache: true },
      );
    } catch (error) {
      if (error instanceof MarketDataError && request.resolution !== "1d") {
        throw new MarketDataError(
          `Yahoo Finance could not load ${request.resolution} candles (1m is limited to ~7 days; 5m/15m/1h to ~60 days and may be unavailable for this exchange). Try 1h or 1d.`,
        );
      }
      throw error;
    }

    const { bars: parsed, quoteCurrency } = parseYahooChart(payload, step);
    const filtered = parsed.filter((bar) => bar.time >= firstBar && bar.time <= lastBar);
    const truncated = filtered.length > MAX_BARS;
    const bars = filtered.slice(0, MAX_BARS);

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
        ...(request.resolution !== "1d"
          ? [
              "Yahoo Finance limits intraday history (1m ~7 days; 5m/15m/1h ~60 days, and lower availability on some regional exchanges). Select 1h or 1d if bars are missing.",
            ]
          : []),
        ...(truncated
          ? [
              "History reached a request limit. Select a coarser resolution; estimates are unavailable for incomplete history.",
            ]
          : []),
      ],
    };
  },
};
