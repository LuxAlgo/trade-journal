import { and, eq, inArray } from "drizzle-orm";
import { positionFillProblem, type ImportedExecution } from "@luxalgo/journal-importers";
import { db, executions, accounts, trades } from "@/db";
import { executionHash, newId, nowIso, numberIdenticalFills } from "./ids";
import { rebuildAccount } from "./rebuild";
import { getJournalDefaults } from "./settings";
import { defaultFee } from "@/lib/journal-defaults";
import { requireValue } from "./api";
import { positionImportErrors } from "./position-import";

export interface InsertResult {
  inserted: number;
  duplicates: number;
  /** Rows dropped because a broker or file record was unusable (sync/import only). */
  skipped: number;
  /** A few plain-language reasons for skipped rows, capped so payloads stay small. */
  skippedReasons: string[];
}

export type ExecutionSource = "sync" | "import" | "manual";

const MAX_SKIP_REASONS = 5;

const isFiniteNumber = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/** Plain-language reason a row can't be journaled, or null when the row is valid. */
export const executionProblem = (row: unknown, source: ExecutionSource): string | null => {
  if (!row || typeof row !== "object") return "Execution is missing.";
  const r = row as Partial<ImportedExecution>;
  const label = typeof r.symbol === "string" && r.symbol.trim() ? r.symbol.trim() : "execution";
  if (typeof r.symbol !== "string" || !r.symbol.trim()) return "An execution has no symbol.";
  if (!["buy", "sell"].includes(r.side as string)) return `${label}: side must be buy or sell.`;
  if (!isFiniteNumber(r.quantity) || r.quantity <= 0)
    return `${label}: quantity must be a finite positive number.`;
  if (!isFiniteNumber(r.price)) return `${label}: price must be a finite number.`;
  if (!isFiniteNumber(r.fee ?? 0)) return `${label}: fee must be a finite number.`;
  if (typeof r.executedAt !== "string" || !Number.isFinite(Date.parse(r.executedAt)))
    return `${label}: timestamp is missing or invalid.`;
  if (
    r.occurrence !== undefined &&
    (source === "manual" || !Number.isSafeInteger(r.occurrence) || r.occurrence < 1)
  )
    return `${label}: invalid copy number for an identical fill.`;
  if (
    r.hashQuantity !== undefined &&
    (source !== "sync" || !isFiniteNumber(r.hashQuantity) || r.hashQuantity <= r.quantity)
  )
    return `${label}: invalid reported quantity for a fill kept in part.`;
  const meta = r.importMetadata;
  const metaOk =
    !meta ||
    ((source === "import" || source === "sync") &&
      typeof meta.id === "string" &&
      meta.id.length > 0 &&
      meta.id.length <= 2000 &&
      (meta.group === undefined ||
        (typeof meta.group === "string" && meta.group.length > 0 && meta.group.length <= 2000)) &&
      Number.isSafeInteger(meta.order) &&
      meta.order >= 0 &&
      (meta.reportedGrossPnl === undefined || Number.isFinite(meta.reportedGrossPnl)) &&
      (meta.preserveFee === undefined || typeof meta.preserveFee === "boolean"));
  if (!metaOk) return `${label}: invalid imported execution metadata.`;
  const positionProblem = positionFillProblem(r as ImportedExecution);
  if (positionProblem) return positionProblem;
  return null;
};

/**
 * Split a batch into usable rows and skip reasons. Manual entry is strict: the
 * whole batch is rejected on the first bad row. Broker syncs and file imports
 * are lenient: one odd record must not fail the entire batch, so bad rows are
 * dropped and counted for the caller to report. Position-labelled histories are
 * atomic: dropping a bad fill could change which position the remaining fills close.
 */
export const partitionExecutions = (
  rows: ImportedExecution[],
  source: ExecutionSource,
): { usable: ImportedExecution[]; skipped: number; skippedReasons: string[] } => {
  const usable: ImportedExecution[] = [];
  const skippedReasons: string[] = [];
  let skipped = 0;
  for (const row of rows) {
    const problem = executionProblem(row, source);
    if (
      problem &&
      (row?.importMetadata?.position ||
        (typeof row?.importMetadata?.group === "string" &&
          row.importMetadata.group.startsWith("csv-position:")))
    )
      requireValue(false, problem);
    if (problem === null) {
      usable.push(row);
      continue;
    }
    if (source === "manual") {
      requireValue(
        false,
        "Every execution needs a symbol, buy/sell side, finite positive quantity, price, fee and valid timestamp.",
      );
    }
    skipped++;
    if (skippedReasons.length < MAX_SKIP_REASONS) skippedReasons.push(problem);
  }
  return { usable, skipped, skippedReasons };
};

/** Insert fills, rebuild trades, and attach optional manual notes in one transaction. */
export const insertExecutions = (
  accountId: string,
  rows: ImportedExecution[],
  source: ExecutionSource,
  manualNotes?: string,
  options: { preserveFees?: boolean } = {},
): InsertResult => {
  requireValue(
    manualNotes === undefined ||
      (source === "manual" && typeof manualNotes === "string" && manualNotes.length <= 100000),
    "Manual trade notes must be at most 100,000 characters.",
  );
  requireValue(
    db.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, accountId)).get(),
    "Account not found.",
  );
  const partition = partitionExecutions(rows, source);
  const { skipped, skippedReasons } = partition;
  // A manual trade lists each leg once, so identical legs (say two profit
  // targets filled at the same price in the same minute) are separate fills.
  // Numbering them here keeps every leg; resubmitting the same form still
  // deduplicates, because the copies number the same way again.
  const usable = source === "manual" ? numberIdenticalFills(partition.usable) : partition.usable;
  requireValue(
    !usable.some((row) => row.ninjaTrader || row.importMetadata?.group?.startsWith("ninjatrader")),
    "NinjaTrader fills require the reviewed import endpoint.",
  );
  let inserted = 0;
  let duplicates = 0;
  const createdAt = nowIso();
  const defaults = getJournalDefaults();
  const note = manualNotes?.trim() ? manualNotes : undefined;

  db.transaction((tx) => {
    const positionErrors = positionImportErrors(accountId, usable);
    requireValue(positionErrors.length === 0, positionErrors.join(" "));
    if (source === "import") {
      const existingHashes = new Set(
        tx
          .select({ hash: executions.contentHash })
          .from(executions)
          .where(and(eq(executions.accountId, accountId), eq(executions.source, "import")))
          .all()
          .map((row) => row.hash),
      );
      for (const row of usable) {
        if (existingHashes.has(executionHash(row))) continue;
        const candidates = [row.legacyExecutedAt, row.executedAt.replace(/\.\d{3}Z$/, ".000Z")];
        requireValue(
          !candidates.some(
            (executedAt) =>
              executedAt &&
              executedAt !== row.executedAt &&
              existingHashes.has(executionHash({ ...row, executedAt })),
          ),
          "Matching imported fills have timestamps from an older parser or indistinguishable whole-second executions. Import the complete corrected history into a new journal account and compare it before retiring the old account; nothing was saved.",
        );
      }
    }
    const noteExecutionIds = new Set<string>();
    for (const row of usable) {
      const id = newId();
      const contentHash = executionHash(row);
      const result = tx
        .insert(executions)
        .values({
          id,
          accountId,
          symbol: row.symbol,
          side: row.side,
          quantity: row.quantity,
          price: row.price,
          fee:
            row.importMetadata?.preserveFee || options.preserveFees
              ? row.fee
              : defaultFee(row.fee, row.quantity, accountId, row.symbol, defaults),
          executedAt: row.executedAt,
          assetClass: row.assetClass ?? null,
          source,
          importMetadataJson: row.importMetadata ? JSON.stringify(row.importMetadata) : null,
          contentHash,
          createdAt,
        })
        .onConflictDoNothing()
        .run();
      if (result.changes > 0) {
        inserted++;
        if (note) noteExecutionIds.add(id);
      } else {
        duplicates++;
        if (note) {
          const existing = tx
            .select({ id: executions.id })
            .from(executions)
            .where(
              and(eq(executions.accountId, accountId), eq(executions.contentHash, contentHash)),
            )
            .get();
          if (existing) noteExecutionIds.add(existing.id);
        }
      }
    }
    if (inserted > 0) rebuildAccount(accountId);
    if (note) {
      const affected = tx
        .select({
          key: trades.key,
          notes: trades.notes,
          executionIdsJson: trades.executionIdsJson,
        })
        .from(trades)
        .where(eq(trades.accountId, accountId))
        .all();
      for (const trade of affected) {
        const ids = JSON.parse(trade.executionIdsJson) as string[];
        if (!ids.some((id) => noteExecutionIds.has(id))) continue;
        // Keep prior annotations when these fills extend or close an existing position.
        // Retrying the same submission must not append the note a second time.
        if (trade.notes === note || trade.notes?.endsWith(`\n\n${note}`)) continue;
        const notes = trade.notes?.trim() ? `${trade.notes}\n\n${note}` : note;
        requireValue(
          notes.length <= 100000,
          "Combined trade notes must be at most 100,000 characters.",
        );
        tx.update(trades).set({ notes }).where(eq(trades.key, trade.key)).run();
      }
    }
  });

  return { inserted, duplicates, skipped, skippedReasons };
};

export const deleteExecutionsForTrades = (accountId: string, executionIds: string[]): void => {
  if (executionIds.length === 0) return;
  db.delete(executions)
    .where(and(eq(executions.accountId, accountId), inArray(executions.id, executionIds)))
    .run();
  rebuildAccount(accountId);
};

export const listExecutions = (accountId: string, ids?: string[]) => {
  if (ids && ids.length > 0) {
    return db
      .select()
      .from(executions)
      .where(and(eq(executions.accountId, accountId), inArray(executions.id, ids)))
      .all();
  }
  return db.select().from(executions).where(eq(executions.accountId, accountId)).all();
};

export interface ImportPreviewSummary {
  newExecutions: number;
  duplicateExecutions: number;
  nearDuplicates: number;
  nearDuplicateSymbols: string[];
  unmappedPrefixedSymbols: string[];
  skipped: number;
  skippedReasons: string[];
}

/** Dry-run dedup check against an account without writing anything to SQLite. */
export const previewExecutions = (
  accountId: string,
  rows: ImportedExecution[],
): ImportPreviewSummary => {
  const { usable, skipped, skippedReasons } = partitionExecutions(rows, "import");
  const existingRows = db
    .select({
      contentHash: executions.contentHash,
      symbol: executions.symbol,
      side: executions.side,
      quantity: executions.quantity,
      price: executions.price,
      executedAt: executions.executedAt,
    })
    .from(executions)
    .where(and(eq(executions.accountId, accountId), eq(executions.source, "import")))
    .all();

  const existingHashes = new Set(existingRows.map((r) => r.contentHash));
  const existingFingerprints = new Map<string, Set<string>>();
  for (const r of existingRows) {
    const fp = `${r.side}|${Number(r.quantity).toFixed(8)}|${Number(r.price).toFixed(8)}|${r.executedAt}`;
    if (!existingFingerprints.has(fp)) existingFingerprints.set(fp, new Set());
    existingFingerprints.get(fp)!.add(r.symbol);
  }

  let newExecutions = 0;
  let duplicateExecutions = 0;
  let nearDuplicates = 0;
  const nearDuplicateSymbols = new Set<string>();
  const unmappedPrefixedSymbols = new Set<string>();

  for (const row of usable) {
    if (row.symbol.includes(":")) {
      unmappedPrefixedSymbols.add(row.symbol);
    }
    const hash = executionHash(row);
    if (existingHashes.has(hash)) {
      duplicateExecutions++;
      continue;
    }
    newExecutions++;
    existingHashes.add(hash);
    const fp = `${row.side}|${Number(row.quantity).toFixed(8)}|${Number(row.price).toFixed(8)}|${row.executedAt}`;
    const matchedSymbols = existingFingerprints.get(fp);
    if (matchedSymbols && matchedSymbols.size > 0) {
      nearDuplicates++;
      for (const s of matchedSymbols) nearDuplicateSymbols.add(`${row.symbol} ↔ ${s}`);
    }
  }

  return {
    newExecutions,
    duplicateExecutions,
    nearDuplicates,
    nearDuplicateSymbols: [...nearDuplicateSymbols].slice(0, 10),
    unmappedPrefixedSymbols: [...unmappedPrefixedSymbols].slice(0, 10),
    skipped,
    skippedReasons,
  };
};
