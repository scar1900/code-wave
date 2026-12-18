import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  IsolationSessionRecordStore,
  type IsolationRecord,
} from "./isolation-session-record-store";

const EXCLUDE_PATTERN = ".omp/isolation-records.json";

let testDir = "";

const createRecord = (taskId: string): IsolationRecord => ({
  taskId,
  description: null,
  branchName: `task/${taskId}`,
  nestedPatchCount: 0,
  backend: "rcopy",
  workspaceMode: "isolated-write",
  createdAt: new Date().toISOString(),
  state: "pending-merge",
});

describe("IsolationSessionRecordStore", () => {
  beforeEach(() => {
    testDir = mkdtempSync(join(tmpdir(), "omp-isolation-records-"));
  });

  afterEach(() => {
    rmSync(testDir, { recursive: true, force: true });
  });

  it("returns an empty array when no records exist", async () => {
    const records = await new IsolationSessionRecordStore(testDir).loadAll();

    expect(records).toEqual([]);
  });

  it("persists added records outside a git repository", async () => {
    const store = new IsolationSessionRecordStore(testDir);
    await store.addRecord(createRecord("task-1"));

    await expect(store.loadAll()).resolves.toMatchObject([{ taskId: "task-1" }]);
  });

  it("removes only records matching supplied task IDs", async () => {
    const store = new IsolationSessionRecordStore(testDir);
    await store.addRecord(createRecord("task-1"));
    await store.addRecord(createRecord("task-2"));

    await store.removeRecords(["task-1"]);

    await expect(store.loadAll()).resolves.toMatchObject([{ taskId: "task-2" }]);
  });

  it("excludes the records file from git so a later checkout cannot restore stale records", async () => {
    execFileSync("git", ["init", "--quiet"], { cwd: testDir });
    const store = new IsolationSessionRecordStore(testDir);
    await store.addRecord(createRecord("task-1"));
    await store.addRecord(createRecord("task-2"));

    const exclude = readFileSync(join(testDir, ".git", "info", "exclude"), "utf8");

    expect(exclude.split("\n").filter((line) => line === EXCLUDE_PATTERN)).toHaveLength(1);
    const status = execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], {
      cwd: testDir,
      encoding: "utf8",
    });
    expect(status).not.toContain("isolation-records.json");
  });
});
