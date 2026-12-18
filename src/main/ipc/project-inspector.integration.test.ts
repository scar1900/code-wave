import { describe, it, expect, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { IPC_CHANNELS } from "@shared/contracts/ipc";
import type { IpcMain, IpcMainInvokeEvent } from "electron";
import { registerProjectInspectorIpc } from "./register-project-inspector-ipc";
import { ProjectGitDiffReader } from "@main/runtime/project-git-diff-reader";
import { ProjectTextFileReader } from "@main/runtime/project-text-file-reader";
import { nodeProcessRunner } from "@main/platform/process-runner";

function initRepo(dir: string): void {
  execFileSync("git", ["init", dir], { stdio: "pipe" });
  execFileSync("git", ["config", "user.email", "test@test.com"], {
    cwd: dir,
    stdio: "pipe",
  });
  execFileSync("git", ["config", "user.name", "Test"], {
    cwd: dir,
    stdio: "pipe",
  });
}

describe("project-inspector IPC handlers (integration)", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs) {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // best-effort cleanup
      }
    }
    dirs.length = 0;
  });

  function tmpDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "code-wave-test-inspector-ipc-"));
    dirs.push(dir);
    return dir;
  }

  // Fake ipcMain.handle registry — needs unchecked cast because Electron's
  // IpcMain interface is extensive and only `handle` is needed here.
  function createFakeIpcMain() {
    const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>();

    const fake = {
      _handlers: handlers,
      handle(channel: string, listener: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<unknown>) {
        handlers.set(channel, (...args: unknown[]) => listener({} as IpcMainInvokeEvent, ...args));
      },
    } as unknown as IpcMain & { _handlers: typeof handlers };
    return fake;
  }

  it("project:get-git-diff returns diff for a repo with changes", async () => {
    const dir = tmpDir();
    initRepo(dir);

    // Create and commit a baseline file
    writeFileSync(join(dir, "src.txt"), "original\n");
    execFileSync("git", ["add", "src.txt"], { cwd: dir, stdio: "pipe" });
    execFileSync("git", ["commit", "-m", "initial"], { cwd: dir, stdio: "pipe" });

    // Modify the file
    writeFileSync(join(dir, "src.txt"), "modified\n");

    // Stage a new file
    writeFileSync(join(dir, "readme.txt"), "# Readme\n");
    execFileSync("git", ["add", "readme.txt"], { cwd: dir, stdio: "pipe" });

    const fakeIpcMain = createFakeIpcMain();
    const gitDiffReader = new ProjectGitDiffReader(nodeProcessRunner);
    const textFileReader = new ProjectTextFileReader();
    registerProjectInspectorIpc({
      ipcMain: fakeIpcMain,
      projectGitDiffReader: gitDiffReader,
      projectTextFileReader: textFileReader,
    });

    const handler = fakeIpcMain._handlers.get(IPC_CHANNELS.projectGetGitDiff)!;
    expect(handler).toBeDefined();

    const result = await handler({ projectPath: dir });
    expect(result).toHaveProperty("ok", true);
    if (result && typeof result === "object" && "ok" in result && result.ok) {
      const data = result as { ok: true; diff: { files: Array<{ newPath?: string; oldPath?: string }>; additions: number } };
      expect(data.diff.files.length).toBeGreaterThanOrEqual(1);
      const names = data.diff.files.map((f) => f.newPath ?? f.oldPath);
      expect(names).toContain("src.txt");
    }
  });

  it("project:read-text-file returns content for an existing file", async () => {
    const dir = tmpDir();
    initRepo(dir);

    writeFileSync(join(dir, "readme.md"), "# Hello\nWorld\n");

    const fakeIpcMain = createFakeIpcMain();
    const gitDiffReader = new ProjectGitDiffReader(nodeProcessRunner);
    const textFileReader = new ProjectTextFileReader();
    registerProjectInspectorIpc({
      ipcMain: fakeIpcMain,
      projectGitDiffReader: gitDiffReader,
      projectTextFileReader: textFileReader,
    });

    const handler = fakeIpcMain._handlers.get(IPC_CHANNELS.projectReadTextFile)!;
    expect(handler).toBeDefined();

    const result = await handler({ projectPath: dir, filePath: "readme.md" });
    expect(result).toHaveProperty("ok", true);
    if (result && typeof result === "object" && "ok" in result && result.ok) {
      const data = result as { ok: true; content: string };
      expect(data.content).toBe("# Hello\nWorld\n");
    }
  });

  it("project:read-text-file rejects file outside project", async () => {
    const dir = tmpDir();
    initRepo(dir);

    const fakeIpcMain = createFakeIpcMain();
    const gitDiffReader = new ProjectGitDiffReader(nodeProcessRunner);
    const textFileReader = new ProjectTextFileReader();
    registerProjectInspectorIpc({
      ipcMain: fakeIpcMain,
      projectGitDiffReader: gitDiffReader,
      projectTextFileReader: textFileReader,
    });

    const handler = fakeIpcMain._handlers.get(IPC_CHANNELS.projectReadTextFile)!;
    expect(handler).toBeDefined();

    const result = await handler({ projectPath: dir, filePath: "../outside.txt" });
    expect(result).toHaveProperty("ok", false);
    if (result && typeof result === "object" && "ok" in result && !result.ok) {
      const data = result as { ok: false; reason: string };
      expect(data.reason).toBe("outside-project");
    }
  });

  it("project:get-git-diff rejects invalid directory", async () => {
    const fakeIpcMain = createFakeIpcMain();
    const gitDiffReader = new ProjectGitDiffReader(nodeProcessRunner);
    const textFileReader = new ProjectTextFileReader();
    registerProjectInspectorIpc({
      ipcMain: fakeIpcMain,
      projectGitDiffReader: gitDiffReader,
      projectTextFileReader: textFileReader,
    });

    const handler = fakeIpcMain._handlers.get(IPC_CHANNELS.projectGetGitDiff)!;
    expect(handler).toBeDefined();

    const result = await handler({ projectPath: "/nonexistent/path/12345" });
    expect(result).toHaveProperty("ok", false);
  });
});
