vi.mock("@oh-my-pi/pi-natives", () => ({ IsoBackendKind: { AUTO: 0, RCOPY: 1 } }));

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  IsolationHandle,
  NestedRepoPatch,
  WorktreeBaseline,
} from "@oh-my-pi/pi-coding-agent/task/worktree";
import { SessionIsolationManager, pruneStaleIsolationRecords } from "./session-isolation-manager";
import type { SdkDeps } from "./session-isolation-manager";
import { IsolationSessionRecordStore, type IsolationRecord } from "./isolation-session-record-store";

const baseline: WorktreeBaseline = {
  root: {
    repoRoot: "/repo",
    headCommit: "abc123",
    staged: "",
    unstaged: "",
    untracked: [],
    untrackedPatch: "",
  },
  nested: [],
};

const handle: IsolationHandle = {
  mergedDir: "/isolated/repo",
  backend: 0 as unknown as IsolationHandle["backend"],
  fellBack: false,
  fallbackReason: null,
};

const nestedPatches: NestedRepoPatch[] = [
  { relativePath: "nested", patch: "diff --git a/file b/file" },
];

function createDeps(): SdkDeps {
  return {
    getRepoRoot: vi.fn().mockResolvedValue("/repo"),
    captureBaseline: vi.fn().mockResolvedValue(baseline),
    parseIsolationMode: vi.fn().mockReturnValue(0),
    ensureIsolation: vi.fn().mockResolvedValue(handle),
    captureDeltaPatch: vi.fn().mockResolvedValue({
      rootPatch: "diff",
      nestedPatches: [],
    }),
    commitToBranch: vi.fn().mockResolvedValue({
      branchName: "task/abc",
      nestedPatches: [],
    }),
    mergeTaskBranches: vi.fn().mockResolvedValue({
      merged: ["task/abc"],
      failed: [],
    }),
    applyNestedPatches: vi.fn().mockResolvedValue([]),
    branchExists: vi.fn().mockResolvedValue(true),
    cleanupTaskBranches: vi.fn().mockResolvedValue(undefined),
    cleanupIsolation: vi.fn().mockResolvedValue(undefined),
  };
}

describe("SessionIsolationManager", () => {
  it("prepares isolation by resolving the repository, capturing a baseline, then creating isolation", async () => {
    const deps = createDeps();
    const manager = new SessionIsolationManager(deps);

    const result = await manager.prepare("/project", "task-1");

    expect(deps.getRepoRoot).toHaveBeenCalledWith("/project");
    expect(deps.captureBaseline).toHaveBeenCalledWith("/repo");
    expect(deps.ensureIsolation).toHaveBeenCalledWith("/repo", "task-1", undefined);
    expect(result.baseline).toBe(baseline);
    expect(result.handle).toBe(handle);
    expect(result.backendInfo.fellBack).toBe(false);
  });

  it("passes undefined to the SDK for automatic isolation mode", async () => {
    const deps = createDeps();
    const manager = new SessionIsolationManager(deps);

    await manager.prepare("/project", "task-1");

    expect(deps.ensureIsolation).toHaveBeenCalledWith("/repo", "task-1", undefined);
  });

  it("parses an explicit SDK mode before passing it to ensureIsolation", async () => {
    const deps = createDeps();
    deps.parseIsolationMode = vi.fn().mockReturnValue(1);
    const manager = new SessionIsolationManager(deps);

    await manager.prepare("/project", "task-2", "rcopy");

    expect(deps.parseIsolationMode).toHaveBeenCalledWith("rcopy");
    expect(deps.ensureIsolation).toHaveBeenCalledWith("/repo", "task-2", 1);
  });

  it("rejects the disabled mode without passing an undefined backend to ensureIsolation", async () => {
    const deps = createDeps();
    const manager = new SessionIsolationManager(deps);

    await expect(manager.prepare("/project", "task-3", "none")).rejects.toThrow(
      "Isolation mode 'none' must skip",
    );
    expect(deps.ensureIsolation).not.toHaveBeenCalled();
  });

  it("cleans up a no-op isolation after committing no changes", async () => {
    const deps = createDeps();
    deps.commitToBranch = vi.fn().mockResolvedValue(null);
    deps.captureDeltaPatch = vi.fn().mockResolvedValue({ rootPatch: "", nestedPatches: [] });
    const manager = new SessionIsolationManager(deps);

    const result = await manager.finalize(handle, baseline, "task-1");

    expect(result).toEqual({ ok: true, state: "no-changes" });
    expect(deps.cleanupIsolation).toHaveBeenCalledWith(handle);
  });

  it("cleans up and returns the task branch after a successful commit", async () => {
    const deps = createDeps();
    deps.commitToBranch = vi.fn().mockResolvedValue({
      branchName: "task/xyz",
      nestedPatches,
    });
    const manager = new SessionIsolationManager(deps);

    const result = await manager.finalize(handle, baseline, "task-1");

    expect(result).toEqual({
      ok: true,
      state: "committed",
      branchName: "task/xyz",
      nestedPatches,
    });
    expect(deps.cleanupIsolation).toHaveBeenCalledWith(handle);
  });

  it("preserves isolation when delta capture fails", async () => {
    const deps = createDeps();
    deps.captureDeltaPatch = vi.fn().mockRejectedValue(new Error("capture failed"));
    const manager = new SessionIsolationManager(deps);

    const result = await manager.finalize(handle, baseline, "task-1");

    expect(result).toMatchObject({
      ok: false,
      state: "recoverable-error",
      reason: "capture failed",
      handle,
      baseline,
    });
    expect(deps.cleanupIsolation).not.toHaveBeenCalled();
  });

  it("preserves isolation when committing the delta fails", async () => {
    const deps = createDeps();
    deps.captureDeltaPatch = vi.fn().mockResolvedValue({ rootPatch: "diff", nestedPatches: [] });
    deps.commitToBranch = vi.fn().mockRejectedValue(new Error("commit failed"));
    const manager = new SessionIsolationManager(deps);

    const result = await manager.finalize(handle, baseline, "task-1");

    expect(result).toMatchObject({
      ok: false,
      state: "recoverable-error",
      reason: "commit failed",
    });
    expect(deps.cleanupIsolation).not.toHaveBeenCalled();
  });

  it("applies nested patches and cleans up branches only after every root merge succeeds", async () => {
    const deps = createDeps();
    const manager = new SessionIsolationManager(deps);

    const result = await manager.merge("/repo", [
      { branchName: "task/a", taskId: "a", nestedPatches },
    ]);

    expect(result).toEqual({ ok: true, state: "merged" });
    expect(deps.applyNestedPatches).toHaveBeenCalledWith("/repo", nestedPatches);
    expect(deps.cleanupTaskBranches).toHaveBeenCalledWith("/repo", ["task/a"]);
  });

  it("preserves branches when any root branch merge fails", async () => {
    const deps = createDeps();
    deps.mergeTaskBranches = vi.fn().mockResolvedValue({
      merged: [],
      failed: ["task/b"],
      conflict: "conflict in file.ts",
    });
    const manager = new SessionIsolationManager(deps);

    const result = await manager.merge("/repo", [
      { branchName: "task/b", taskId: "b" },
    ]);

    expect(result).toMatchObject({
      ok: false,
      state: "conflict",
      succeeded: [],
    });
    expect(deps.applyNestedPatches).not.toHaveBeenCalled();
    expect(deps.cleanupTaskBranches).not.toHaveBeenCalled();
  });

  it("preserves branches when applying nested patches fails", async () => {
    const deps = createDeps();
    deps.applyNestedPatches = vi.fn().mockRejectedValue(new Error("nested patch failure"));
    const manager = new SessionIsolationManager(deps);

    const result = await manager.merge("/repo", [
      { branchName: "task/c", taskId: "c", nestedPatches },
    ]);

    expect(result).toMatchObject({
      ok: false,
      state: "failed",
      detail: "nested patch failure",
      succeeded: ["task/c"],
    });
    expect(deps.cleanupTaskBranches).not.toHaveBeenCalled();
  });

  it("treats records whose branch no longer exists as merged without touching the repo", async () => {
    const deps = createDeps();
    deps.branchExists = vi.fn().mockResolvedValue(false);
    const manager = new SessionIsolationManager(deps);

    const result = await manager.merge("/repo", [{ branchName: "omp/task/gone", taskId: "gone" }]);

    expect(result).toEqual({ ok: true, state: "merged" });
    expect(deps.mergeTaskBranches).not.toHaveBeenCalled();
    expect(deps.cleanupTaskBranches).not.toHaveBeenCalled();
  });

  it("reports stale branches as skipped while merging the existing ones", async () => {
    const deps = createDeps();
    deps.branchExists = vi.fn(async (_repoRoot: string, branchName: string) => branchName !== "omp/task/gone");
    const manager = new SessionIsolationManager(deps);

    deps.mergeTaskBranches = vi.fn().mockResolvedValue({
      merged: [],
      failed: ["task/live"],
      conflict: "conflict in file.ts",
    });
    const result = await manager.merge("/repo", [
      { branchName: "omp/task/gone", taskId: "gone" },
      { branchName: "task/live", taskId: "live" },
    ]);

    expect(result).toEqual({ ok: false, state: "conflict", detail: "conflict in file.ts", succeeded: [], skipped: ["omp/task/gone"] });
    expect(deps.mergeTaskBranches).toHaveBeenCalledWith("/repo", [{ branchName: "task/live", taskId: "live" }]);
  });
});

describe("pruneStaleIsolationRecords", () => {
  let projectPath = "";

  const record = (taskId: string, branchName: string): IsolationRecord => ({
    taskId,
    description: null,
    branchName,
    nestedPatchCount: 0,
    backend: "rcopy",
    workspaceMode: "isolated-write",
    createdAt: new Date().toISOString(),
    state: "pending-merge",
  });

  beforeEach(() => {
    projectPath = mkdtempSync(join(tmpdir(), "omp-prune-records-"));
  });

  afterEach(() => {
    rmSync(projectPath, { recursive: true, force: true });
  });

  it("deletes pending-merge records whose branch no longer exists and keeps the rest", async () => {
    const store = new IsolationSessionRecordStore(projectPath);
    await store.save([record("gone", "omp/task/gone"), record("live", "omp/task/live")]);
    const deps = createDeps();
    deps.branchExists = vi.fn(async (_repoRoot: string, branchName: string) => branchName === "omp/task/live");

    const remaining = await pruneStaleIsolationRecords(
      new SessionIsolationManager(deps),
      projectPath,
      await store.loadAll(),
    );

    expect(remaining.map((entry) => entry.taskId)).toEqual(["live"]);
    await expect(store.loadAll()).resolves.toMatchObject([{ taskId: "live" }]);
  });

  it("leaves the records untouched when the repository cannot be inspected", async () => {
    const store = new IsolationSessionRecordStore(projectPath);
    const records = [record("gone", "omp/task/gone")];
    await store.save(records);
    const deps = createDeps();
    deps.getRepoRoot = vi.fn().mockRejectedValue(new Error("not a git repository"));

    await expect(
      pruneStaleIsolationRecords(new SessionIsolationManager(deps), projectPath, records),
    ).resolves.toEqual(records);
    await expect(store.loadAll()).resolves.toEqual(records);
  });

  it("does not touch git when there is nothing to inspect", async () => {
    const manager = { getRepoRoot: vi.fn(), findMissingBranches: vi.fn() };

    await expect(pruneStaleIsolationRecords(manager, projectPath, [])).resolves.toEqual([]);
    expect(manager.getRepoRoot).not.toHaveBeenCalled();
  });
});
