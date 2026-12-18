// node_modules/@oh-my-pi/pi-coding-agent packages are Bun-side only.
// Node 24's type-stripping refuses to process .ts files under node_modules.
// Runtime SDK functions execute through isolation-sdk-bridge in a Bun subprocess,
// while all SDK-related types remain local and are erased at compile time.

/** Baseline state for a single git repository. Keep in sync with worktree.ts. */
export interface RepoBaseline {
  repoRoot: string;
  headCommit: string;
  staged: string;
  unstaged: string;
  untracked: string[];
  untrackedPatch: string;
}

/** Baseline state for the project, including any nested git repos. */
export interface WorktreeBaseline {
  root: RepoBaseline;
  /** Nested git repos (path relative to root.repoRoot). */
  nested: Array<{ relativePath: string; baseline: RepoBaseline }>;
}

export interface NestedRepoPatch {
  relativePath: string;
  patch: string;
}

/** User-facing isolation mode names. Keep in sync with worktree.ts. */
export type TaskIsolationMode =
  | "none"
  | "auto"
  | "apfs"
  | "btrfs"
  | "zfs"
  | "reflink"
  | "overlayfs"
  | "projfs"
  | "block-clone"
  | "rcopy"
  | "worktree"
  | "fuse-overlay"
  | "fuse-projfs";

export interface IsolationHandle {
  /** Merged view materialised by the backend. */
  mergedDir: string;
  /** Backend the PAL actually used (numeric IsoBackendKind). */
  backend: number;
  /** True when the resolver downgraded from preferred to backend. */
  fellBack: boolean;
  /** Optional reason associated with fellBack. */
  fallbackReason: string | null;
}
import type { IsolationBackendInfo, SessionWorkspaceMode } from "@shared/contracts/ipc";
import { buildBridgedSdkDeps } from "./isolation-sdk-bridge";
import { IsolationSessionRecordStore, type IsolationRecord } from "./isolation-session-record-store";

// ---------------------------------------------------------------------------
// Types (no runtime SDK imports — Electron main process uses Node, not Bun)
// ---------------------------------------------------------------------------

/** Signature of `parseIsolationMode` return type. */
type ParsedIsolationKind = number | undefined;

export interface MergeTaskBranchesResult {
  merged: string[];
  failed: string[];
  conflict?: string;
  stashConflict?: string;
}

export type SdkDeps = {
  getRepoRoot: (cwd: string) => Promise<string>;
  captureBaseline: (repoRoot: string) => Promise<WorktreeBaseline>;
  parseIsolationMode: (mode: TaskIsolationMode) => ParsedIsolationKind | Promise<ParsedIsolationKind>;
  ensureIsolation: (baseCwd: string, id: string, preferred?: ParsedIsolationKind) => Promise<IsolationHandle>;
  captureDeltaPatch: (isolationDir: string, baseline: WorktreeBaseline) => Promise<{ rootPatch: string; nestedPatches: NestedRepoPatch[] }>;
  commitToBranch: (isolationDir: string, baseline: WorktreeBaseline, taskId: string, description?: string) => Promise<{ branchName?: string; nestedPatches: NestedRepoPatch[] } | null>;
  mergeTaskBranches: (repoRoot: string, branches: Array<{ branchName: string; taskId: string; description?: string }>) => Promise<MergeTaskBranchesResult>;
  branchExists: (repoRoot: string, branchName: string) => Promise<boolean>;
  cleanupTaskBranches: (repoRoot: string, branches: string[]) => Promise<void>;
  applyNestedPatches: (repoRoot: string, patches: NestedRepoPatch[]) => Promise<string[]>;
  cleanupIsolation: (handle: IsolationHandle) => Promise<void>;
};

export type MergeBranch = {
  branchName: string;
  taskId: string;
  description?: string;
  nestedPatches?: NestedRepoPatch[];
};

/** The only workspace mode that may use this manager's prepare lifecycle. */
export type IsolatedWorkspaceMode = Extract<SessionWorkspaceMode, "isolated-write">;

export type PrepareResult = {
  baseline: WorktreeBaseline;
  handle: IsolationHandle;
  backendInfo: IsolationBackendInfo;
};

export type FinalizeResult =
  | { ok: true; state: "committed"; branchName: string; nestedPatches: NestedRepoPatch[] }
  | { ok: true; state: "no-changes" }
  | {
      ok: false;
      state: "recoverable-error";
      reason: string;
      handle: IsolationHandle;
      baseline: WorktreeBaseline;
    };

export type MergeResult =
  | { ok: true; state: "merged" }
  | {
      ok: false;
      state: "failed" | "conflict" | "stashConflict";
      detail: string;
      succeeded: string[];
      /** Branches that no longer exist in the repo (already merged or deleted); their records are stale. */
      skipped: string[];
    };

// ---------------------------------------------------------------------------
// SDK bridge — runtime SDK operations run in Bun to avoid Node 24 type stripping.
// ---------------------------------------------------------------------------

function buildRealDeps(overrides?: Partial<SdkDeps>): Promise<SdkDeps> {
  return buildBridgedSdkDeps(overrides);
}

// ---------------------------------------------------------------------------
// Manager
// ---------------------------------------------------------------------------

/**
 * Coordinates the SDK's isolation lifecycle without implementing git operations itself.
 * Callers invoke it only for the isolated-write workspace mode; shared-write and read-only
 * sessions do not create an isolation handle.
 *
 * Construct with `{ deps }` in tests; omit for production (Bun subprocess bridge).
 */
export class SessionIsolationManager {
  private depsReady: Promise<SdkDeps>;

  constructor(deps?: Partial<SdkDeps>) {
    // If ALL deps are provided, skip the Bun subprocess bridge entirely.
    if (deps && Object.keys(deps).length === 11) {
      this.depsReady = Promise.resolve(deps as SdkDeps);
    } else {
      this.depsReady = buildRealDeps(deps);
    }
  }

  async getRepoRoot(cwd: string): Promise<string> {
    const deps = await this.depsReady;
    return deps.getRepoRoot(cwd);
  }

  async prepare(
    projectPath: string,
    taskId: string,
    preferred?: TaskIsolationMode | ParsedIsolationKind,
  ): Promise<PrepareResult> {
    const deps = await this.depsReady;
    const repoRoot = await deps.getRepoRoot(projectPath);
    const baseline = await deps.captureBaseline(repoRoot);
    const resolvedPreferred = await resolvePreferred(deps, preferred);
    const handle = await deps.ensureIsolation(repoRoot, taskId, resolvedPreferred);

    return {
      baseline,
      handle,
      backendInfo: {
        backend: String(handle.backend),
        fellBack: !!handle.fellBack,
        fallbackReason: handle.fallbackReason ?? null,
      },
    };
  }

  async finalize(
    handle: IsolationHandle,
    baseline: WorktreeBaseline,
    taskId: string,
    description?: string,
  ): Promise<FinalizeResult> {
    const deps = await this.depsReady;
    try {
      void (await deps.captureDeltaPatch(handle.mergedDir, baseline));
      const result = await deps.commitToBranch(
        handle.mergedDir,
        baseline,
        taskId,
        description,
      );

      if (result === null) {
        await deps.cleanupIsolation(handle);
        return { ok: true, state: "no-changes" };
      }

      if (!result.branchName) {
        throw new Error("Isolation commit completed without a branch name");
      }

      await deps.cleanupIsolation(handle);
      return {
        ok: true,
        state: "committed",
        branchName: result.branchName,
        nestedPatches: result.nestedPatches,
      };
    } catch (error) {
      return {
        ok: false,
        state: "recoverable-error",
        reason: error instanceof Error ? error.message : String(error),
        handle,
        baseline,
      };
    }
  }

  async merge(repoRoot: string, branches: MergeBranch[]): Promise<MergeResult> {
    const deps = await this.depsReady;
    // Branches deleted outside the app cannot be cherry-picked; treat them as already merged.
    const stale = new Set(await this.findMissingBranches(repoRoot, branches.map((branch) => branch.branchName)));
    branches = branches.filter((branch) => !stale.has(branch.branchName));
    if (branches.length === 0) return { ok: true, state: "merged" };
    let mergeResult: MergeTaskBranchesResult;
    try {
      mergeResult = await deps.mergeTaskBranches(repoRoot, branches);
    } catch (error) {
      return {
        ok: false,
        state: "failed",
        detail: error instanceof Error ? error.message : String(error),
        succeeded: [],
        skipped: [...stale],
      };
    }

    if (mergeResult.failed.length > 0) {
      return {
        ok: false,
        state: mergeResult.stashConflict
          ? "stashConflict"
          : mergeResult.conflict
            ? "conflict"
            : "failed",
        detail: mergeResult.stashConflict ?? mergeResult.conflict ?? mergeResult.failed.join(", "),
        succeeded: mergeResult.merged,
        skipped: [...stale],
      };
    }

    const nestedPatches = branches.flatMap((branch) => branch.nestedPatches ?? []);
    try {
      await deps.applyNestedPatches(repoRoot, nestedPatches);
    } catch (error) {
      return {
        ok: false,
        state: "failed",
        detail: error instanceof Error ? error.message : String(error),
        succeeded: branches.map((branch) => branch.branchName),
        skipped: [...stale],
      };
    }

    await deps.cleanupTaskBranches(
      repoRoot,
      branches.map((branch) => branch.branchName),
    );
    return { ok: true, state: "merged" };
  }

  /** Branch names among `branchNames` that no longer resolve to a commit. */
  async findMissingBranches(repoRoot: string, branchNames: string[]): Promise<string[]> {
    const deps = await this.depsReady;
    const missing: string[] = [];
    for (const branchName of branchNames) {
      if (!(await deps.branchExists(repoRoot, branchName))) missing.push(branchName);
    }
    return missing;
  }

  async recover(handle: IsolationHandle): Promise<void> {
    const deps = await this.depsReady;
    try {
      await deps.cleanupIsolation(handle);
    } catch {
      // Abandoned isolation cleanup is best effort.
    }
  }
}

/**
 * Pending-merge records whose branch no longer exists can never be merged: the branch was merged
 * or deleted outside the app, and a later checkout of a committed records file brings the record
 * back. Drops them from the store so they stop surfacing as pending. Best effort: when git is
 * unavailable the records are returned untouched.
 */
export async function pruneStaleIsolationRecords(
  manager: Pick<SessionIsolationManager, "getRepoRoot" | "findMissingBranches">,
  projectPath: string,
  records: IsolationRecord[],
): Promise<IsolationRecord[]> {
  if (records.length === 0) return records;
  const store = new IsolationSessionRecordStore(projectPath);
  try {
    const repoRoot = await manager.getRepoRoot(projectPath);
    const missing = new Set(
      await manager.findMissingBranches(
        repoRoot,
        records.map((record) => record.branchName),
      ),
    );
    if (missing.size === 0) return records;
    await store.removeRecords(
      records.filter((record) => missing.has(record.branchName)).map((record) => record.taskId),
    );
    return records.filter((record) => !missing.has(record.branchName));
  } catch {
    return records;
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function resolvePreferred(
  deps: SdkDeps,
  preferred: TaskIsolationMode | ParsedIsolationKind | undefined,
): Promise<ParsedIsolationKind> {
  if (typeof preferred !== "string") return preferred;
  if (preferred === "none") {
    throw new Error("Isolation mode 'none' must skip SessionIsolationManager.prepare");
  }
  return deps.parseIsolationMode(preferred as TaskIsolationMode);
}
