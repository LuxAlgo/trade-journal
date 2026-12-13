"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { FlaskConical, Settings2, WalletCards } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger } from "./ui/select";
import { postJson, useApi } from "@/lib/use-api";

interface AccountOption {
  id: string;
  name: string;
  broker: string;
  archivedAt: string | null;
}

/** Quick account switching; the full Filters panel still supports multiple accounts. */
const STORAGE_KEY = "trade-journal:selected-accounts:v1";

export function readStoredAccounts(): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

export function writeStoredAccounts(accountsValue: string) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, accountsValue);
  } catch {
    // Ignore storage errors.
  }
}

export function resolveRestoredAccounts(
  stored: string,
  availableIds: ReadonlySet<string>,
): string[] {
  if (!stored) return [];
  return stored
    .split(",")
    .map((id) => id.trim())
    .filter((id) => Boolean(id) && availableIds.has(id));
}

export function AccountSelector() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { data, error, refresh } = useApi<{ accounts: AccountOption[] }>("/api/accounts?summary=1");
  const [loadingDemo, setLoadingDemo] = useState(false);
  const [demoError, setDemoError] = useState("");
  const rawAccountsParam = params.get("accounts");
  const selected = rawAccountsParam?.split(",").filter(Boolean) ?? [];
  const restored = useRef(false);
  const accounts = data?.accounts.filter((a) => !a.archivedAt || selected.includes(a.id)) ?? [];
  const demo = accounts.find((a) => a.broker === "demo");
  const value = selected.length > 1 ? "multiple" : (selected[0] ?? "all");
  const label =
    selected.length > 1
      ? `${selected.length} accounts`
      : (accounts.find((a) => a.id === selected[0])?.name ??
        (selected.length ? "Selected account" : "All accounts"));

  useEffect(() => {
    if (!data?.accounts || restored.current) return;
    restored.current = true;
    if (rawAccountsParam !== null) {
      writeStoredAccounts(rawAccountsParam);
      return;
    }
    const stored = readStoredAccounts();
    if (!stored) return;
    const validIds = stored.split(",").filter((id) => data.accounts.some((a) => a.id === id));
    if (!validIds.length) {
      writeStoredAccounts("");
      return;
    }
    const next = new URLSearchParams(params.toString());
    next.set("accounts", validIds.join(","));
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  }, [data?.accounts, params, pathname, rawAccountsParam, router]);

  function selectAccount(id: string) {
    writeStoredAccounts(id === "all" ? "" : id);
    const next = new URLSearchParams(params.toString());
    if (id === "all") next.delete("accounts");
    else next.set("accounts", id);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  }

  async function select(value: string) {
    setDemoError("");
    if (value === "account-settings") {
      router.push("/accounts");
      return;
    }
    if (value !== "load-demo") return selectAccount(value);
    setLoadingDemo(true);
    try {
      const result = await postJson<{ accountId: string }>("/api/demo", {});
      refresh();
      selectAccount(result.accountId);
    } catch (cause) {
      setDemoError(cause instanceof Error ? cause.message : "Could not load demo data.");
    } finally {
      setLoadingDemo(false);
    }
  }

  return (
    <div className="relative min-w-0 max-w-full">
      <Select value={value} onValueChange={(value) => void select(value)} disabled={loadingDemo}>
        <SelectTrigger
          aria-label="Select account"
          className="h-8 w-44 max-w-full rounded-lg text-xs"
        >
          <WalletCards className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate text-left">
            {loadingDemo ? "Loading demo…" : label}
          </span>
        </SelectTrigger>
        <SelectContent className="rounded-2xl border-white/10 p-1 shadow-2xl" align="end">
          <SelectItem value="all" className="rounded-lg text-xs">
            All accounts
          </SelectItem>
          {selected.length > 1 && (
            <SelectItem value="multiple" disabled className="text-xs">
              {label}
            </SelectItem>
          )}
          {accounts
            .filter((a) => a.broker !== "demo")
            .map((account) => (
              <SelectItem key={account.id} value={account.id} className="rounded-lg text-xs">
                <span className="block max-w-64 truncate">
                  {account.name}
                  {account.archivedAt ? " (archived)" : ""}
                </span>
              </SelectItem>
            ))}
          <div className="my-1 border-t" />
          <SelectItem value={demo?.id ?? "load-demo"} className="rounded-lg text-xs">
            <span className="flex items-center gap-2">
              <FlaskConical className="h-3.5 w-3.5 text-muted-foreground" />
              {demo?.name ?? "Load demo data"}
            </span>
          </SelectItem>
          <div className="my-1 border-t" />
          <SelectItem value="account-settings" className="rounded-lg text-xs">
            <span className="flex items-center gap-2">
              <Settings2 className="h-3.5 w-3.5 text-muted-foreground" />
              Account settings
            </span>
          </SelectItem>
        </SelectContent>
      </Select>
      {(demoError || error) && (
        <p role="alert" className="max-w-64 pt-1 text-xs text-destructive">
          {demoError || error}
        </p>
      )}
    </div>
  );
}
