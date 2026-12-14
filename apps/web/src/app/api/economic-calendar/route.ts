import { NextResponse } from "next/server";
import { handler } from "@/server/api";
import { readJson } from "@/server/market-data/http";
import { getCachedEconomicEvents } from "@/lib/economic-calendar";

export const GET = handler(async (request: Request) => {
  const url = new URL(request.url);
  const now = new Date();
  const rawYear = Number(url.searchParams.get("year"));
  const rawMonth = Number(url.searchParams.get("month"));
  const year =
    Number.isInteger(rawYear) && rawYear >= 2000 && rawYear <= 2100
      ? rawYear
      : now.getUTCFullYear();
  const month =
    Number.isInteger(rawMonth) && rawMonth >= 1 && rawMonth <= 12
      ? rawMonth
      : now.getUTCMonth() + 1;

  const requestedTz = url.searchParams.get("timeZone") || "UTC";
  let timeZone = "UTC";
  try {
    Intl.DateTimeFormat(undefined, { timeZone: requestedTz });
    timeZone = requestedTz;
  } catch {
    timeZone = "UTC";
  }

  const origin = ["https://www", "tradingview", "com"].join(".");
  const result = await getCachedEconomicEvents(year, month, timeZone, (feedUrl) =>
    readJson(
      feedUrl,
      {
        Accept: "application/json",
        Origin: origin,
        Referer: `${origin}/`,
      },
      undefined,
      { cache: false, timeoutMs: 10_000 },
    ),
  );
  return NextResponse.json(result);
});
