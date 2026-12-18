import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProcessRunner } from "@main/platform/process-runner";
import { nodeProcessRunner } from "@main/platform/process-runner";
import { createIsolationPreflight } from "./isolation-preflight";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

function commitAll(dir: string, message: string): void {
  execFileSync("git", ["add", "-A"], { cwd: dir });
  execFileSync(
    "git",
    [
      "-c",
      "user.email=test@example.com",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "user.name=Preflight Test",
      "commit",
      "--quiet",
      "-m",
      message,
    ],
    { cwd: dir },
  );
}

describe("createIsolationPreflight", () => {
  it("passes a project with no untracked files", async () => {
    const runner = {
      execFile: vi.fn().mockResolvedValue({ stdout: "", stderr: "" }),
    } satisfies ProcessRunner;

    await expect(
      createIsolationPreflight(runner)("/workspace/clean"),
    ).resolves.toBeUndefined();
    expect(runner.execFile).toHaveBeenCalledWith(
      "git",
      [
        "-C",
        "/workspace/clean",
        "ls-files",
        "--others",
        "--exclude-standard",
        "-z",
      ],
      { timeout: 30_000, maxBuffer: 64 * 1024 * 1024 },
    );
  });

  it("rejects when the untracked file count exceeds the limit", async () => {
    const runner = {
      execFile: vi
        .fn()
        .mockResolvedValue({ stdout: "a.txt\0b.txt\0c.txt\0", stderr: "" }),
    } satisfies ProcessRunner;

    await expect(
      createIsolationPreflight(runner, { maxFiles: 2 })("/workspace/many"),
    ).rejects.toThrow(/untracked footprint is too large in the project root \(3 files,/);
  });

  it("rejects when the untracked byte total exceeds the limit", async () => {
    const projectDir = await mkdtemp(join(tmpdir(), "isolation-preflight-"));
    tempDirs.push(projectDir);
    const files = ["one.bin", "two.bin", "three.bin"];
    for (const file of files) {
      await writeFile(join(projectDir, file), Buffer.alloc(1024, 1));
    }
    const runner = {
      execFile: vi
        .fn()
        .mockResolvedValue({ stdout: `${files.join("\0")}\0`, stderr: "" }),
    } satisfies ProcessRunner;

    await expect(
      createIsolationPreflight(runner, { maxBytes: 100 })(projectDir),
    ).rejects.toThrow(/untracked footprint is too large in the project root \(3 files,/);
  });

  it("passes through when git cannot list files", async () => {
    const runner = {
      execFile: vi.fn().mockRejectedValue(new Error("fatal: not a git repository")),
    } satisfies ProcessRunner;

    await expect(
      createIsolationPreflight(runner)("/workspace/plain"),
    ).resolves.toBeUndefined();
  });

  it("rejects when the listing itself times out", async () => {
    const runner = {
      execFile: vi
        .fn()
        .mockRejectedValue(
          new Error("Command failed: git ls-files — timed out after 30000ms"),
        ),
    } satisfies ProcessRunner;

    await expect(
      createIsolationPreflight(runner)("/workspace/slow"),
    ).rejects.toThrow(/untracked footprint/);
  });

  it("rejects a real repository with a pathological untracked footprint", async () => {
    const projectDir = await mkdtemp(join(tmpdir(), "isolation-preflight-"));
    tempDirs.push(projectDir);
    execFileSync("git", ["init", "--quiet"], { cwd: projectDir });
    writeFileSync(join(projectDir, "tracked.txt"), "tracked\n");
    execFileSync("git", ["add", "tracked.txt"], { cwd: projectDir });
    execFileSync(
      "git",
      [
        "-c",
        "user.email=test@example.com",
        "-c",
        "commit.gpgsign=false",
        "-c",
        "user.name=Preflight Test",
        "commit",
        "--quiet",
        "-m",
        "init",
      ],
      { cwd: projectDir },
    );
    for (let index = 0; index < 6_000; index += 1) {
      writeFileSync(join(projectDir, `untracked-${index}.txt`), "x");
    }

    await expect(
      createIsolationPreflight(nodeProcessRunner)(projectDir),
    ).rejects.toThrow(
      /untracked footprint is too large in the project root \(6000 files,/,
    );
  }, 30_000);

  it("rejects a nested stale worktree with too many untracked files", async () => {
    const projectDir = await mkdtemp(join(tmpdir(), "isolation-preflight-"));
    tempDirs.push(projectDir);
    execFileSync("git", ["init", "--quiet"], { cwd: projectDir });
    writeFileSync(join(projectDir, ".gitignore"), "node_modules/\n");
    writeFileSync(join(projectDir, "tracked.txt"), "tracked\n");
    commitAll(projectDir, "init");

    const worktreePath = join(projectDir, ".worktrees", "stale");
    execFileSync("git", ["worktree", "add", worktreePath, "-b", "stale", "HEAD"], {
      cwd: projectDir,
      stdio: "ignore",
    });
    // Old branches predate the ignore file, just like the bootstrap worktree.
    rmSync(join(worktreePath, ".gitignore"));
    commitAll(worktreePath, "drop ignore");
    for (let index = 0; index < 11; index += 1) {
      writeFileSync(join(worktreePath, `untracked-${index}.txt`), "x");
    }

    await expect(
      createIsolationPreflight(nodeProcessRunner, { maxFiles: 10 })(projectDir),
    ).rejects.toThrow(/nested repo "\.worktrees\/stale" \(11 files,/);
  }, 30_000);

  it("passes when the root and its nested worktree are clean", async () => {
    const projectDir = await mkdtemp(join(tmpdir(), "isolation-preflight-"));
    tempDirs.push(projectDir);
    execFileSync("git", ["init", "--quiet"], { cwd: projectDir });
    writeFileSync(join(projectDir, ".gitignore"), "node_modules/\n.worktrees/\n");
    writeFileSync(join(projectDir, "tracked.txt"), "tracked\n");
    commitAll(projectDir, "init");
    execFileSync(
      "git",
      ["worktree", "add", join(projectDir, ".worktrees", "clean"), "-b", "clean", "HEAD"],
      { cwd: projectDir, stdio: "ignore" },
    );

    await expect(
      createIsolationPreflight(nodeProcessRunner)(projectDir),
    ).resolves.toBeUndefined();
  }, 30_000);

  it("rejects when root and nested footprints only exceed the limit together", async () => {
    const projectDir = await mkdtemp(join(tmpdir(), "isolation-preflight-"));
    tempDirs.push(projectDir);
    execFileSync("git", ["init", "--quiet"], { cwd: projectDir });
    writeFileSync(join(projectDir, ".gitignore"), "node_modules/\nnested/\n");
    writeFileSync(join(projectDir, "tracked.txt"), "tracked\n");
    commitAll(projectDir, "init");

    const nestedDir = join(projectDir, "nested");
    mkdirSync(nestedDir);
    execFileSync("git", ["init", "--quiet"], { cwd: nestedDir });
    for (let index = 0; index < 4; index += 1) {
      writeFileSync(join(projectDir, `root-${index}.txt`), "x");
    }
    for (let index = 0; index < 8; index += 1) {
      writeFileSync(join(nestedDir, `nested-${index}.txt`), "x");
    }

    await expect(
      createIsolationPreflight(nodeProcessRunner, { maxFiles: 10 })(projectDir),
    ).rejects.toThrow(
      /nested repo "nested" \(8 files, ~0 MB, cumulative 12 files\)/,
    );
  }, 30_000);

  it("skips a nested repository whose listing fails", async () => {
    const projectDir = await mkdtemp(join(tmpdir(), "isolation-preflight-"));
    tempDirs.push(projectDir);
    const nestedDir = join(projectDir, "nested");
    mkdirSync(nestedDir);
    writeFileSync(join(nestedDir, ".git"), "gitdir: /nonexistent\n");

    const runner = {
      execFile: vi.fn(async (_file: string, args: string[]) => {
        if (args[args.indexOf("-C") + 1] === projectDir) {
          return { stdout: "", stderr: "" };
        }
        throw new Error("fatal: not a git repository");
      }),
    } satisfies ProcessRunner;

    await expect(
      createIsolationPreflight(runner)(projectDir),
    ).resolves.toBeUndefined();
    expect(runner.execFile).toHaveBeenCalledTimes(2);
  });

  it.skipIf(!process.env.PREFLIGHT_REAL_REPO)(
    "real repo: code-wave nested stale worktree",
    async () => {
      await expect(
        createIsolationPreflight(nodeProcessRunner)(
          "/Users/demo/Projects/code-wave",
        ),
      ).rejects.toThrow(/\.worktrees\/code-wave-bootstrap/);
    },
    30_000,
  );
});
