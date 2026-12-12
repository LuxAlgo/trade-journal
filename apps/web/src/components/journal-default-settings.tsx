"use client";
import { OptionSelect } from "@/components/ui/option-select";

import { MonetaryField } from "./privacy";
import { useEffect, useState } from "react";
import { useApi, postJson } from "@/lib/use-api";
import {
  EMPTY_DEFAULTS,
  TRADINGVIEW_OANDA_PRESET,
  type JournalDefaults,
  type FeeRule,
  type RiskRule,
  type SymbolRule,
} from "@/lib/journal-defaults";
import { Field, fieldClass } from "@/components/filter-fields";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
export function JournalDefaultSettings() {
  const { data, error } = useApi<JournalDefaults>("/api/workspace/defaults"),
    { data: accounts } = useApi<{ accounts: { id: string; name: string }[] }>("/api/accounts");
  const [draft, setDraft] = useState(EMPTY_DEFAULTS),
    [status, setStatus] = useState("");
  const [symbolFilter, setSymbolFilter] = useState("");
  useEffect(() => {
    if (data) setDraft(data);
  }, [data]);
  const matchFields = (r: FeeRule | RiskRule, update: (r: FeeRule | RiskRule) => void) => (
    <>
      <Field label="Account">
        <OptionSelect
          className={fieldClass}
          value={r.accountId}
          onValueChange={(next) => update({ ...r, accountId: next })}
        >
          <option value="">All accounts</option>
          {accounts?.accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </OptionSelect>
      </Field>
      <Field label="Symbol (blank = all)">
        <input
          className={fieldClass}
          value={r.symbol}
          placeholder="e.g. ES"
          onChange={(e) => update({ ...r, symbol: e.target.value.toUpperCase() })}
        />
      </Field>
    </>
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle>Breakeven, fees and risk defaults</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Breakeven range (±)">
            <MonetaryField sensitive={draft.breakevenMode === "money"}>
              <input
                type="number"
                step="any"
                min="0"
                className={fieldClass}
                value={draft.breakeven}
                onChange={(e) => setDraft({ ...draft, breakeven: Number(e.target.value) })}
              />
            </MonetaryField>
          </Field>
          <Field label="Range unit">
            <OptionSelect
              className={fieldClass}
              value={draft.breakevenMode}
              onValueChange={(next) =>
                setDraft({ ...draft, breakevenMode: next as "money" | "percent" })
              }
            >
              <option value="money">Account currency</option>
              <option value="percent">% of entry notional</option>
            </OptionSelect>
          </Field>
        </div>
        <p className="text-xs text-muted-foreground">
          Closed trades within this net P&L range count as breakeven. Actual P&L is unchanged.
          Percentage mode uses entry price × total entry quantity × contract multiplier; configure
          multipliers for derivatives first.
        </p>
        <div className="space-y-3">
          <h3 className="text-sm font-medium">Default fees</h3>
          <p className="text-xs text-muted-foreground">
            Applied to new fills with a zero fee, including explicit zeroes. Nonzero imported fees
            and existing fills are kept. The first matching rule wins.
          </p>
          {draft.feeRules.map((r, i) => {
            const update = (next: FeeRule | RiskRule) =>
              setDraft({
                ...draft,
                feeRules: draft.feeRules.map((old, j) => (j === i ? (next as FeeRule) : old)),
              });
            return (
              <div key={r.id} className="space-y-2 rounded-md border p-3">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {matchFields(r, update)}
                  <Field label="Fee amount">
                    <MonetaryField>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        className={fieldClass}
                        value={r.amount}
                        onChange={(e) => update({ ...r, amount: Number(e.target.value) })}
                      />
                    </MonetaryField>
                  </Field>
                  <Field label="Charge per">
                    <OptionSelect
                      className={fieldClass}
                      value={r.mode}
                      onValueChange={(next) => update({ ...r, mode: next as FeeRule["mode"] })}
                    >
                      <option value="execution">Execution</option>
                      <option value="unit">Unit / contract</option>
                    </OptionSelect>
                  </Field>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setDraft({ ...draft, feeRules: draft.feeRules.filter((x) => x.id !== r.id) })
                  }
                >
                  Remove fee rule
                </Button>
              </div>
            );
          })}
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              setDraft({
                ...draft,
                feeRules: [
                  ...draft.feeRules,
                  {
                    id: crypto.randomUUID(),
                    accountId: "",
                    symbol: "",
                    amount: 0,
                    mode: "execution",
                  },
                ],
              })
            }
          >
            Add fee rule
          </Button>
        </div>
        <div className="space-y-3">
          <h3 className="text-sm font-medium">Stop and target defaults</h3>
          <p className="text-xs text-muted-foreground">
            Distances from weighted entry, adjusted for long or short direction. Applied only when a
            new trade is first created. The first matching rule wins.
          </p>
          {draft.riskRules.map((r, i) => {
            const update = (next: FeeRule | RiskRule) =>
              setDraft({
                ...draft,
                riskRules: draft.riskRules.map((old, j) => (j === i ? (next as RiskRule) : old)),
              });
            return (
              <div key={r.id} className="space-y-2 rounded-md border p-3">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {matchFields(r, update)}
                  <Field label="Stop distance">
                    <MonetaryField sensitive={r.mode === "price"}>
                      <input
                        type="number"
                        min="0.000001"
                        step="any"
                        className={fieldClass}
                        value={r.stop}
                        onChange={(e) => update({ ...r, stop: Number(e.target.value) })}
                      />
                    </MonetaryField>
                  </Field>
                  <Field label="Target distance">
                    <MonetaryField sensitive={r.mode === "price"}>
                      <input
                        type="number"
                        min="0.000001"
                        step="any"
                        className={fieldClass}
                        value={r.target}
                        onChange={(e) => update({ ...r, target: Number(e.target.value) })}
                      />
                    </MonetaryField>
                  </Field>
                  <Field label="Distance unit">
                    <OptionSelect
                      className={fieldClass}
                      value={r.mode}
                      onValueChange={(next) => update({ ...r, mode: next as RiskRule["mode"] })}
                    >
                      <option value="price">Price points</option>
                      <option value="percent">% of entry price</option>
                    </OptionSelect>
                  </Field>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setDraft({ ...draft, riskRules: draft.riskRules.filter((x) => x.id !== r.id) })
                  }
                >
                  Remove risk rule
                </Button>
              </div>
            );
          })}
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              setDraft({
                ...draft,
                riskRules: [
                  ...draft.riskRules,
                  {
                    id: crypto.randomUUID(),
                    accountId: "",
                    symbol: "",
                    stop: 1,
                    target: 2,
                    mode: "price",
                  },
                ],
              })
            }
          >
            Add risk rule
          </Button>
        </div>
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-medium">
                Symbol mapping for market data ({(draft.symbolRules ?? []).length})
              </h3>
              <p className="text-xs text-muted-foreground">
                Map raw imported broker symbols (e.g. FX:EURUSD → EUR_USD) to market data provider
                tickers when loading trade charts. Original trade symbols remain unchanged in the
                database.
              </p>
            </div>
            {(draft.symbolRules ?? []).length > 0 && (
              <input
                className={`${fieldClass} h-8 w-48 text-xs`}
                value={symbolFilter}
                placeholder="Filter rules…"
                onChange={(e) => setSymbolFilter(e.target.value)}
              />
            )}
          </div>

          {(draft.symbolRules ?? []).length > 0 && (
            <div className="max-h-72 overflow-y-auto rounded-md border">
              <table className="w-full text-xs">
                <thead className="sticky top-0 border-b bg-muted/80 backdrop-blur">
                  <tr className="text-left text-muted-foreground">
                    <th className="px-2.5 py-1.5 font-medium">Account</th>
                    <th className="px-2.5 py-1.5 font-medium">Source symbol</th>
                    <th className="px-2.5 py-1.5 font-medium">Mapped symbol</th>
                    <th className="w-8 px-2 py-1.5" />
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(draft.symbolRules ?? [])
                    .map((r, i) => ({ r, i }))
                    .filter(({ r }) => {
                      const q = symbolFilter.trim().toUpperCase();
                      if (!q) return true;
                      return (
                        r.fromSymbol.toUpperCase().includes(q) ||
                        r.toSymbol.toUpperCase().includes(q)
                      );
                    })
                    .map(({ r, i }) => {
                      const update = (next: SymbolRule) =>
                        setDraft({
                          ...draft,
                          symbolRules: (draft.symbolRules ?? []).map((old, j) =>
                            j === i ? next : old,
                          ),
                        });
                      return (
                        <tr key={r.id} className="hover:bg-muted/30">
                          <td className="px-2 py-1">
                            <OptionSelect
                              className={`${fieldClass} h-7 py-0 text-xs`}
                              value={r.accountId}
                              onValueChange={(next) => update({ ...r, accountId: next })}
                            >
                              <option value="">All accounts</option>
                              {accounts?.accounts.map((a) => (
                                <option key={a.id} value={a.id}>
                                  {a.name}
                                </option>
                              ))}
                            </OptionSelect>
                          </td>
                          <td className="px-2 py-1">
                            <input
                              className={`${fieldClass} h-7 py-0 font-mono text-xs`}
                              value={r.fromSymbol}
                              placeholder="PEPPERSTONE:GER40"
                              onChange={(e) =>
                                update({ ...r, fromSymbol: e.target.value.toUpperCase() })
                              }
                            />
                          </td>
                          <td className="px-2 py-1">
                            <input
                              className={`${fieldClass} h-7 py-0 font-mono text-xs`}
                              value={r.toSymbol}
                              placeholder="DE30_EUR"
                              onChange={(e) =>
                                update({ ...r, toSymbol: e.target.value.toUpperCase() })
                              }
                            />
                          </td>
                          <td className="px-2 py-1 text-right">
                            <button
                              type="button"
                              aria-label="Remove symbol rule"
                              className="rounded px-1.5 py-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                              onClick={() =>
                                setDraft({
                                  ...draft,
                                  symbolRules: (draft.symbolRules ?? []).filter(
                                    (x) => x.id !== r.id,
                                  ),
                                })
                              }
                            >
                              ×
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setSymbolFilter("");
                setDraft({
                  ...draft,
                  symbolRules: [
                    {
                      id: makeId(),
                      accountId: "",
                      fromSymbol: "",
                      toSymbol: "",
                    },
                    ...(draft.symbolRules ?? []),
                  ],
                });
              }}
            >
              Add rule
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const existing = new Set(
                  (draft.symbolRules ?? []).map((r) => r.fromSymbol.trim().toUpperCase()),
                );
                const additions: SymbolRule[] = TRADINGVIEW_OANDA_PRESET.filter(
                  ([from]) => !existing.has(from.toUpperCase()),
                ).map(([fromSymbol, toSymbol]) => ({
                  id: makeId(),
                  accountId: "",
                  fromSymbol,
                  toSymbol,
                }));
                setDraft({
                  ...draft,
                  symbolRules: [...(draft.symbolRules ?? []), ...additions],
                });
              }}
            >
              Load TradingView → OANDA preset
            </Button>
            {(draft.symbolRules ?? []).length > 0 && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setDraft({ ...draft, symbolRules: [] })}
              >
                Clear all
              </Button>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            disabled={!data}
            onClick={async () => {
              try {
                setStatus("Saving…");
                await postJson("/api/workspace/defaults", draft);
                setStatus("Defaults saved");
              } catch (e) {
                setStatus(e instanceof Error ? e.message : "Save failed.");
              }
            }}
          >
            Save defaults
          </Button>
          <span role="status" className="text-xs">
            {status}
          </span>
        </div>
      </CardContent>
    </Card>
  );
}
const makeId = () =>
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
