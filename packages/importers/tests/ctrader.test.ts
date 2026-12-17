import { describe, expect, it } from "vitest";
import { buildRoundTrips } from "@luxalgo/journal-core";
import { detectFormat, parseAuto } from "../src/detect";
import type { ParsedImport } from "../src/types";

// Synthetic positions in the layout of a real cTrader export, including its
// no-break spaces as thousands separators.
const header = (offset = " (UTC+11)") =>
  `"Symbol","Opening direction","Opening time${offset}","Closing time${offset}","Entry price","Closing price","Closing Quantity","Swaps","Broker commission","Conversion fee","Gross AUD","Net AUD","Balance AUD"`;
const line = (...cells: string[]) => cells.map((cell) => `"${cell}"`).join(",");
const csv = (rows: string[], offset?: string) => [header(offset), ...rows].join("\n") + "\n";

const LONG = line("NAS100", "Buy", "01/12/2026 01:00:31.676", "01/12/2026 01:00:51.459", "20000.0", "20010.0", "50.00 Lots", "0.00", "0.00", "0.00", "750.00", "750.00", "100 750.00"); // prettier-ignore
const SHORT_LOSS = line("XAUUSD", "Sell", "15/12/2026 09:30:00.000", "16/12/2026 10:00:00.000", "3000.50", "3005.50", "2.00 Lots", "-12.50", "-7.00", "-3.00", "-1 520.00", "-1 542.50", "99 207.50"); // prettier-ignore

const trips = (parsed: ParsedImport) =>
  buildRoundTrips(
    parsed.executions.map((execution, index) => ({
      ...execution,
      id: `e${index}`,
      accountId: "a",
      source: "import" as const,
    })),
  );

describe("cTrader statements import as closed positions", () => {
  it("is detected and keeps the reported gross, costs and net in the account currency", () => {
    const file = csv([LONG, SHORT_LOSS]);
    expect(detectFormat(file)?.id).toBe("ctrader");
    const parsed = parseAuto(file)!;
    expect(parsed.errors).toBeUndefined();
    expect(parsed.skippedRows).toBe(0);
    expect(trips(parsed)).toMatchObject([
      { symbol: "NAS100", direction: "long", quantity: 50, grossPnl: 750, fees: 0, netPnl: 750 },
      { symbol: "XAUUSD", direction: "short", grossPnl: -1520, fees: 22.5, netPnl: -1542.5 },
    ]);
  });

  it("reads dates day first and applies the header's UTC offset, not the statement timezone", () => {
    const opened = (offset: string, timeZone?: string) =>
      parseAuto(csv([LONG], offset), { timeZone })!.executions[0]!.executedAt;
    expect(opened(" (UTC+11)", "America/New_York")).toBe("2026-11-30T14:00:31.676Z");
    expect(opened(" (UTC-5)")).toBe("2026-12-01T06:00:31.676Z");
    expect(opened(" (UTC+05:30)")).toBe("2026-11-30T19:30:31.676Z");
    expect(opened(" (UTC)", "Australia/Sydney")).toBe("2026-12-01T01:00:31.676Z");
    expect(opened("", "Australia/Sydney")).toBe("2026-11-30T14:00:31.676Z");
  });

  it("reads month-first dates when the file proves them, and says when nothing does", () => {
    const monthFirst = SHORT_LOSS.replace("15/12/2026", "12/15/2026").replace(
      "16/12/2026",
      "12/16/2026",
    );
    const usual = parseAuto(csv([LONG, SHORT_LOSS]))!;
    expect(usual.warnings.join(" ")).not.toMatch(/day-first or month-first/);
    expect(parseAuto(csv([monthFirst]))!.executions[0]!.executedAt).toBe(
      "2026-12-14T22:30:00.000Z",
    );
    expect(parseAuto(csv([LONG]))!.warnings.join(" ")).toMatch(/day-first or month-first/);
    const mixed = parseAuto(csv([SHORT_LOSS, monthFirst]))!;
    expect(mixed.errors?.[0]).toMatch(/mixes day-first and month-first/);
    expect(mixed.executions).toEqual([]);
  });

  it("keeps overlapping positions apart and joins partial closes of one position", () => {
    const hedge = LONG.replace("Buy", "Sell").replace('"750.00","750.00"', '"-750.00","-750.00"');
    const secondPart = LONG.replace("01:00:51.459", "01:05:00.000")
      .replace("50.00 Lots", "25.00 Lots")
      .replace('"750.00","750.00"', '"400.00","400.00"');
    const result = trips(parseAuto(csv([LONG, hedge, secondPart, LONG]))!);
    expect(result).toHaveLength(2);
    expect(result.find((trip) => trip.direction === "long")).toMatchObject({
      status: "win",
      quantity: 125,
      netPnl: 1900,
    });
    expect(result.find((trip) => trip.direction === "short")).toMatchObject({ netPnl: -750 });
  });

  it("adds a net swap credit to the result instead of storing a negative fee", () => {
    const credit = LONG.replace('"0.00","0.00","0.00","750.00","750.00"', '"5.00","0.00","0.00","750.00","755.00"'); // prettier-ignore
    expect(trips(parseAuto(csv([credit]))!)[0]).toMatchObject({ fees: 0, netPnl: 755 });
  });

  it("blocks the import when a closed position cannot be read", () => {
    for (const broken of [
      LONG.replace("20010.0", ""),
      LONG.replace('"750.00","750.00"', '"750.00","n/a"'),
      LONG.replace("01/12/2026 01:00:51.459", "31/11/2026 01:00:51.459"),
      LONG.replace('"Buy"', '"Hold"'),
    ]) {
      const parsed = parseAuto(csv([SHORT_LOSS, broken]))!;
      expect(parsed.errors?.[0]).toMatch(/1 closed position\(s\) are missing/);
      expect(parsed.skippedRows).toBe(1);
    }
    expect(parseAuto(csv([]))!.errors?.[0]).toMatch(/no closed positions/);
  });
});
