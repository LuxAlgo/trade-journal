import { describe, expect, it, beforeEach } from "vitest";
import { db } from "@/db";
import { GET } from "@/app/api/trades/tags/route";

describe("GET /api/trades/tags", () => {
  beforeEach(() => {
    db.$client.exec("DELETE FROM trades");
    db.$client.exec("DELETE FROM accounts");
    db.$client
      .prepare(
        "INSERT INTO accounts (id, name, kind, created_at) VALUES ('acc1', 'Test', 'manual', '2026-01-01T00:00:00Z')",
      )
      .run();
    const insert = db.$client.prepare(`
      INSERT INTO trades (
        key, account_id, symbol, direction, status, opened_at, quantity, open_quantity,
        avg_entry, gross_pnl, fees, net_pnl, execution_count, execution_ids_json, exits_json,
        tags_json, mistakes_json
      ) VALUES (?, 'acc1', ?, 'long', 'closed', '2026-01-01T10:00:00Z', 1, 0, 100, 10, 0, 10, 2, '[]', '[]', ?, ?)
    `);
    insert.run(
      "t1",
      "EUR_USD",
      JSON.stringify(["london-open", "breakout"]),
      JSON.stringify(["late-entry"]),
    );
    insert.run("t2", "EUR_USD", JSON.stringify(["london-open"]), JSON.stringify([]));
    insert.run(
      "t3",
      "XAU_USD",
      JSON.stringify(["breakout", "gold-sweep"]),
      JSON.stringify(["late-entry"]),
    );
    insert.run("t4", "XAU_USD", JSON.stringify(["breakout"]), JSON.stringify([]));
  });

  it("prioritizes tags used on the requested symbol before global frequency", async () => {
    const res = await GET(new Request("http://localhost/api/trades/tags?symbol=EUR_USD"));
    const body = (await res.json()) as {
      tags: { value: string; totalCount: number; symbolCount: number }[];
      mistakes: { value: string; totalCount: number; symbolCount: number }[];
    };

    expect(body.tags.map((t) => t.value)).toEqual(["london-open", "breakout", "gold-sweep"]);
    expect(body.tags[0]).toEqual({ value: "london-open", totalCount: 2, symbolCount: 2 });
    expect(body.tags[1]).toEqual({ value: "breakout", totalCount: 3, symbolCount: 1 });
    expect(body.mistakes[0]).toEqual({ value: "late-entry", totalCount: 2, symbolCount: 1 });
  });

  it("returns all tags sorted by global count when symbol is omitted", async () => {
    const res = await GET(new Request("http://localhost/api/trades/tags"));
    const body = (await res.json()) as {
      tags: { value: string; totalCount: number; symbolCount: number }[];
    };

    expect(body.tags.map((t) => t.value)).toEqual(["breakout", "london-open", "gold-sweep"]);
    expect(body.tags[0]).toEqual({ value: "breakout", totalCount: 3, symbolCount: 0 });
  });
});
