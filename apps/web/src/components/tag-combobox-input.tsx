"use client";

import { useMemo, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import type { TagSuggestion } from "@/app/api/trades/tags/route";
import { useApi } from "@/lib/use-api";

export function TagComboboxInput({
  value,
  onChange,
  kind = "tags",
  symbol,
  placeholder,
  ariaLabel,
  allowCreate = true,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  kind?: "tags" | "mistakes";
  symbol?: string;
  placeholder?: string;
  ariaLabel?: string;
  allowCreate?: boolean;
}) {
  const [inputValue, setInputValue] = useState("");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const queryUrl = symbol
    ? `/api/trades/tags?symbol=${encodeURIComponent(symbol)}`
    : "/api/trades/tags";
  const { data } = useApi<{ tags: TagSuggestion[]; mistakes: TagSuggestion[] }>(queryUrl);
  const allSuggestions = (kind === "mistakes" ? data?.mistakes : data?.tags) ?? [];

  const selectedLower = useMemo(
    () => new Set(value.map((item) => item.trim().toLowerCase())),
    [value],
  );

  const filtered = useMemo(() => {
    const q = inputValue.trim().toLowerCase();
    return allSuggestions.filter(
      (item) =>
        !selectedLower.has(item.value.toLowerCase()) &&
        (q === "" || item.value.toLowerCase().includes(q)),
    );
  }, [allSuggestions, inputValue, selectedLower]);

  const symbolMatches = useMemo(
    () => (symbol ? filtered.filter((item) => item.symbolCount > 0) : []),
    [filtered, symbol],
  );
  const otherMatches = useMemo(
    () => (symbol ? filtered.filter((item) => item.symbolCount === 0) : filtered),
    [filtered, symbol],
  );
  const orderedOptions = useMemo(
    () => [...symbolMatches, ...otherMatches],
    [symbolMatches, otherMatches],
  );

  const trimmedInput = inputValue.trim();
  const canCreate =
    allowCreate &&
    trimmedInput.length > 0 &&
    !selectedLower.has(trimmedInput.toLowerCase()) &&
    !allSuggestions.some((s) => s.value.toLowerCase() === trimmedInput.toLowerCase());

  const addTag = (raw: string) => {
    const clean = raw.trim();
    if (!clean || selectedLower.has(clean.toLowerCase())) {
      setInputValue("");
      return;
    }
    onChange([...value, clean]);
    setInputValue("");
    setActiveIndex(0);
  };

  const removeTag = (index: number) => {
    onChange(value.filter((_, i) => i !== index));
  };

  const totalItems = orderedOptions.length + (canCreate ? 1 : 0);

  return (
    <div className="relative">
      <div
        className="flex min-h-9 w-full flex-wrap items-center gap-1.5 rounded-md border bg-background px-2 py-1 text-sm focus-within:ring-2 focus-within:ring-ring"
        onClick={() => inputRef.current?.focus()}
      >
        {value.map((tag, idx) => (
          <span
            key={`${tag}-${idx}`}
            className="inline-flex items-center gap-1 rounded bg-secondary px-2 py-0.5 text-xs font-medium text-secondary-foreground"
          >
            {tag}
            <button
              type="button"
              aria-label={`Remove ${tag}`}
              className="rounded-sm text-muted-foreground hover:text-foreground"
              onClick={(e) => {
                e.stopPropagation();
                removeTag(idx);
              }}
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          aria-label={ariaLabel}
          className="min-w-[110px] flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          value={inputValue}
          placeholder={value.length === 0 ? placeholder : "Add more…"}
          onFocus={() => {
            setOpen(true);
            setActiveIndex(0);
          }}
          onBlur={() => {
            setTimeout(() => {
              if (inputValue.trim() && allowCreate) {
                addTag(inputValue);
              }
              setOpen(false);
            }, 150);
          }}
          onChange={(e) => {
            const next = e.target.value;
            if (next.endsWith(",")) {
              addTag(next.slice(0, -1));
              return;
            }
            setInputValue(next);
            setOpen(true);
            setActiveIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" && totalItems > 0) {
              e.preventDefault();
              setOpen(true);
              setActiveIndex((prev) => (prev + 1) % totalItems);
            } else if (e.key === "ArrowUp" && totalItems > 0) {
              e.preventDefault();
              setOpen(true);
              setActiveIndex((prev) => (prev - 1 + totalItems) % totalItems);
            } else if (e.key === "Enter") {
              e.preventDefault();
              if (open && totalItems > 0) {
                if (activeIndex < orderedOptions.length) {
                  addTag(orderedOptions[activeIndex]!.value);
                } else if (canCreate) {
                  addTag(trimmedInput);
                }
              } else if (trimmedInput && allowCreate) {
                addTag(trimmedInput);
              }
            } else if (e.key === "Backspace" && inputValue === "" && value.length > 0) {
              removeTag(value.length - 1);
            } else if (e.key === "Escape") {
              setOpen(false);
            }
          }}
        />
      </div>

      {open && totalItems > 0 && (
        <div
          role="listbox"
          className="absolute left-0 right-0 z-30 mt-1 max-h-56 overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
        >
          {symbolMatches.length > 0 && (
            <>
              <div className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
                Used on {symbol}
              </div>
              {symbolMatches.map((item, idx) => (
                <button
                  key={item.value}
                  type="button"
                  role="option"
                  aria-selected={activeIndex === idx}
                  className={`flex w-full items-center justify-between rounded-sm px-2 py-1.5 text-left text-xs ${
                    activeIndex === idx ? "bg-accent text-accent-foreground" : "hover:bg-accent/50"
                  }`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    addTag(item.value);
                  }}
                >
                  <span className="font-medium">{item.value}</span>
                  <span className="text-[11px] text-muted-foreground">
                    {item.symbolCount} on {symbol} · {item.totalCount} total
                  </span>
                </button>
              ))}
            </>
          )}

          {otherMatches.length > 0 && (
            <>
              {symbolMatches.length > 0 && (
                <div className="mt-1 border-t px-2 pt-1.5 pb-1 text-[11px] font-medium text-muted-foreground">
                  All journal {kind}
                </div>
              )}
              {otherMatches.map((item, rawIdx) => {
                const idx = symbolMatches.length + rawIdx;
                return (
                  <button
                    key={item.value}
                    type="button"
                    role="option"
                    aria-selected={activeIndex === idx}
                    className={`flex w-full items-center justify-between rounded-sm px-2 py-1.5 text-left text-xs ${
                      activeIndex === idx
                        ? "bg-accent text-accent-foreground"
                        : "hover:bg-accent/50"
                    }`}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      addTag(item.value);
                    }}
                  >
                    <span>{item.value}</span>
                    <span className="text-[11px] text-muted-foreground">{item.totalCount}</span>
                  </button>
                );
              })}
            </>
          )}

          {canCreate && (
            <button
              type="button"
              className={`mt-1 flex w-full items-center gap-1.5 rounded-sm border-t px-2 py-1.5 text-left text-xs ${
                activeIndex === orderedOptions.length
                  ? "bg-accent text-accent-foreground"
                  : "hover:bg-accent/50"
              }`}
              onMouseDown={(e) => {
                e.preventDefault();
                addTag(trimmedInput);
              }}
            >
              <Plus className="h-3.5 w-3.5" />
              Create &ldquo;{trimmedInput}&rdquo;
            </button>
          )}
        </div>
      )}
    </div>
  );
}
