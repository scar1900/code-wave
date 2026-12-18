import { access, readdir, stat } from "node:fs/promises";
import { join, relative } from "node:path";
import type { ProcessRunner } from "@main/platform/process-runner";

export const MAX_UNTRACKED_FILES = 5_000;
export const MAX_UNTRACKED_BYTES = 256 * 1024 * 1024; // 256 MiB

const STAT_BATCH_SIZE = 64;
const ROOT_SCOPE = "the project root";

export type IsolationPreflightLimits = {
  maxFiles?: number;
  maxBytes?: number;
};

const TIME_BUDGET_ERROR = /timed out|timeout|ETIMEDOUT/i;

type UntrackedListing =
  | { status: "listed"; files: string[] }
  | { status: "timed-out" }
  | { status: "failed" };

function footprintError(
  scope: string,
  fileCount: number,
  bytes: number,
  cumulativeFiles?: number,
): Error {
  const megabytes = Math.round(bytes / (1024 * 1024));
  const cumulative =
    cumulativeFiles === undefined ? "" : `, cumulative ${cumulativeFiles} files`;
  const remedy =
    cumulativeFiles === undefined
      ? "Commit or .gitignore untracked files, then retry"
      : "Commit or .gitignore its untracked files, or remove the stale worktree, then retry";
  return new Error(
    `Isolated workspace is unavailable for this project: untracked footprint is too large in ${scope} (${fileCount} files, ~${megabytes} MB${cumulative}). ${remedy} — or use a shared-write session.`,
  );
}

/**
 * Find nested git repositories under `repoRoot`, mirroring the SDK's baseline
 * walk. The SDK captures a baseline per nested repository and concatenates all
 * of them into the same shim process, so their untracked footprints belong to
 * the same budget as the root repository's.
 *
 * Intentional difference: the SDK also skips registered submodules. Counting a
 * submodule's footprint here only makes the guard more conservative, and this
 * project has none.
 */
async function discoverNestedRepos(repoRoot: string): Promise<string[]> {
  const nested: string[] = [];

  async function walk(dir: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === "node_modules" || entry.name === ".git") continue;
      if (!entry.isDirectory()) continue;
      const fullPath = join(dir, entry.name);
      try {
        await access(join(fullPath, ".git"));
      } catch {
        await walk(fullPath);
        continue;
      }
      nested.push(relative(repoRoot, fullPath));
      // A nested repo owns its own tree; the SDK does not walk into it either.
    }
  }

  await walk(repoRoot);
  return nested;
}

async function listUntracked(
  runner: ProcessRunner,
  repoPath: string,
): Promise<UntrackedListing> {
  try {
    const { stdout } = await runner.execFile(
      "git",
      ["-C", repoPath, "ls-files", "--others", "--exclude-standard", "-z"],
      { timeout: 30_000, maxBuffer: 64 * 1024 * 1024 },
    );
    return { status: "listed", files: stdout.split("\0").filter(Boolean) };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    // A time-out means the listing itself cannot finish: treat it as a
    // pathological repository instead of silently proceeding.
    return TIME_BUDGET_ERROR.test(detail)
      ? { status: "timed-out" }
      : { status: "failed" };
  }
}

/**
 * Cheap guard against pathological untracked footprints. Capturing a baseline
 * for a repository with tens of thousands of untracked files makes the SDK
 * concatenate a `git diff --no-index --binary` per file, which OOMs the Bun
 * sidecar before the session ever starts. The SDK does this for every nested
 * repository it discovers, so the limits apply to the cumulative footprint.
 */
export function createIsolationPreflight(
  runner: ProcessRunner,
  limits: IsolationPreflightLimits = {},
): (projectPath: string) => Promise<void> {
  const maxFiles = limits.maxFiles ?? MAX_UNTRACKED_FILES;
  const maxBytes = limits.maxBytes ?? MAX_UNTRACKED_BYTES;

  return async (projectPath: string): Promise<void> => {
    const rootListing = await listUntracked(runner, projectPath);
    // A non-timeout git failure means the repository cannot be inspected (or is
    // not one at all): leave the decision to the session bootstrap.
    if (rootListing.status === "failed") {
      return;
    }
    if (rootListing.status === "timed-out") {
      throw footprintError(ROOT_SCOPE, 0, 0);
    }

    const totals = { files: 0, bytes: 0 };

    const measure = async (
      scope: string,
      repoPath: string,
      files: readonly string[],
      nested: boolean,
    ): Promise<void> => {
      let repoBytes = 0;
      totals.files += files.length;
      if (totals.files > maxFiles) {
        throw footprintError(scope, files.length, 0, nested ? totals.files : undefined);
      }

      for (let index = 0; index < files.length; index += STAT_BATCH_SIZE) {
        const batch = files.slice(index, index + STAT_BATCH_SIZE);
        const sizes = await Promise.all(
          batch.map(async (file) => {
            try {
              const info = await stat(join(repoPath, file));
              return info.size;
            } catch {
              return 0;
            }
          }),
        );
        for (const size of sizes) {
          repoBytes += size;
          totals.bytes += size;
        }
        if (totals.bytes > maxBytes) {
          throw footprintError(
            scope,
            files.length,
            repoBytes,
            nested ? totals.files : undefined,
          );
        }
      }
    };

    if (rootListing.files.length > 0) {
      await measure(ROOT_SCOPE, projectPath, rootListing.files, false);
    }

    for (const nestedPath of await discoverNestedRepos(projectPath)) {
      const scope = `nested repo "${nestedPath}"`;
      const nestedRepoPath = join(projectPath, nestedPath);
      const listing = await listUntracked(runner, nestedRepoPath);
      if (listing.status === "timed-out") {
        throw footprintError(scope, 0, 0, totals.files);
      }
      // An unreadable nested repository is the bootstrap's problem, not ours:
      // skip it and keep the rest of the budget honest.
      if (listing.status === "failed" || listing.files.length === 0) {
        continue;
      }
      await measure(scope, nestedRepoPath, listing.files, true);
    }
  };
}
