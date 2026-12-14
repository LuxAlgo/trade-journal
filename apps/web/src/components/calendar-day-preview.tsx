"use client";

import type { CalendarPnlPoint } from "@/lib/calendar-insights";
import type { EconomicEvent } from "@/lib/economic-calendar";
import { cn } from "@/lib/utils";
import { Pnl } from "./pnl";

export function CalendarDayPreview({
  points,
  total,
  trades,
  currency,
  monetary,
  events = [],
}: {
  points: CalendarPnlPoint[];
  total: number;
  trades: number;
  currency: string;
  monetary: boolean;
  events?: EconomicEvent[];
}) {
  const low = Math.min(0, ...points.map((point) => point.cumNetPnl));
  const high = Math.max(0, ...points.map((point) => point.cumNetPnl));
  const y = (value: number) => (high === low ? 50 : 88 - ((value - low) / (high - low)) * 76);
  const baseline = y(0);
  const steps = points
    .map((point, index) => `H${8 + ((index + 1) / points.length) * 248} V${y(point.cumNetPnl)}`)
    .join(" ");
  const line = `M8 ${baseline} ${steps}`;

  return (
    <div className="w-80 max-w-full space-y-2.5">
      {trades > 0 && (
        <div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs">Running P&L</span>
            {monetary ? (
              <Pnl value={total} currency={currency} className="text-sm font-semibold" />
            ) : (
              <span className="text-xs">Multiple currencies</span>
            )}
          </div>
          {monetary && points.length > 0 ? (
            <>
              <svg
                viewBox="0 0 264 100"
                role="img"
                aria-label={`Running net P&L across ${trades} closed trades`}
                className={cn(
                  "journal-calendar-pnl-preview my-2 block w-full",
                  total > 0 ? "text-profit" : total < 0 ? "text-loss" : "text-muted-foreground",
                )}
              >
                <line
                  x1="8"
                  x2="256"
                  y1={baseline}
                  y2={baseline}
                  stroke="var(--border)"
                  strokeDasharray="3 3"
                />
                <path d={`${line} H256 V${baseline} Z`} fill="currentColor" fillOpacity={0.1} />
                <path
                  d={line}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <div className="flex justify-between text-[11px] text-muted-foreground">
                <span>Trade 1</span>
                <span>
                  {trades} trade{trades === 1 ? "" : "s"}
                </span>
              </div>
            </>
          ) : (
            <p className="mt-1 text-xs text-muted-foreground">
              {trades} closed trade{trades === 1 ? "" : "s"}
            </p>
          )}
        </div>
      )}
      {events.length > 0 && (
        <div className={cn("space-y-1.5", trades > 0 && "border-t pt-2")}>
          <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
            Economic events ({events.length})
          </p>
          <ul className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
            {events.map((event) => (
              <li key={event.id} className="space-y-0.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-start gap-1.5">
                    <span
                      className={cn(
                        "mt-1.5 h-2 w-2 shrink-0 rounded-full",
                        event.impact === "High"
                          ? "bg-loss"
                          : event.impact === "Medium"
                            ? "bg-amber-500"
                            : "bg-muted-foreground/60",
                      )}
                    />
                    <span className="font-medium leading-snug">
                      <span className="font-semibold">{event.currency}</span> · {event.title}
                    </span>
                  </div>
                  <span className="shrink-0 text-[11px] text-muted-foreground tnum">
                    {event.time}
                  </span>
                </div>
                {(event.actual || event.forecast || event.previous) && (
                  <p className="pl-3.5 text-[11px] text-muted-foreground tnum">
                    {[
                      event.actual ? `Act: ${event.actual}` : "",
                      event.forecast ? `Fcst: ${event.forecast}` : "",
                      event.previous ? `Prev: ${event.previous}` : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
