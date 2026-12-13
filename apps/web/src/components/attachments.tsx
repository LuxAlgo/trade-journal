"use client";
import { HoverHint } from "./ui/tooltip";
import { useRef, useState } from "react";
import { Paperclip, Trash2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { postJson, useApi } from "@/lib/use-api";

export function Attachments({
  type,
  id,
}: {
  type: "trade" | "day" | "note" | "missed" | "prop-account" | "prop-entry";
  id: string;
}) {
  const { data, error, refresh } = useApi<{
    attachments: { id: string; name: string; mime: string; size: number }[];
  }>(`/api/attachments?type=${type}&id=${encodeURIComponent(id)}`);
  const [busy, setBusy] = useState(false),
    [failure, setFailure] = useState(""),
    [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);

  async function uploadFiles(files: File[]) {
    if (!files.length || busy) return;
    setBusy(true);
    setFailure("");
    try {
      for (const file of files) {
        const namedFile =
          file.name && file.name !== "image.png"
            ? file
            : new File([file], `screenshot-${new Date().toISOString().replace(/[:.]/g, "-")}.png`, {
                type: file.type || "image/png",
              });
        const body = new FormData();
        body.append("type", type);
        body.append("id", id);
        body.append("file", namedFile);
        const r = await fetch("/api/attachments", { method: "POST", body });
        const result = await r.json();
        if (!r.ok) throw new Error(result.error);
      }
    } catch (err) {
      setFailure(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
      refresh();
    }
  }

  return (
    <div
      tabIndex={0}
      aria-label="Attachments dropzone"
      className={`space-y-3 rounded-lg border border-dashed p-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
        dragging ? "border-primary bg-primary/5" : "border-border"
      }`}
      onDragEnter={(e) => {
        if (!e.dataTransfer?.types?.includes("Files")) return;
        e.preventDefault();
        dragDepth.current += 1;
        setDragging(true);
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer?.types?.includes("Files")) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={(e) => {
        if (!e.dataTransfer?.types?.includes("Files")) return;
        e.preventDefault();
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        const files = Array.from(e.dataTransfer?.files ?? []);
        void uploadFiles(files);
      }}
      onPaste={(e) => {
        const files = Array.from(e.clipboardData?.files ?? []);
        if (!files.length) return;
        e.preventDefault();
        void uploadFiles(files);
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => input.current?.click()}
        >
          {dragging ? <Upload /> : <Paperclip />}
          {busy ? "Uploading…" : dragging ? "Drop files to upload" : "Add attachment"}
        </Button>
        <span className="text-xs text-muted-foreground">
          Drag & drop, paste, or select images/PDF · up to 8 MB each
        </span>
      </div>
      <input
        ref={input}
        aria-label="Upload attachment"
        type="file"
        accept="image/png,image/jpeg,image/webp,application/pdf"
        className="hidden"
        multiple
        onChange={(e) => void uploadFiles(Array.from(e.target.files ?? []))}
      />
      {(failure || error) && (
        <p role="alert" className="text-xs text-destructive">
          {failure || error}
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
        {data?.attachments.map((a) => (
          <div key={a.id} className="min-w-0 rounded-md border p-2">
            <HoverHint content={a.name}>
              <a
                href={`/api/attachments/${a.id}`}
                target="_blank"
                rel="noreferrer"
                className="block"
              >
                {a.mime.startsWith("image/") && (
                  <img
                    src={`/api/attachments/${a.id}`}
                    alt={a.name}
                    className="mb-2 h-28 w-full rounded object-contain"
                  />
                )}
                <span className="block truncate text-xs underline">{a.name}</span>
              </a>
            </HoverHint>
            <div className="mt-1 flex items-center justify-between text-xs text-muted-foreground">
              <span>{Math.round(a.size / 1024)} KB</span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-6 w-6"
                aria-label={`Remove ${a.name}`}
                onClick={async () => {
                  if (!confirm(`Remove ${a.name}?`)) return;
                  try {
                    await postJson(`/api/attachments/${a.id}`, undefined, "DELETE");
                    refresh();
                  } catch (e) {
                    setFailure(String(e));
                  }
                }}
              >
                <Trash2 className="h-3 w-3" />
              </Button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
