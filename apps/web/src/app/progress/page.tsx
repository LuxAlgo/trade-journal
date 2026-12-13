"use client";
import { DatePicker } from "@/components/ui/date-picker";
import { Checkbox } from "@/components/ui/checkbox";

import { HoverHint } from "@/components/ui/tooltip";
import { Suspense, useRef, useState } from "react";
import { FilterBar } from "@/components/filter-bar";
import { Field, fieldClass } from "@/components/filter-fields";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ReviewExport } from "@/components/review-export";
import { useApi, postJson } from "@/lib/use-api";
import { scheduledRules, progressScore, type Routine, type RoutineCheck } from "@/lib/progress";
const STAGES = ["Before trading", "During trading", "After trading"];
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export default function ProgressPage() {
  return (
    <Suspense>
      <Progress />
    </Suspense>
  );
}
function Progress() {
  const { data, error, refresh } = useApi<{
    rules: Routine[];
    checks: RoutineCheck[];
    today: string;
  }>("/api/workspace/progress");
  const [date, setDate] = useState(""),
    [open, setOpen] = useState(false),
    [manageOpen, setManageOpen] = useState(false),
    [importStatus, setImportStatus] = useState(""),
    [editingId, setEditingId] = useState<string | null>(null),
    [title, setTitle] = useState(""),
    [stages, setStages] = useState<string[]>([STAGES[0]!]),
    [weekdays, setWeekdays] = useState([1, 2, 3, 4, 5]),
    [failure, setFailure] = useState(""),
    [busy, setBusy] = useState(false);
  const importInputRef = useRef<HTMLInputElement>(null);
  const selected = date || data?.today || "",
    activeRules = data ? data.rules.filter((r) => !r.archivedAt) : [],
    archivedRules = data ? data.rules.filter((r) => Boolean(r.archivedAt)) : [],
    rules = data ? scheduledRules(data.rules, selected) : [],
    score = data ? progressScore(data.rules, data.checks, selected) : null;
  const days = data
    ? Array.from({ length: 91 }, (_, i) => {
        const d = new Date(`${data.today}T12:00:00Z`);
        d.setUTCDate(d.getUTCDate() - 90 + i);
        const key = d.toISOString().slice(0, 10);
        return { date: key, ...progressScore(data.rules, data.checks, key) };
      })
    : [];
  async function act(body: unknown, method: "POST" | "DELETE" = "POST") {
    setBusy(true);
    try {
      await postJson("/api/workspace/progress", body, method);
      setFailure("");
      refresh();
      return true;
    } catch (e) {
      setFailure(e instanceof Error ? e.message : "Could not save.");
      return false;
    } finally {
      setBusy(false);
    }
  }
  function exportRoutines() {
    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      routines: activeRules.map((r) => ({
        title: r.title,
        stage: r.stage,
        weekdays: [...r.weekdays].sort((a, b) => a - b),
      })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `trade-journal-progress-routines-${selected || new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleImportRoutines(file: File | undefined) {
    if (!file) return;
    setImportStatus("");
    setFailure("");
    try {
      const parsed = JSON.parse(await file.text());
      const list = Array.isArray(parsed) ? parsed : parsed?.routines;
      if (!Array.isArray(list)) {
        setFailure("Invalid JSON format: expected a routines array.");
        return;
      }
      const existingKeys = new Set(
        activeRules.map((r) => `${r.stage}::${r.title.trim().toLowerCase()}`),
      );
      let imported = 0;
      let skipped = 0;
      for (const item of list) {
        const rawTitle = typeof item?.title === "string" ? item.title.trim() : "";
        const rawStage = typeof item?.stage === "string" ? item.stage : "";
        const rawDays = Array.isArray(item?.weekdays)
          ? [
              ...new Set(
                item.weekdays.filter(
                  (n: unknown) => Number.isInteger(n) && Number(n) >= 0 && Number(n) <= 6,
                ),
              ),
            ]
          : [];
        if (!rawTitle || !STAGES.includes(rawStage) || !rawDays.length) {
          skipped++;
          continue;
        }
        const key = `${rawStage}::${rawTitle.toLowerCase()}`;
        if (existingKeys.has(key)) {
          skipped++;
          continue;
        }
        if (await act({ title: rawTitle, stage: rawStage, weekdays: rawDays })) {
          existingKeys.add(key);
          imported++;
        }
      }
      setImportStatus(
        `Imported ${imported} routine${imported === 1 ? "" : "s"}${skipped ? `, skipped ${skipped} duplicate/invalid` : ""}.`,
      );
    } catch {
      setFailure("Could not parse routines JSON file.");
    } finally {
      if (importInputRef.current) importInputRef.current.value = "";
    }
  }

  return (
    <div>
      <FilterBar
        title="Progress"
        actions={
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setManageOpen(true)}>
              Manage routines{activeRules.length > 0 ? ` (${activeRules.length})` : ""}
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setEditingId(null);
                setTitle("");
                setStages([STAGES[0]!]);
                setWeekdays([1, 2, 3, 4, 5]);
                setFailure("");
                setOpen(true);
              }}
            >
              Add routine
            </Button>
          </div>
        }
      />
      <div className="space-y-4 p-4">
        <p className="text-sm text-muted-foreground">
          Build a repeatable trading day. Routines are tracked independently of trade filters and
          profit.
        </p>
        {(error || failure) && (
          <p role="alert" className="text-sm text-destructive">
            {error || failure}
          </p>
        )}
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-6 py-6">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
              <div>
                <p className="text-xs text-muted-foreground">Daily completion</p>
                <p className="text-4xl font-semibold">
                  {score?.score == null ? "-" : `${Math.round(score.score * 100)}%`}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {score?.completed ?? 0} of {score?.total ?? 0} scheduled routines
                </p>
              </div>
              <Field label="Review date">
                <DatePicker
                  label="Progress date"
                  value={selected}
                  max={data?.today}
                  onValueChange={setDate}
                />
              </Field>
            </div>
            <ReviewExport
              document={{
                title: `Routine review · ${selected}`,
                lines: [
                  `Completed: ${score?.completed ?? 0}/${score?.total ?? 0}`,
                  ...rules.map(
                    (r) =>
                      `${data?.checks.some((c) => c.date === selected && c.ruleId === r.id && c.done) ? "[done]" : "[ ]"} ${r.stage}: ${r.title}`,
                  ),
                ],
              }}
            />
          </CardContent>
        </Card>
        <div className="grid gap-4 xl:grid-cols-3">
          {STAGES.map((s) => (
            <Card key={s}>
              <CardHeader>
                <CardTitle>{s}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {rules
                  .filter((r) => r.stage === s)
                  .map((r) => (
                    <div key={r.id} className="flex items-start justify-between gap-2">
                      <label className="flex items-start gap-3 text-sm">
                        <Checkbox
                          className="mt-1"
                          checked={
                            data?.checks.some(
                              (c) => c.ruleId === r.id && c.date === selected && c.done,
                            ) ?? false
                          }
                          disabled={busy || selected > (data?.today ?? "")}
                          onCheckedChange={(checked) =>
                            void act({ ruleId: r.id, date: selected, done: checked === true })
                          }
                        />
                        {r.title}
                      </label>
                      {!r.archivedAt && (
                        <div className="flex shrink-0 items-center gap-2">
                          <button
                            type="button"
                            className="cursor-pointer text-xs text-muted-foreground underline hover:text-foreground"
                            onClick={() => {
                              setEditingId(r.id);
                              setTitle(r.title);
                              setStages([r.stage]);
                              setWeekdays(
                                Array.isArray(r.weekdays) ? [...r.weekdays] : [1, 2, 3, 4, 5],
                              );
                              setFailure("");
                              setOpen(true);
                            }}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="cursor-pointer text-xs text-muted-foreground underline hover:text-foreground"
                            onClick={() => {
                              if (confirm(`Archive “${r.title}”? Previous days are preserved.`))
                                void act({ id: r.id }, "DELETE");
                            }}
                          >
                            Archive
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                {!rules.some((r) => r.stage === s) && (
                  <p className="text-xs text-muted-foreground">No routines scheduled.</p>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
        <Card>
          <CardHeader>
            <CardTitle>Last 13 weeks</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-flow-col grid-rows-7 gap-1 overflow-x-auto">
              {days.map((d) => (
                <HoverHint
                  key={d.date}
                  heading={d.date}
                  content={`${d.completed} of ${d.total} routines completed`}
                >
                  <button
                    key={d.date}
                    aria-label={`${d.date}: ${d.completed}/${d.total} complete`}
                    onClick={() => setDate(d.date)}
                    className={`min-h-7 min-w-7 rounded border ${selected === d.date ? "border-foreground" : "border-transparent"}`}
                    style={{
                      background:
                        d.score === null
                          ? "var(--muted)"
                          : `color-mix(in srgb, var(--brand) ${15 + d.score * 75}%, var(--card))`,
                    }}
                  />
                </HoverHint>
              ))}
            </div>
            <p className="mt-3 text-xs text-muted-foreground">
              Brighter squares mean a higher completion rate. Grey means no scheduled routines.
              Click a day to review it. New routines start today.
            </p>
          </CardContent>
        </Card>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{editingId ? "Edit daily routine" : "Add a daily routine"}</DialogTitle>
            </DialogHeader>
            <Field label="Routine">
              <input
                className={`${fieldClass} text-foreground`}
                value={title}
                placeholder="Review the economic calendar"
                onChange={(e) => setTitle(e.target.value)}
              />
            </Field>
            <Field label="When">
              <div className="flex flex-wrap gap-3 pt-1">
                {STAGES.map((s) => (
                  <label key={s} className="flex items-center gap-1.5 text-xs">
                    <Checkbox
                      checked={stages.includes(s)}
                      onCheckedChange={(checked) =>
                        setStages(
                          checked === true ? [...stages, s] : stages.filter((item) => item !== s),
                        )
                      }
                    />
                    {s}
                  </label>
                ))}
              </div>
            </Field>
            <div className="flex flex-wrap gap-3">
              {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day, i) => (
                <label key={day} className="flex items-center gap-1 text-xs">
                  <Checkbox
                    checked={weekdays.includes(i)}
                    onCheckedChange={(checked) =>
                      setWeekdays(
                        checked === true ? [...weekdays, i] : weekdays.filter((n) => n !== i),
                      )
                    }
                  />
                  {day}
                </label>
              ))}
            </div>
            {failure && (
              <p role="alert" className="text-xs text-destructive">
                {failure}
              </p>
            )}
            <Button
              disabled={!title.trim() || !stages.length || !weekdays.length || busy}
              onClick={async () => {
                const orderedStages = STAGES.filter((s) => stages.includes(s));
                let ok = true;
                for (const [idx, s] of orderedStages.entries()) {
                  const payload =
                    editingId && idx === 0
                      ? { id: editingId, title, stage: s, weekdays }
                      : { title, stage: s, weekdays };
                  if (!(await act(payload))) {
                    ok = false;
                    break;
                  }
                }
                if (ok) {
                  setOpen(false);
                  setEditingId(null);
                  setTitle("");
                }
              }}
            >
              {editingId ? "Save changes" : "Add routine"}
            </Button>
          </DialogContent>
        </Dialog>
        <Dialog
          open={manageOpen}
          onOpenChange={(next) => {
            setManageOpen(next);
            if (!next) setImportStatus("");
          }}
        >
          <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
            <DialogHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pr-6">
              <DialogTitle>Manage routines</DialogTitle>
              <div className="flex items-center gap-2">
                <input
                  ref={importInputRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={(e) => void handleImportRoutines(e.target.files?.[0])}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => importInputRef.current?.click()}
                >
                  Import JSON
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!activeRules.length}
                  onClick={exportRoutines}
                >
                  Export JSON
                </Button>
              </div>
            </DialogHeader>
            {importStatus && <p className="text-xs text-muted-foreground">{importStatus}</p>}
            <div className="space-y-4">
              {STAGES.map((s) => {
                const stageRules = activeRules.filter((r) => r.stage === s);
                if (!stageRules.length) return null;
                return (
                  <div key={s} className="space-y-2">
                    <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                      {s}
                    </p>
                    <div className="divide-y rounded-lg border">
                      {stageRules.map((r) => (
                        <div key={r.id} className="flex items-start justify-between gap-3 p-3">
                          <div className="min-w-0 space-y-1">
                            <p className="text-sm font-medium">{r.title}</p>
                            <p className="text-xs text-muted-foreground">
                              {r.weekdays
                                .slice()
                                .sort((a, b) => a - b)
                                .map((d) => DAY_NAMES[d])
                                .filter(Boolean)
                                .join(", ")}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <button
                              type="button"
                              className="cursor-pointer text-xs text-muted-foreground underline hover:text-foreground"
                              onClick={() => {
                                setEditingId(r.id);
                                setTitle(r.title);
                                setStages([r.stage]);
                                setWeekdays(
                                  Array.isArray(r.weekdays)
                                    ? [...r.weekdays]
                                    : Array.from({ length: 5 }, (_, i) => i + 1),
                                );
                                setFailure("");
                                setOpen(true);
                              }}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              className="cursor-pointer text-xs text-muted-foreground underline hover:text-foreground"
                              onClick={() => {
                                if (confirm(`Archive “${r.title}”? Previous days are preserved.`))
                                  void act({ id: r.id }, "DELETE");
                              }}
                            >
                              Archive
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
              {!activeRules.length && (
                <p className="text-xs text-muted-foreground">No active routines yet.</p>
              )}
              {archivedRules.length > 0 && (
                <details className="rounded-lg border p-3">
                  <summary className="cursor-pointer text-xs font-medium uppercase tracking-wider text-muted-foreground">
                    Archived routines ({archivedRules.length})
                  </summary>
                  <div className="mt-3 divide-y rounded-lg border">
                    {archivedRules.map((r) => (
                      <div key={r.id} className="flex items-start justify-between gap-3 p-3">
                        <div className="min-w-0 space-y-1">
                          <p className="text-sm font-medium text-muted-foreground">{r.title}</p>
                          <p className="text-xs text-muted-foreground">
                            {r.stage} ·{" "}
                            {r.weekdays
                              .slice()
                              .sort((a, b) => a - b)
                              .map((d) => DAY_NAMES[d])
                              .filter(Boolean)
                              .join(", ")}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <button
                            type="button"
                            className="cursor-pointer text-xs text-muted-foreground underline hover:text-foreground"
                            onClick={() => void act({ id: r.id, restore: true }, "DELETE")}
                          >
                            Restore
                          </button>
                          <button
                            type="button"
                            className="cursor-pointer text-xs text-destructive underline hover:opacity-80"
                            onClick={() => {
                              if (
                                confirm(
                                  `Permanently delete “${r.title}” and its completion history? This cannot be undone.`,
                                )
                              )
                                void act({ id: r.id, permanent: true }, "DELETE");
                            }}
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
}
