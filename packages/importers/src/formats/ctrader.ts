import { hasHeaders, headerKey, parseCsv, pick, toRecords, type Row } from "../csv";
import { parseTimestamp } from "../dates";
import { parseMoney, parseQuantity } from "../numbers";
import {
  tradeToExecutions,
  type ImportFormat,
  type ImportOptions,
  type ImportedExecution,
  type ParsedImport,
} from "../types";

type DateOrder = "dmy" | "mdy";

/** A time column: its header key, and the UTC offset its header states, if any. */
interface TimeColumn {
  key: string;
  offsetMinutes?: number;
}

const DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\b/;

/**
 * "Opening time (UTC+11)" states the offset of every time in the column. It is
 * read from the raw header, because headerKey drops the sign.
 */
const timeColumn = (headers: string[], name: string): TimeColumn | undefined => {
  const header = headers.find((candidate) => headerKey(candidate).startsWith(name));
  if (header === undefined) return undefined;
  const key = headerKey(header);
  const match = header.match(/\(\s*(?:UTC|GMT)\s*(?:([+-])\s*(\d{1,2})(?::?(\d{2}))?)?\s*\)/i);
  if (!match) return { key };
  const minutes = Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0);
  return { key, offsetMinutes: match[1] === "-" ? -minutes : minutes };
};

/** The currency rides in the header: "Gross AUD", "Net AUD". */
const amountColumn = (headers: string[], name: "gross" | "net"): string | undefined =>
  headers.map(headerKey).find((key) => new RegExp(`^${name}([a-z]{3,5})?$`).test(key));

/** cTrader writes day first. A file whose dates only work month first is read that way. */
const dateOrder = (dates: string[]): { order: DateOrder; proven: boolean } | null => {
  let dayFirst = false;
  let monthFirst = false;
  for (const date of dates) {
    const match = date.match(DATE);
    if (!match) continue;
    if (Number(match[1]) > 12) dayFirst = true;
    if (Number(match[2]) > 12) monthFirst = true;
  }
  if (dayFirst && monthFirst) return null;
  return { order: monthFirst ? "mdy" : "dmy", proven: dayFirst || monthFirst };
};

const readTime = (
  value: string | undefined,
  column: TimeColumn,
  order: DateOrder,
  options: ImportOptions,
): string | null => {
  const text = value?.replace(DATE, (_date, first: string, second: string, year: string) => {
    const [month, day] = order === "dmy" ? [second, first] : [first, second];
    return `${year}-${month}-${day}`;
  });
  if (column.offsetMinutes === undefined) return parseTimestamp(text, options.timeZone);
  const wallClock = parseTimestamp(text, "UTC");
  return wallClock && new Date(Date.parse(wallClock) - column.offsetMinutes * 60_000).toISOString();
};

/**
 * cTrader account statement CSV: one row per closing
 * deal, with the entry it closed. Rows carry no position ID, so closes of the
 * same symbol, direction, opening time and entry price are parts of one
 * position. Hedged and overlapping positions stay separate.
 *
 * Quantities are lots, whose size differs by symbol, and P&L is converted to
 * the account currency. Gross is therefore kept as reported instead of being
 * computed from prices.
 */
export const ctrader: ImportFormat = {
  id: "ctrader",
  label: "cTrader (account statement)",
  detect: (headers) =>
    hasHeaders(headers, [
      ["symbol"],
      ["openingdirection"],
      ["entryprice"],
      ["closingprice"],
      ["closingquantity"],
    ]) &&
    Boolean(
      timeColumn(headers, "openingtime") &&
      timeColumn(headers, "closingtime") &&
      amountColumn(headers, "gross") &&
      amountColumn(headers, "net"),
    ),
  parse: (content, options): ParsedImport => {
    const table = parseCsv(content);
    const headers = table[0] ?? [];
    const opening = timeColumn(headers, "openingtime")!;
    const closing = timeColumn(headers, "closingtime")!;
    const grossKey = amountColumn(headers, "gross")!;
    const netKey = amountColumn(headers, "net")!;
    // Rows without a direction are layout, such as totals.
    const rows = toRecords(table).filter((row) => row.openingdirection);
    const dates = dateOrder(
      rows.flatMap((row) => [row[opening.key] ?? "", row[closing.key] ?? ""]),
    );

    const executions: ImportedExecution[] = [];
    const copies = new Map<string, number>();
    let unreadable = 0;

    const readRow = (row: Row, order: DateOrder): ImportedExecution[] | null => {
      const direction = { buy: "long", sell: "short" }[row.openingdirection!.toLowerCase()] as
        "long" | "short" | undefined;
      const symbol = pick(row, ["symbol"]);
      const quantity = parseQuantity(row.closingquantity?.replace(/\s*[a-z]+$/i, ""));
      const entryPrice = parseMoney(row.entryprice);
      const exitPrice = parseMoney(row.closingprice);
      const openedAt = readTime(row[opening.key], opening, order, options);
      const closedAt = readTime(row[closing.key], closing, order, options);
      const gross = parseMoney(row[grossKey]);
      const net = parseMoney(row[netKey]);
      if (
        !direction ||
        !symbol ||
        !openedAt ||
        !closedAt ||
        closedAt < openedAt ||
        !(quantity > 0) ||
        ![entryPrice, exitPrice, gross, net].every(Number.isFinite)
      )
        return null;

      // Net is Gross after swaps, commission and conversion. When they add up to
      // a credit, it belongs to the result: a fee can't be negative.
      const costs = Math.round((gross - net) * 100) / 100;
      const [entry, exit] = tradeToExecutions({
        symbol,
        direction,
        quantity,
        entryPrice,
        exitPrice,
        openedAt,
        closedAt,
        fees: Math.max(costs, 0),
      });
      const group = `ctrader:${JSON.stringify([symbol, direction, openedAt, entryPrice])}`;
      const close = JSON.stringify([closedAt, exitPrice, quantity]);
      const copy = copies.get(group + close) ?? 0;
      copies.set(group + close, copy + 1);
      entry.importMetadata = { id: `entry:${close}:${copy}`, group, order: 0, preserveFee: true };
      exit.importMetadata = {
        id: `exit:${close}:${copy}`,
        group,
        order: 1,
        preserveFee: true,
        reportedGrossPnl: costs < 0 ? net : gross,
      };
      return [entry, exit];
    };

    if (dates) {
      for (const row of rows) {
        const fills = readRow(row, dates.order);
        if (fills) executions.push(...fills);
        else unreadable++;
      }
    }

    const errors: string[] = [];
    if (!dates)
      errors.push(
        "This cTrader statement mixes day-first and month-first dates. Nothing was imported, because its dates cannot be read reliably.",
      );
    if (unreadable)
      errors.push(
        `${unreadable} closed position(s) are missing a readable direction, time, quantity, price, gross or net amount. Nothing was imported, because the totals would be incomplete.`,
      );
    if (!rows.length) errors.push("This cTrader statement has no closed positions to import.");

    const warnings = [
      "cTrader statements list closed positions. Each row becomes an entry and an exit at the reported prices. Gross and Net are kept as reported in the account currency, because lot sizes and conversion rates are not in the file. Open positions are not included.",
      opening.offsetMinutes !== undefined && closing.offsetMinutes !== undefined
        ? "Times use the UTC offset in the column headers. The statement timezone does not shift them."
        : "The column headers state no UTC offset, so times are read in the statement timezone. Check the preview times.",
    ];
    if (dates && !dates.proven && rows.length)
      warnings.push(
        "Every date in this file could be day-first or month-first. They were read day-first, as cTrader writes them. Check the preview dates.",
      );
    return {
      format: "ctrader",
      executions,
      skippedRows: unreadable,
      warnings,
      ...(errors.length ? { errors } : {}),
    };
  },
};
