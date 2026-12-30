import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Candle, PerpMeta, SpotMeta, SpotToken } from "@siebly/hyperliquid-api";
import { createMarketTransport, marketTransport } from "../src/server/market-data/transport";
import { hyperliquid } from "../src/server/market-data/hyperliquid";
import { providerInfo } from "../src/lib/market-providers";

const hour = 3_600_000;
const from = Math.floor(Date.now() / hour) * hour - 6 * hour;
const request = { from, to: from + 2 * hour, symbol: "kPEPE", resolution: "1h" as const };

function candle(symbol: string, t: number): Candle {
  return {
    s: symbol,
    i: "1h",
    t,
    T: t + hour - 1,
    o: "100",
    h: "105",
    l: "95",
    c: "102",
    v: "4",
    n: 10,
  };
}

function source(options: { fail?: boolean; empty?: boolean } = {}) {
  const bodies: Record<string, unknown>[] = [];
  const perp = (name: string, collateralToken: number): PerpMeta => ({
    collateralToken,
    marginTables: [],
    universe: [{ name, szDecimals: 0, maxLeverage: 10, marginTableId: 10 }],
  });
  const tokens: SpotToken[] = ["USDC", "USDT0"].map((name, index) => ({
    deployerTradingFeeShare: "0",
    evmContract: null,
    fullName: null,
    index,
    isCanonical: true,
    name,
    szDecimals: 0,
    tokenId: "",
    weiDecimals: 0,
  }));
  const spot: SpotMeta = { tokens, universe: [] };
  const native = perp("kPEPE", 0);
  const hip3 = perp("xyz:TSLA", 1);
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    if (options.fail) return new Response("private upstream details", { status: 429 });
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    bodies.push(body);
    switch (body.type) {
      case "meta":
        return Response.json(body.dex === "xyz" ? hip3 : native);
      case "spotMeta":
        return Response.json(spot);
      case "allPerpMetas":
        return Response.json([native, hip3]);
      case "perpDexs":
        return Response.json([null, { name: "xyz" }]);
      case "allMids":
        return Response.json({ kPEPE: "100" });
      case "candleSnapshot": {
        const req = body.req as { coin: string; startTime: number };
        return Response.json(
          options.empty
            ? []
            : [candle(req.coin, req.startTime), candle(req.coin, req.startTime + hour)],
        );
      }
      default:
        throw new Error("Unexpected request to " + url);
    }
  });
  vi.stubGlobal("fetch", fetcher);
  return { bodies, fetcher };
}

beforeEach(() => Object.assign(marketTransport, createMarketTransport({ minIntervalMs: 0 })));
afterEach(() => {
  marketTransport.clear();
  vi.unstubAllGlobals();
});

describe("Hyperliquid market data", () => {
  it("is an optional public provider", () => {
    expect(providerInfo("hyperliquid")?.mode).toBe("public");
  });

  it("reads case-sensitive perpetual candles without credentials and caches repeated requests", async () => {
    const { bodies, fetcher } = source();
    const data = await hyperliquid.history(request, "");
    expect(data.provider).toBe("Hyperliquid");
    expect(data.quoteCurrency).toBe("USDC");
    expect(data.truncated).toBe(false);
    expect(data.bars).toEqual([
      { time: from, open: 100, high: 105, low: 95, close: 102, volume: 4 },
      { time: from + hour, open: 100, high: 105, low: 95, close: 102, volume: 4 },
    ]);
    expect(bodies).toContainEqual({
      type: "candleSnapshot",
      req: { coin: "kPEPE", interval: "1h", startTime: from, endTime: request.to - 1 },
    });
    for (const [url, init] of fetcher.mock.calls) {
      expect(url).toBe("https://api.hyperliquid.xyz/info");
      expect(init.method).toBe("POST");
      expect(init.redirect).toBe("error");
    }
    const count = fetcher.mock.calls.length;
    await hyperliquid.history(request, "");
    expect(fetcher).toHaveBeenCalledTimes(count);
  });

  it("reads HIP-3 markets and reports their own collateral currency", async () => {
    const { bodies } = source();
    const data = await hyperliquid.history({ ...request, symbol: "xyz:TSLA" }, "");
    expect(data.quoteCurrency).toBe("USDT0");
    expect(bodies).toContainEqual({ type: "meta", dex: "xyz" });
  });

  it("rejects unknown or incorrectly cased symbols", async () => {
    const { bodies } = source();
    await expect(hyperliquid.history({ ...request, symbol: "KPEPE" }, "")).rejects.toThrow(
      "Hyperliquid perpetual symbol not found.",
    );
    expect(bodies.some((body) => body.type === "candleSnapshot")).toBe(false);
  });

  it("marks history unavailable in the retained range as truncated", async () => {
    source({ empty: true });
    const old = from - 6000 * hour;
    const data = await hyperliquid.history({ ...request, from: old, to: old + 2 * hour }, "");
    expect(data.bars).toEqual([]);
    expect(data.truncated).toBe(true);
  });

  it("returns sanitised errors and stops when cancelled", async () => {
    source({ fail: true });
    const failure = await hyperliquid.history(request, "").catch((error: Error) => error);
    expect(String(failure)).toContain("Market data rate limit reached");
    expect(String(failure)).not.toContain("private upstream details");

    const { fetcher } = source();
    const controller = new AbortController();
    controller.abort();
    await expect(
      hyperliquid.history({ ...request, signal: controller.signal }, ""),
    ).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("tests the connection without using cached data", async () => {
    const { fetcher } = source();
    await hyperliquid.test("");
    await hyperliquid.test("");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
