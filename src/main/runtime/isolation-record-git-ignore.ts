import { appendFile, mkdir, readFile } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import type { ProcessRunner } from "@main/platform/process-runner";

/**
 * The isolation records file is per-machine agent state. Once it is committed, every checkout
 * or stash restores records whose branches may be long gone, and they can never be merged again.
 */
const EXCLUDE_PATTERN = ".omp/isolation-records.json";

export type IsolationRecordsGitExcluder = (projectPath: string) => Promise<void>;

/**
 * Adds the isolation records file to the repository-local exclude list (`.git/info/exclude`),
 * which is never committed. Best effort: resolves without effect outside a git repository or
 * when git is unavailable.
 */
export function createIsolationRecordsGitExcluder(runner: ProcessRunner): IsolationRecordsGitExcluder {
  return async (projectPath: string): Promise<void> => {
    try {
      const { stdout } = await runner.execFile(
        "git",
        ["-C", projectPath, "rev-parse", "--git-path", "info/exclude"],
        { timeout: 5_000 },
      );
      const excludePath = stdout.trim();
      const resolvedPath = isAbsolute(excludePath) ? excludePath : join(projectPath, excludePath);
      const current = await readFile(resolvedPath, "utf8").catch(() => "");
      if (current.split(/\r?\n/).includes(EXCLUDE_PATTERN)) return;
      await mkdir(dirname(resolvedPath), { recursive: true });
      await appendFile(
        resolvedPath,
        `${current === "" || current.endsWith("\n") ? "" : "\n"}${EXCLUDE_PATTERN}\n`,
        "utf8",
      );
    } catch {
      // Not a git repository or git unavailable: nothing to exclude.
    }
  };
}
