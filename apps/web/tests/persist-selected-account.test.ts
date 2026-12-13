import { afterEach, describe, expect, it, vi } from "vitest";
import {
  readStoredAccounts,
  resolveRestoredAccounts,
  writeStoredAccounts,
} from "../src/components/account-selector";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("selected account persistence", () => {
  it("stores and reads selected account IDs in localStorage", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => {
          store.set(key, value);
        },
      },
    });

    expect(readStoredAccounts()).toBe("");
    writeStoredAccounts("acc-oanda");
    expect(readStoredAccounts()).toBe("acc-oanda");
    writeStoredAccounts("acc-1,acc-2");
    expect(readStoredAccounts()).toBe("acc-1,acc-2");
    writeStoredAccounts("");
    expect(readStoredAccounts()).toBe("");
  });

  it("restores only existing account IDs and drops deleted or unknown IDs", () => {
    const existing = new Set(["acc-1", "acc-2"]);
    expect(resolveRestoredAccounts("", existing)).toEqual([]);
    expect(resolveRestoredAccounts("acc-2", existing)).toEqual(["acc-2"]);
    expect(resolveRestoredAccounts("acc-1,acc-deleted,acc-2", existing)).toEqual([
      "acc-1",
      "acc-2",
    ]);
    expect(resolveRestoredAccounts("acc-deleted", existing)).toEqual([]);
  });

  it("handles missing window or blocked localStorage gracefully", () => {
    expect(readStoredAccounts()).toBe("");
    expect(() => writeStoredAccounts("acc-1")).not.toThrow();

    vi.stubGlobal("window", {
      localStorage: {
        getItem: () => {
          throw new Error("SecurityError");
        },
        setItem: () => {
          throw new Error("QuotaExceededError");
        },
      },
    });
    expect(readStoredAccounts()).toBe("");
    expect(() => writeStoredAccounts("acc-1")).not.toThrow();
  });
});
