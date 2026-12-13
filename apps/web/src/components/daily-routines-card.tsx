"use client";

import Link from "next/link";
import { useState } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { postJson, useApi } from "@/lib/use-api";
import { progressScore, scheduledRules, type Routine, type RoutineCheck } from "@/lib/progress";

const STAGE_ORDER = ["Before trading", "During trading", "After trading"];
const SHORT_STAGE: Record<string, string> = {
  "Before trading": "Before",
  "During trading": "During",
  "After trading": "After",
};

export function DailyRoutinesCard() {
  const { data, error, refresh } = useApi<{
    rules: Routine[];
    checks: RoutineCheck[];
    today: string;
  }>("/api/workspace/progress");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");

  const today = data?.today ?? "";
  const scheduled = data
    ? scheduledRules(data.rules, today).sort(
        (a, b) => STAGE_ORDER.indexOf(a.stage) - STAGE_ORDER.indexOf(b.stage),
      )
    : [];
  const score = data ? progressScore(data.rules, data.checks, today) : null;

  async function toggleRule(ruleId: string, done: boolean) {
    if (!today || busy) return;
    setBusy(true);
    try {
      await postJson("/api/workspace/progress", { ruleId, date: today, done }, "POST");
      setFailure("");
      refresh();
    } catch (e) {
      setFailure(e instanceof Error ? e.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="h-full">
      <CardHeader className="flex-row items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CardTitle>Daily routines</CardTitle>
          {score && score.total > 0 && (
            <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground tnum">
              {score.completed}/{score.total}
            </span>
          )}
        </div>
        <Link
          href="/progress"
          className="text-xs text-muted-foreground underline hover:text-foreground"
        >
          Progress
        </Link>
      </CardHeader>
      <CardContent className="space-y-2.5">
        {(error || failure) && (
          <p role="alert" className="text-xs text-destructive">
            {error || failure}
          </p>
        )}
        {!data && !error && (
          <p className="py-6 text-center text-sm text-muted-foreground">Loading routines…</p>
        )}
        {data && scheduled.length === 0 && (
          <p className="py-6 text-center text-sm text-muted-foreground">
            No routines scheduled today.
          </p>
        )}
        {scheduled.length > 0 && (
          <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
            {scheduled.map((r) => {
              const checked =
                data?.checks.some((c) => c.ruleId === r.id && c.date === today && c.done) ?? false;
              return (
                <label
                  key={r.id}
                  className="flex cursor-pointer items-start justify-between gap-2 rounded-md border border-transparent px-1.5 py-1 text-sm transition-colors hover:bg-muted/50"
                >
                  <span className="flex min-w-0 items-start gap-2.5">
                    <Checkbox
                      className="mt-0.5"
                      checked={checked}
                      disabled={busy}
                      onCheckedChange={(next) => void toggleRule(r.id, next === true)}
                    />
                    <span className={checked ? "text-muted-foreground" : "text-foreground"}>
                      {r.title}
                    </span>
                  </span>
                  <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                    {SHORT_STAGE[r.stage] ?? r.stage}
                  </span>
                </label>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
