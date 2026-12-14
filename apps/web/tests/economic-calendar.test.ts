import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  clearEconomicCalendarCache,
  groupEventsByDate,
  normalizeEconomicEvents,
} from "../src/lib/economic-calendar";
import { GET } from "../src/app/api/economic-calendar/route";

beforeEach(() => {
  clearEconomicCalendarCache();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const sampleFeed = {
  result: [
    {
      id: "ev-1",
      title: "CPI m/m",
      currency: "USD",
      date: "2026-12-15T13:30:00Z",
      importance: 1,
      forecast: "0.3%",
      previous: "0.2%",
      actual: null,
    },
    {
      id: "ev-2",
      title: "Retail Sales m/m",
      currency: "GBP",
      date: "2026-12-15T07:00:00Z",
      importance: 0,
      forecast: "0.4%",
      previous: "-0.1%",
      actual: "0.5%",
    },
  ],
};

it("normalizes TradingView economic calendar events into the user timezone and filters by importance", () => {
  const events = normalizeEconomicEvents(sampleFeed, "Europe/Berlin");
  expect(events).toHaveLength(2);
  expect(events[0]).toMatchObject({
    currency: "GBP",
    date: "2026-12-15",
    time: "08:00",
    impact: "Medium",
    actual: "0.5%",
  });
  expect(events[1]).toMatchObject({
    currency: "USD",
    date: "2026-12-15",
    time: "14:30",
    impact: "High",
  });

  const highOnly = groupEventsByDate(events, "high");
  expect(highOnly["2026-12-15"]).toHaveLength(1);
  expect(highOnly["2026-12-15"]![0]!.title).toBe("CPI m/m");

  const mediumAndHigh = groupEventsByDate(events, "medium");
  expect(mediumAndHigh["2026-12-15"]).toHaveLength(2);
  expect(groupEventsByDate(events, "off")).toEqual({});
});

it("caches the monthly feed and gracefully falls back to empty list on upstream error", async () => {
  vi.stubEnv("JOURNAL_PASSWORD", "");
  const fetcher = vi.fn(async () => Response.json(sampleFeed));
  vi.stubGlobal("fetch", fetcher);

  const res1 = await GET(
    new Request("http://localhost/api/economic-calendar?year=2026&month=12&timeZone=Europe/Berlin"),
  );
  expect(res1.status).toBe(200);
  expect((await res1.json()).events).toHaveLength(2);

  const res2 = await GET(
    new Request(
      "http://localhost/api/economic-calendar?year=2026&month=12&timeZone=America/New_York",
    ),
  );
  expect(res2.status).toBe(200);
  expect(fetcher).toHaveBeenCalledTimes(1);

  clearEconomicCalendarCache();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("error", { status: 503 })),
  );
  const res3 = await GET(
    new Request("http://localhost/api/economic-calendar?year=2026&month=12&timeZone=UTC"),
  );
  expect(res3.status).toBe(200);
  expect((await res3.json()).events).toHaveLength(0);
});
