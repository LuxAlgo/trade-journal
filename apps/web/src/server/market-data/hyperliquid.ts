import type { Candle, CustomFetch, GetCandlesRequest } from "@siebly/hyperliquid-api";
import { RESOLUTIONS } from "@/lib/market-data";
import { MarketDataError, type MarketDataProvider } from "./provider";
import {
  array,
  boundedSignal,
  number,
  readJson,
  record,
  result,
  validateBars,
  windows,
} from "./http";

const INFO_URL = "https://api.hyperliquid.xyz/info";
const RETAINED_CANDLES = 5000;

async function createClient(signal: AbortSignal, cache = true) {
  const { RestClient } = await import("@siebly/hyperliquid-api");
  const customFetchFn: CustomFetch = async (url, init) => {
    if (url !== INFO_URL || init.method !== "POST")
      throw new MarketDataError(
        "Hyperliquid market data only supports public information requests.",
      );
    const combined = init.signal ? AbortSignal.any([signal, init.signal]) : signal;
    const value = await readJson(url, init.headers, combined, {
      body: init.body,
      cache,
    });
    return {
      status: 200,
      statusText: "OK",
      headers: new Headers({ "content-type": "application/json" }),
      text: async () => JSON.stringify(value),
    };
  };
  return new RestClient({ customFetchFn }, { timeout: 90_000 });
}

export const hyperliquid: MarketDataProvider = {
  id: "hyperliquid",
  name: "Hyperliquid",
  environmentKey: "",
  async test() {
    const client = await createClient(boundedSignal(), false);
    await client.getAllMids();
  },
  async history(request) {
    const parts = request.symbol.split(":");
    if (
      request.symbol.length > 60 ||
      parts.length > 2 ||
      !parts.every((part) => /^[\p{L}\p{N}_.-]+$/u.test(part))
    )
      throw new MarketDataError(
        "Use a Hyperliquid perpetual symbol such as BTC, kPEPE or xyz:TSLA.",
      );
    if (request.dataset)
      throw new MarketDataError("Hyperliquid uses perpetual candles; leave the dataset blank.");
    try {
      const signal = boundedSignal(request.signal);
      const client = await createClient(signal);
      const dex = parts.length === 2 ? parts[0]! : "";
      const [metadata, spot] = await Promise.all([
        client.getPerpMetadata(dex ? { dex } : undefined),
        client.getSpotMetadata(),
      ]);
      record(metadata);
      const market = array(metadata.universe)
        .map(record)
        .find((asset) => asset.name === request.symbol);
      if (!market) throw new MarketDataError("Hyperliquid perpetual symbol not found.");
      record(spot);
      const collateral = array(spot.tokens)
        .map(record)
        .find((token) => token.index === metadata.collateralToken);
      if (!collateral || typeof collateral.name !== "string")
        throw new MarketDataError("Hyperliquid market collateral is unavailable.");

      const step = RESOLUTIONS[request.resolution];
      const interval: GetCandlesRequest["interval"] = request.resolution;
      const retainedFrom = Date.now() - RETAINED_CANDLES * step;
      let unavailable = false;
      const history = await windows(request, RETAINED_CANDLES - 1, async (from, to, pageSignal) => {
        pageSignal.throwIfAborted();
        const candles: Candle[] = await client.getCandles({
          coin: request.symbol,
          interval,
          startTime: from,
          endTime: to - 1,
        });
        const bars = validateBars(
          array(candles).map((item) => {
            const row = record(item);
            if (row.s !== request.symbol || row.i !== interval)
              throw new MarketDataError("Unexpected Hyperliquid candle market or resolution.");
            return {
              time: number(row.t),
              open: number(row.o),
              high: number(row.h),
              low: number(row.l),
              close: number(row.c),
              volume: number(row.v),
            };
          }),
        ).filter((bar) => bar.time >= from && bar.time < to);
        if (from < retainedFrom && (!bars.length || bars[0]!.time > from)) unavailable = true;
        return bars;
      });
      return result(
        this.name,
        request,
        history.bars,
        history.truncated || unavailable,
        [
          "Hyperliquid perpetual prices. The API retains approximately the most recent 5,000 candles per interval; choose a coarser resolution for older trades.",
          "Collateral currency is used as the quote currency; no currency conversion is applied.",
        ],
        collateral.name,
      );
    } catch (error) {
      if (error instanceof MarketDataError) throw error;
      throw new MarketDataError("Market data request failed or timed out. Try again.");
    }
  },
};
