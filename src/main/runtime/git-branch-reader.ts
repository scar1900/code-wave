import type { ProcessRunner } from "@main/platform/process-runner";
import type { GetCurrentGitBranchResult } from "@shared/contracts/ipc";

export class GitBranchReader {
  constructor(private readonly runner: ProcessRunner) {}

  async read(projectPath: string): Promise<GetCurrentGitBranchResult> {
    try {
      const branch = await this.runner.execFile("git", [
        "-C",
        projectPath,
        "rev-parse",
        "--abbrev-ref",
        "HEAD",
      ]);
      const branchName = branch.stdout.trim();

      if (branchName && branchName !== "HEAD") {
        return {
          ok: true,
          branchName,
          isDetached: false,
          commitSha: null,
        };
      }

      const detached = await this.runner.execFile("git", [
        "-C",
        projectPath,
        "rev-parse",
        "--short",
        "HEAD",
      ]);

      return {
        ok: true,
        branchName: "Detached HEAD",
        isDetached: true,
        commitSha: detached.stdout.trim() || null,
      };
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return detail.includes("not a git repository")
        ? {
            ok: false,
            reason: "not-a-git-repository",
            detail,
          }
        : {
            ok: false,
            reason: "branch-unavailable",
            detail,
          };
    }
  }
}
