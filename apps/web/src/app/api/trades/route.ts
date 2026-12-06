import { readFilters } from "@luxalgo/journal-core";
import { computeMetrics } from "@luxalgo/journal-core";
import { asc } from "drizzle-orm";
import { accounts, db } from "@/db";
import { handler, ok } from "@/server/api";
import { currencyProjection } from "@/server/currency-conversion";
import { getCurrencyConversion, getTimeZone } from "@/server/settings";
import { queryTrades, type TradeFilters } from "@/server/trades-query";

const filtersFrom = (url: URL): TradeFilters => readFilters(url.searchParams);

export const GET = handler(async (request: Request) => {
  const url = new URL(request.url);
  const filters = filtersFrom(url);
  const { rows, trades } = queryTrades(filters);
  const accountRows = db.select().from(accounts).orderBy(asc(accounts.createdAt)).all();
  const selected = filters.accounts
    ? accountRows.filter((a) =>
        filters
          .accounts!.split(",")
          .map((id) => id.trim())
          .includes(a.id),
      )
    : accountRows;
  const { trades: projectedTrades, scope: currencyScope } = currencyProjection(
    trades,
    selected,
    getCurrencyConversion(),
  );
  const timeZone = getTimeZone();
  const metrics = computeMetrics(projectedTrades, { timeZone });
  const listView = url.searchParams.get("view") === "list";
  return ok({
    timeZone,
    displayCurrency: currencyScope.currency ?? undefined,
    trades: rows.map((row, index) => {
      const { notes, exitsJson, executionIdsJson, tagsJson, mistakesJson, ...summary } = row;
      return {
        ...(listView ? summary : row),
        notes: notes ?? null,
        contractMultiplier: trades[index]?.contractMultiplier ?? null,
        tags: trades[index]?.annotations?.tags ?? [],
        mistakes: trades[index]?.annotations?.mistakes ?? [],
        reviewed: row.reviewedAt !== null,
      };
    }),
    metrics,
  });
});

