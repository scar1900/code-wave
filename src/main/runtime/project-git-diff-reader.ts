import { stat } from "node:fs/promises";
import type { ProcessRunner } from "@main/platform/process-runner";
import type { CheckIsFileIgnoredResult, GetProjectGitDiffResult } from "@shared/contracts/ipc";
import { buildProjectGitDiffArgs, parseProjectGitDiff } from "./project-git-diff";

type ProjectGitDiffFailureClassification =
  | "not-a-git-repository"
  | "git-execution-failed";

function errorDetails(error: unknown): string {
  const typedError = error as { stderr?: string; stdout?: string; message?: string };
  const stderr = typeof typedError.stderr === "string" ? typedError.stderr : "";
  const message = error instanceof Error ? error.message : String(error);
  return `${stderr}\n${message}`.trim();
}

/** Classify Git failures without expanding the public IPC result union. */
export function classifyProjectGitDiffFailure(
  error: unknown,
): ProjectGitDiffFailureClassification {
  const combined = errorDetails(error);
  const normalized = combined.toLowerCase();

  if (
    normalized.includes("not a git repository") ||
    normalized.includes("not a git dir") ||
    normalized.includes("does not have a git directory")
  ) {
    return "not-a-git-repository";
  }

  return "git-execution-failed";
}

export class ProjectGitDiffReader {
  constructor(private readonly runner: ProcessRunner) {}

  async read(projectPath: string): Promise<GetProjectGitDiffResult> {
    if (!projectPath || projectPath.trim().length === 0) {
      return { ok: false, reason: "no-active-project", detail: "No project path provided" };
    }
    try {
      const dirStat = await stat(projectPath);
      if (!dirStat.isDirectory()) {
        return { ok: false, reason: "invalid-directory", detail: `Not a directory: ${projectPath}` };
      }
    } catch {
      return { ok: false, reason: "invalid-directory", detail: `Cannot access: ${projectPath}` };
    }

    try {
      const [branch, diff] = await Promise.all([
        this.runner.execFile("git", ["-C", projectPath, "rev-parse", "--abbrev-ref", "HEAD"]),
        this.runner.execFile("git", buildProjectGitDiffArgs(projectPath)),
      ]);
      const branchName = branch.stdout.trim();
      return {
        ok: true,
        diff: parseProjectGitDiff(
          diff.stdout,
          branchName && branchName !== "HEAD" ? branchName : null,
        ),
      };
    } catch (err: unknown) {
      const classification = classifyProjectGitDiffFailure(err);
      return {
        ok: false,
        reason: classification,
        detail: errorDetails(err),
      };
    }
  }

  async checkIgnore(projectPath: string, filePath: string): Promise<CheckIsFileIgnoredResult> {
    if (!projectPath || projectPath.trim().length === 0) {
      return { ok: false, reason: "no-active-project", detail: "No project path provided" };
    }
    try {
      const dirStat = await stat(projectPath);
      if (!dirStat.isDirectory()) {
        return { ok: false, reason: "invalid-directory", detail: `Not a directory: ${projectPath}` };
      }
    } catch {
      return { ok: false, reason: "invalid-directory", detail: `Cannot access: ${projectPath}` };
    }

    try {
      await this.runner.execFile("git", ["-C", projectPath, "check-ignore", filePath]);
      return { ok: true, isIgnored: true };
    } catch (err: unknown) {
      const error = err as { stderr?: string; code?: number | string };
      const stderr = typeof error.stderr === "string" ? error.stderr : "";
      const code = error.code;

      if (stderr.toLowerCase().includes("not a git repository")) {
        return { ok: false, reason: "not-a-git-repository", detail: stderr };
      }
      if (code === 128) {
        return { ok: false, reason: "git-execution-failed", detail: stderr };
      }
      return { ok: true, isIgnored: false };
    }
  }
}
