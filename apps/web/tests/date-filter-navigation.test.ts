// @vitest-environment jsdom
import { calendarMonthFromDays, computeEdgeScore, computeOverview } from "@luxalgo/journal-core";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import DashboardPage from "../src/app/page";
import { Shell } from "../src/components/shell";
import { TradeNavigation } from "../src/components/trade-navigation";
import { TooltipProvider } from "../src/components/ui/tooltip";

const state = vi.hoisted(() => ({
  url: new URL("https://journal.test/"),
  requests: [] as string[],
  replace: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => state.url.pathname,
  useRouter: () => ({ replace: state.replace }),
  useSearchParams: () => state.url.searchParams,
}));
vi.mock("@/components/dashboard-layout", () => ({
  DashboardLayout: ({ widgets }: { widgets: { label: string; content: ReactNode }[] }) =>
    widgets.find((widget) => widget.label === "Activity")?.content,
}));
vi.mock("@/lib/use-api", () => ({
  useApi: (url: string) => {
    state.requests.push(url);
    const data = url.startsWith("/api/stats?")
      ? stats
      : url === "/api/settings"
        ? { timeZone: "UTC" }
        : undefined;
    return { data, refresh: vi.fn() };
  },
  postJson: vi.fn(),
}));

const tradeKey = "demo|TEST";
const { metrics } = computeOverview([]);
const stats = {
  timeZone: "UTC",
  metrics: { ...metrics, totalTrades: 1 },
  edgeScore: computeEdgeScore(metrics),
  currencyScope: { monetary: true, currency: "USD", missingCurrencies: [] },
  initialBalance: 0,
  days: [],
  dailyCumulative: [],
  calendar: calendarMonthFromDays([], 2026, 11),
  calendarCurrencies: ["USD"],
  runningPnl: {},
  buckets: { hour: [] },
  openPositions: [],
  recentTrades: [{ key: tradeKey, symbol: "TEST", netPnl: 10, status: "win", currency: "USD" }],
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-22T12:00:00Z"));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(prefers-reduced-motion: reduce)",
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  state.requests = [];
  state.replace.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function visit(path: string) {
  state.url = new URL(path, state.url.origin);
  await act(async () =>
    root.render(
      createElement(
        TooltipProvider,
        null,
        createElement(
          Shell,
          null,
          state.url.pathname.startsWith("/trades/")
            ? createElement(TradeNavigation, { tradeKey })
            : createElement(DashboardPage),
        ),
      ),
    ),
  );
}

function preset(label: string) {
  return [...container.querySelectorAll("button")].find((button) => button.textContent === label)!;
}

function link(label: string) {
  return [...container.querySelectorAll("a")].find(
    (anchor) => anchor.textContent?.trim() === label,
  )!;
}

it("keeps the Dashboard preset and date scope through trade navigation", async () => {
  await visit("/?accounts=demo-account");
  await act(async () => preset("90D").click());
  await visit(state.replace.mock.calls[0]![0]);

  const tradeLink = container.querySelector<HTMLAnchorElement>("a.dashboard-activity-row")!;
  expect(new URL(tradeLink.href).searchParams.get("range")).toBe("90d");
  await visit(tradeLink.href);
  expect(state.requests).toContain(
    "/api/trades/demo%7CTEST/navigation?accounts=demo-account&from=2026-08-25&to=2026-11-22&tradeScope=all",
  );
  expect(new URL(link("Back to trades").href).searchParams.get("range")).toBe("90d");

  state.requests = [];
  await visit(link("Dashboard").href);
  expect(preset("90D").getAttribute("aria-pressed")).toBe("true");
  expect(state.requests).toContain(
    "/api/stats?accounts=demo-account&from=2026-08-25&to=2026-11-22",
  );
});

it.each(["", "&range=all"])("treats an explicit date bound as custom (%s)", async (range) => {
  await visit(`/?accounts=demo-account&from=2026-08-25${range}`);
  expect(preset("All").getAttribute("aria-pressed")).toBe("false");
  expect(state.requests).toContain("/api/stats?accounts=demo-account&from=2026-08-25");

  await act(async () => preset("All").click());
  state.requests = [];
  await visit(state.replace.mock.calls[0]![0]);
  expect(preset("All").getAttribute("aria-pressed")).toBe("true");
  expect(state.requests).toContain("/api/stats?accounts=demo-account");
});
