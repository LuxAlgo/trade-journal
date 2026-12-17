import { afterAll, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const scratch = mkdtempSync(join(tmpdir(), "journal-ctrader-"));
vi.stubEnv("JOURNAL_DATA_DIR", scratch);
vi.stubEnv("JOURNAL_PASSWORD", "");
const { db, accounts, trades } = await import("../src/db");
const { GET, POST } = await import("../src/app/api/import/route");

afterAll(() => {
  db.$client.close();
  vi.unstubAllEnvs();
  rmSync(scratch, { recursive: true, force: true });
});

const HEADER = `"Symbol","Opening direction","Opening time (UTC+11)","Closing time (UTC+11)","Entry price","Closing price","Closing Quantity","Swaps","Broker commission","Conversion fee","Gross AUD","Net AUD","Balance AUD"`;
const FIRST = `"NAS100","Buy","15/12/2026 01:00:31.676","15/12/2026 01:00:51.459","20000.0","20010.0","50.00 Lots","0.00","0.00","0.00","750.00","750.00","100\u00a0750.00"`;
const SECOND = `"XAUUSD","Sell","16/12/2026 09:30:00.000","16/12/2026 10:00:00.000","3000.50","3005.50","2.00 Lots","0.00","-7.00","0.00","-1\u00a0520.00","-1\u00a0527.00","99\u00a0223.00"`;

it("previews and commits a cTrader statement, and a later overlapping export adds only new positions", async () => {
  db.insert(accounts)
    .values({ id: "ct", name: "cTrader", kind: "import", createdAt: "2026-01-01" })
    .run();
  const upload = async (mode: "preview" | "commit", rows: string[], timeZone = "UTC") =>
    (
      await POST(
        new Request("http://localhost/api/import", {
          method: "POST",
          body: JSON.stringify({
            mode,
            accountId: "ct",
            timeZone,
            content: [HEADER, ...rows].join("\n"),
          }),
        }),
      )
    ).json();

  expect((await (await GET()).json()).formats).toContainEqual({
    id: "ctrader",
    label: "cTrader (account statement)",
  });
  const preview = await upload("preview", [FIRST]);
  expect(preview).toMatchObject({ detected: "ctrader", totals: { executions: 2, skippedRows: 0 } });
  expect(preview.errors).toBeUndefined();
  expect(await upload("commit", [FIRST])).toMatchObject({ inserted: 2, duplicates: 0 });
  expect(await upload("commit", [SECOND, FIRST], "Australia/Sydney")).toMatchObject({
    inserted: 2,
    duplicates: 2,
  });
  expect(
    db
      .select()
      .from(trades)
      .all()
      .map((trade) => [trade.symbol, trade.status, trade.netPnl])
      .sort(),
  ).toEqual([
    ["NAS100", "win", 750],
    ["XAUUSD", "loss", -1527],
  ]);
});
