import type { Trade } from "@luxalgo/broker-sdk";
import type { ImportedExecution } from "@luxalgo/journal-importers";
import { numberIdenticalFills } from "./ids";

/**
 * SDK fills as journal executions. Broker sync and statement uploads share this
 * mapping so the same fill has the same content hash from either path.
 */
export const brokerTradesToExecutions = (
  trades: Trade[],
): {
  timed: ImportedExecution[];
  untimed: number;
  /** Whether each timed row opened or closed a position, where the broker says so. */
  positionEffects: Map<ImportedExecution, "open" | "close">;
} => {
  // The SDK omits unparseable timestamps; a fill with no time can't be
  // journaled meaningfully, so it is dropped rather than guessed at.
  const timedTrades = trades.filter((trade) => trade.executedAt);
  const timed = numberIdenticalFills(
    timedTrades.map((trade) => ({
      symbol: trade.symbol,
      side: trade.side,
      quantity: trade.quantity,
      price: trade.price,
      fee: trade.fee ?? 0,
      executedAt: trade.executedAt!,
      // The SDK's "cash" has no journal equivalent.
      ...(trade.assetClass && trade.assetClass !== "cash" ? { assetClass: trade.assetClass } : {}),
      // A hedge-mode side (Binance) is its own position, so it must not net with the other.
      ...(trade.positionSide
        ? { importMetadata: { id: "sync", group: `sync-hedge:${trade.positionSide}`, order: 0 } }
        : {}),
    })),
  );
  const positionEffects = new Map<ImportedExecution, "open" | "close">();
  timed.forEach((row, index) => {
    const effect = timedTrades[index]!.positionEffect;
    if (effect) positionEffects.set(row, effect);
  });
  return { timed, untimed: trades.length - timedTrades.length, positionEffects };
};

export const untimedFillsReason = (untimed: number, statementTimeZone: boolean): string =>
  statementTimeZone
    ? `${untimed} fill(s) had no usable timestamp. Check for missing or invalid dates, unsupported timezone suffixes, or ambiguous or nonexistent daylight-saving times.`
    : `${untimed} fill(s) had no usable timestamp.`;
