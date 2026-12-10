import { db } from "@/db";
import { handler, ok } from "@/server/api";

export interface TagSuggestion {
  value: string;
  totalCount: number;
  symbolCount: number;
}

const parseJsonArray = (raw: string | null): string[] => {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      : [];
  } catch {
    return [];
  }
};

export const GET = handler((request: Request) => {
  const symbol = new URL(request.url).searchParams.get("symbol")?.trim().toUpperCase() ?? "";
  const rows = db.$client
    .prepare("SELECT symbol, tags_json AS tagsJson, mistakes_json AS mistakesJson FROM trades")
    .all() as { symbol: string; tagsJson: string | null; mistakesJson: string | null }[];

  const collect = (pick: (row: (typeof rows)[number]) => string[]): TagSuggestion[] => {
    const map = new Map<string, TagSuggestion>();
    for (const row of rows) {
      const sameSymbol = symbol.length > 0 && row.symbol.trim().toUpperCase() === symbol;
      const seenInTrade = new Set<string>();
      for (const rawItem of pick(row)) {
        const value = rawItem.trim();
        const key = value.toLowerCase();
        if (!value || seenInTrade.has(key)) continue;
        seenInTrade.add(key);
        const existing = map.get(key);
        if (existing) {
          existing.totalCount += 1;
          if (sameSymbol) existing.symbolCount += 1;
        } else {
          map.set(key, {
            value,
            totalCount: 1,
            symbolCount: sameSymbol ? 1 : 0,
          });
        }
      }
    }
    return [...map.values()].sort(
      (a, b) =>
        b.symbolCount - a.symbolCount ||
        b.totalCount - a.totalCount ||
        a.value.localeCompare(b.value),
    );
  };

  return ok({
    tags: collect((r) => parseJsonArray(r.tagsJson)),
    mistakes: collect((r) => parseJsonArray(r.mistakesJson)),
  });
});
