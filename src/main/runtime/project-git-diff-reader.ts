import { stat } from "node:fs/promises";
import type { ProcessRunner } from "@main/platform/process-runner";
import type { CheckIsFileIgnoredResult, GetProjectGitDiffResult } from "@shared/contracts/ipc";
import { buildProjectGitDiffArgs, parseProjectGitDiff } from "./project-git-diff";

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
      // Node 的 execFile rejection：err.message 仅含 "Command failed: ..."，
      // 真正的 git 错误文本在 err.stderr。两个 git 命令并行跑（rev-parse + diff HEAD），
      // Promise.all 取最先 reject 的那个，message 格式可能不稳定。
      // 稳健做法：把 stderr 和 message 一起当作检测源，并优先看 stderr。
      const error = err as { stderr?: string; stdout?: string; code?: number | string; message?: string };
      const stderr = typeof error.stderr === "string" ? error.stderr : "";
      const message = err instanceof Error ? err.message : String(err);
      const combined = `${stderr}\n${message}`;
      // git 退出码 128 涵盖太多致命错误（含 empty-repo HEAD ambiguous），
      // 不能仅凭 code 判定。必须看到 stderr/message 里的明确文案。
      const isNotRepo =
        combined.includes("not a git repository") ||
        combined.includes("not a git dir") ||
        combined.includes("does not have a git directory");
      if (isNotRepo) {
        return { ok: false, reason: "not-a-git-repository", detail: combined.trim() };
      }
      return { ok: false, reason: "git-execution-failed", detail: combined.trim() };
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

      if (stderr.includes("not a git repository")) {
        return { ok: false, reason: "not-a-git-repository", detail: stderr };
      }
      if (code === 128) {
        return { ok: false, reason: "git-execution-failed", detail: stderr };
      }
      return { ok: true, isIgnored: false };
    }
  }
}
