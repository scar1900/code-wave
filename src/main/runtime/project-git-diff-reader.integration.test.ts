import { describe, it, expect, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { nodeProcessRunner } from "@main/platform/process-runner";
import { ProjectGitDiffReader } from "./project-git-diff-reader";

function initRepo(dir: string): void {
  execFileSync("git", ["init", dir], { stdio: "pipe" });
  execFileSync("git", ["config", "user.email", "test@test.com"], { cwd: dir, stdio: "pipe" });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir, stdio: "pipe" });
}

describe("ProjectGitDiffReader (integration)", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs) {
      if (existsSync(dir)) {
        execFileSync("rm", ["-rf", dir], { stdio: "pipe" });
      }
    }
    dirs.length = 0;
  });

  function tmpDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "code-wave-test-gitdiff-"));
    dirs.push(dir);
    return dir;
  }

  it("returns diff for a repo with modified and staged files", async () => {
    const dir = tmpDir();
    initRepo(dir);

    // Create and commit existing.ts
    writeFileSync(join(dir, "existing.ts"), "console.log('old');\n");
    execFileSync("git", ["add", "existing.ts"], { cwd: dir, stdio: "pipe" });
    execFileSync("git", ["commit", "-m", "initial"], { cwd: dir, stdio: "pipe" });

    // Modify existing.ts
    writeFileSync(join(dir, "existing.ts"), "console.log('new');\n");

    // Create and stage README.md
    writeFileSync(join(dir, "README.md"), "# Readme\n");
    execFileSync("git", ["add", "README.md"], { cwd: dir, stdio: "pipe" });

    const reader = new ProjectGitDiffReader(nodeProcessRunner);
    const result = await reader.read(dir);

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("Expected ok");
    expect(result.diff.files).toHaveLength(2);

    // Files should both be present (order depends on git internals)
    const names = result.diff.files.map((f) => f.newPath ?? f.oldPath);
    expect(names).toContain("existing.ts");
    expect(names).toContain("README.md");

    expect(result.diff.additions).toBeGreaterThan(0);
  });

  it("rejects invalid directory", async () => {
    const reader = new ProjectGitDiffReader(nodeProcessRunner);
    const result = await reader.read("/nonexistent/path/12345");
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("Expected failure");
    expect(result.reason).toBe("invalid-directory");
  });

  it("rejects blank project path", async () => {
    const reader = new ProjectGitDiffReader(nodeProcessRunner);
    const result = await reader.read("");
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("Expected failure");
    expect(result.reason).toBe("no-active-project");
  });

  it("handles mocked git execution failure", async () => {
    const dir = tmpDir();
    const mockRunner = {
      execFile: async () => {
        throw new Error("fatal: not a git repository");
      },
    };
    const reader = new ProjectGitDiffReader(mockRunner);
    const result = await reader.read(dir);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("Expected failure");
    expect(result.reason).toBe("not-a-git-repository");
  });

  it("handles generic git execution failure", async () => {
    const dir = tmpDir();
    const mockRunner = {
      execFile: async () => {
        throw new Error("something went wrong");
      },
    };
    const reader = new ProjectGitDiffReader(mockRunner);
    const result = await reader.read(dir);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("Expected failure");
    expect(result.reason).toBe("git-execution-failed");
  });
});
