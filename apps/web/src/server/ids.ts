import { createHash, randomBytes } from "node:crypto";

export const newId = (): string => randomBytes(9).toString("base64url");

export const nowIso = (): string => new Date().toISOString();

/**
 * Content hash for execution dedup: the same fill inserts once per account.
 * Numbered copies of an identical fill hash apart; the first copy keeps the
 * plain hash, so fills stored before numbering existed still deduplicate. A
 * fill kept only in part hashes with the quantity the broker reported.
 */
export const executionHash = (execution: {
  symbol: string;
  side: string;
  quantity: number;
  hashQuantity?: number;
  price: number;
  executedAt: string;
  importMetadata?: { id: string; group?: string };
  occurrence?: number;
}): string => {
  const isOrderIdKeyed =
    typeof execution.importMetadata?.group === "string" &&
    execution.importMetadata.group.includes('"orders"');

  return createHash("sha256")
    .update(
      isOrderIdKeyed
        ? ["order-id-dedup", execution.importMetadata!.group!, execution.importMetadata!.id].join(
            "|",
          )
        : [
            execution.symbol,
            execution.side,
            (execution.hashQuantity ?? execution.quantity).toPrecision(12),
            execution.price.toPrecision(12),
            execution.executedAt,
            ...(execution.importMetadata
              ? ["history", execution.importMetadata.group ?? "", execution.importMetadata.id]
              : []),
            ...(execution.occurrence ? ["occurrence", String(execution.occurrence)] : []),
          ].join("|"),
    )
    .digest("hex")
    .slice(0, 32);
};

/**
 * Fills carrying no fill ID (broker SDK trades, manual entry) can repeat
 * exactly: one order filling in identical pieces, or two profit targets hit at
 * the same price in the same minute. Each record is a separate fill, so number
 * the later copies and every one is kept. The numbers count copies, not
 * positions, so a reordered batch keeps its hashes.
 */
export const numberIdenticalFills = <T extends Parameters<typeof executionHash>[0]>(
  rows: T[],
): T[] => {
  const copies = new Map<string, number>();
  return rows.map((row) => {
    const hash = executionHash(row);
    const occurrence = copies.get(hash) ?? 0;
    copies.set(hash, occurrence + 1);
    return occurrence ? { ...row, occurrence } : row;
  });
};
