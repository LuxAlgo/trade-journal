import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const originalDir = process.env.JOURNAL_DATA_DIR;
const scratch = mkdtempSync(join(tmpdir(), "journal-progress-edit-"));
process.env.JOURNAL_DATA_DIR = scratch;

const { db, progressRules, progressChecks, settings } = await import("../src/db");
const { GET, POST, DELETE } = await import("../src/app/api/workspace/[resource]/route");

const ctx = { params: Promise.resolve({ resource: "progress" }) };
const postProgress = (body: unknown) =>
  POST(
    new Request("http://localhost/api/workspace/progress", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    ctx,
  );

beforeEach(() => {
  vi.stubEnv("JOURNAL_PASSWORD", "");
  db.delete(progressChecks).run();
  db.delete(progressRules).run();
  db.delete(settings).run();
});

afterAll(() => {
  db.$client.close();
  vi.unstubAllEnvs();
  if (originalDir === undefined) delete process.env.JOURNAL_DATA_DIR;
  else process.env.JOURNAL_DATA_DIR = originalDir;
  rmSync(scratch, { recursive: true, force: true });
});

it("updates an existing progress routine while preserving check history", async () => {
  const createRes = await postProgress({
    title: "Mark 4H liquidity",
    stage: "Before trading",
    weekdays: Array.from({ length: 7 }, (_, i) => i),
  });
  expect(createRes.status).toBe(200);
  const { id } = await createRes.json();

  const stateRes = await GET(new Request("http://localhost/api/workspace/progress"), ctx);
  const { today } = await stateRes.json();

  const checkRes = await postProgress({ ruleId: id, date: today, done: true });
  expect(checkRes.status).toBe(200);

  const editRes = await postProgress({
    id,
    title: "Mark 4H liquidity & set limit orders",
    stage: "During trading",
    weekdays: Array.from({ length: 6 }, (_, i) => i),
  });
  expect(editRes.status).toBe(200);
  expect(await editRes.json()).toEqual({ id });

  const afterRes = await GET(new Request("http://localhost/api/workspace/progress"), ctx);
  const after = await afterRes.json();
  expect(after.rules).toHaveLength(1);
  expect(after.rules[0]).toMatchObject({
    id,
    title: "Mark 4H liquidity & set limit orders",
    stage: "During trading",
    weekdays: Array.from({ length: 6 }, (_, i) => i),
  });
  expect(after.checks).toHaveLength(1);
  expect(after.checks[0]).toMatchObject({ ruleId: id, date: today, done: true });
});

it("rejects editing a non-existent routine id", async () => {
  const res = await postProgress({
    id: "missing-id",
    title: "Valid title",
    stage: "After trading",
    weekdays: Array.from({ length: 7 }, (_, i) => i),
  });
  expect(res.status).toBe(400);
});

it("archives, restores, and permanently deletes a progress routine", async () => {
  const createRes = await postProgress({
    title: "Temporary rule",
    stage: "Before trading",
    weekdays: Array.from({ length: 7 }, (_, i) => i),
  });
  const { id } = await createRes.json();

  const del = (body: unknown) =>
    DELETE(
      new Request("http://localhost/api/workspace/progress", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
      ctx,
    );

  expect((await del({ id })).status).toBe(200);
  let state = await (await GET(new Request("http://localhost/api/workspace/progress"), ctx)).json();
  expect(state.rules[0].archivedAt).toBeTruthy();

  expect((await del({ id, restore: true })).status).toBe(200);
  state = await (await GET(new Request("http://localhost/api/workspace/progress"), ctx)).json();
  expect(state.rules[0].archivedAt).toBeNull();

  expect((await del({ id, permanent: true })).status).toBe(200);
  state = await (await GET(new Request("http://localhost/api/workspace/progress"), ctx)).json();
  expect(state.rules).toHaveLength(0);
});
