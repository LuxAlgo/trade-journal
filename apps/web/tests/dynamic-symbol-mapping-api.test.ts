import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const originalDir = process.env.JOURNAL_DATA_DIR;
const scratch = mkdtempSync(join(tmpdir(), "journal-symbol-map-"));
process.env.JOURNAL_DATA_DIR = scratch;

const { db, accounts, trades, executions, settings } = await import("../src/db");
const { insertExecutions } = await import("../src/server/executions");
const { getJournalDefaults, setSetting } = await import("../src/server/settings");
const { POST } = await import("../src/app/api/trades/[key]/market-data/route");

beforeEach(() => {
  vi.stubEnv("JOURNAL_PASSWORD", "");
  vi.stubEnv("OANDA_API_TOKEN", "test-oanda-token");
  vi.stubEnv("OANDA_ENVIRONMENT", "practice");
  vi.stubEnv("OANDA_ACCOUNT_ID", "101-001-123456-001");
  db.delete(trades).run();
  db.delete(executions).run();
  db.delete(accounts).run();
  db.delete(settings).run();
  db.insert(accounts)
    .values({
      id: "acc-1",
      name: "OANDA Demo",
      kind: "manual",
      currency: "USD",
      createdAt: "2026-01-01",
    })
    .run();
});

afterAll(() => {
  db.$client.close();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  if (originalDir === undefined) delete process.env.JOURNAL_DATA_DIR;
  else process.env.JOURNAL_DATA_DIR = originalDir;
  rmSync(scratch, { recursive: true, force: true });
});

function seedTrade(symbol: string, openedAt: string, closedAt: string): string {
  insertExecutions(
    "acc-1",
    [
      { symbol, side: "buy", quantity: 10000, price: 1.1, fee: 0, executedAt: openedAt },
      { symbol, side: "sell", quantity: 10000, price: 1.102, fee: 0, executedAt: closedAt },
    ],
    "manual",
  );
  return db.select().from(trades).all()[0]!.key;
}

function mockOandaCandles(instrument: string, times: number[]) {
  const fetcher = vi.fn(async (_input: string | URL | Request) =>
    Response.json({
      instrument,
      granularity: "M1",
      candles: times.map((t) => ({
        complete: true,
        time: new Date(t).toISOString(),
        volume: 10,
        mid: { o: "1.1000", h: "1.1025", l: "1.0995", c: "1.1020" },
      })),
    }),
  );
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

it("maps raw broker symbols dynamically for market data without mutating trade.symbol", async () => {
  const openedAt = "2026-10-01T10:00:00.000Z";
  const closedAt = "2026-10-01T10:03:00.000Z";
  const key = seedTrade("OANDA:EURUSD", openedAt, closedAt);
  setSetting(
    "journalDefaults",
    JSON.stringify({
      breakeven: 0,
      breakevenMode: "money",
      feeRules: [],
      riskRules: [],
      symbolRules: [{ id: "r-1", accountId: "", fromSymbol: "OANDA:EURUSD", toSymbol: "EUR_USD" }],
    }),
  );

  const start = Date.parse(openedAt);
  const fetcher = mockOandaCandles("EUR_USD", [start, start + 60_000, start + 120_000]);

  const response = await POST(
    new Request(`http://localhost/api/trades/${encodeURIComponent(key)}/market-data`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: "oanda",
        symbol: "OANDA:EURUSD",
        resolution: "1m",
        basisConfirmed: false,
      }),
    }),
    { params: Promise.resolve({ key }) },
  );

  expect(response.status).toBe(200);
  expect(fetcher).toHaveBeenCalledTimes(1);
  const [url] = fetcher.mock.calls[0]!;
  expect(String(url)).toContain("/instruments/EUR_USD/candles");

  const storedTrade = db.select().from(trades).all()[0]!;
  expect(storedTrade.symbol).toBe("OANDA:EURUSD");
  expect(getJournalDefaults().symbolRules).toHaveLength(1);
});

it("supports same-minute scalp trades and auto-saves confirmed symbol mappings", async () => {
  const ts = "2026-10-02T14:15:00.000Z";
  const key = seedTrade("OANDA:NZDUSD", ts, ts);

  const start = Date.parse(ts);
  const fetcher = mockOandaCandles("NZD_USD", [start]);

  const response = await POST(
    new Request(`http://localhost/api/trades/${encodeURIComponent(key)}/market-data`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: "oanda",
        symbol: "NZD_USD",
        resolution: "1m",
        basisConfirmed: true,
      }),
    }),
    { params: Promise.resolve({ key }) },
  );

  expect(response.status).toBe(200);
  expect(fetcher).toHaveBeenCalledTimes(1);
  const [url] = fetcher.mock.calls[0]!;
  expect(String(url)).toContain("/instruments/NZD_USD/candles");

  const rules = getJournalDefaults().symbolRules;
  expect(rules).toHaveLength(1);
  expect(rules[0]).toMatchObject({
    accountId: "",
    fromSymbol: "OANDA:NZDUSD",
    toSymbol: "NZD_USD",
  });
});
