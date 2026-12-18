import { describe, expect, it, vi } from "vitest";
import type { ProcessRunner } from "@main/platform/process-runner";
import { GitBranchReader } from "./git-branch-reader";

describe("GitBranchReader", () => {
  it("returns the current branch name for a normal repository", async () => {
    const runner = {
      execFile: vi.fn().mockResolvedValue({
        stdout: "feature/environment-panel\n",
        stderr: "",
      }),
    } satisfies ProcessRunner;

    const reader = new GitBranchReader(runner);

    await expect(reader.read("/tmp/project")).resolves.toEqual({
      ok: true,
      branchName: "feature/environment-panel",
      isDetached: false,
      commitSha: null,
    });
  });

  it("falls back to a detached-head snapshot when git reports HEAD", async () => {
    const runner = {
      execFile: vi
        .fn()
        .mockResolvedValueOnce({ stdout: "HEAD\n", stderr: "" })
        .mockResolvedValueOnce({ stdout: "1a2b3c4\n", stderr: "" }),
    } satisfies ProcessRunner;

    const reader = new GitBranchReader(runner);

    await expect(reader.read("/tmp/project")).resolves.toEqual({
      ok: true,
      branchName: "Detached HEAD",
      isDetached: true,
      commitSha: "1a2b3c4",
    });
  });

  it("maps non-git directories to a controlled failure", async () => {
    const runner = {
      execFile: vi.fn().mockRejectedValue(new Error("fatal: not a git repository")),
    } satisfies ProcessRunner;

    const reader = new GitBranchReader(runner);

    await expect(reader.read("/tmp/project")).resolves.toEqual({
      ok: false,
      reason: "not-a-git-repository",
      detail: "fatal: not a git repository",
    });
  });
});
