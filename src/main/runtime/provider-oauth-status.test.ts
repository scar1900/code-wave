import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import { hasOAuthCredential } from "./provider-oauth-status";

const mocks = vi.hoisted(() => ({
  spawn: vi.fn(),
  resolveBunExecutable: vi.fn(() => "bun"),
}));

vi.mock("node:child_process", () => ({ spawn: mocks.spawn }));
vi.mock("electron", () => ({ app: { isPackaged: true } }));
vi.mock("@main/platform/path-env", () => ({
  resolveBunExecutable: mocks.resolveBunExecutable,
  getMacOsPathWithLocalBin: (path: string | undefined) => path ?? "",
}));
vi.mock("@main/platform/proxy-settings", () => ({
  buildSidecarEnv: vi.fn(async (base: NodeJS.ProcessEnv) => base),
}));

describe("hasOAuthCredential", () => {
  beforeEach(() => {
    mocks.spawn.mockReset();
    mocks.resolveBunExecutable.mockClear();
  });

  it("resolves the helper runtime from the packaged app resources", async () => {
    const child = new EventEmitter() as EventEmitter & {
      stdout: EventEmitter;
      stderr: EventEmitter;
      stdin: EventEmitter & { write: Mock; end: Mock };
    };
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = Object.assign(new EventEmitter(), {
      write: vi.fn(),
      end: vi.fn(() => {
        child.stdout.emit(
          "data",
          `${JSON.stringify({ ok: true, hasOAuth: false })}\n`,
        );
        child.emit("exit", 0);
      }),
    });
    mocks.spawn.mockReturnValue(child);

    await expect(hasOAuthCredential("openai-codex")).resolves.toBe(false);

    expect(mocks.resolveBunExecutable).toHaveBeenCalledTimes(1);
    expect(mocks.resolveBunExecutable).toHaveBeenCalledWith({
      isPackaged: true,
      resourcesPath: process.resourcesPath,
    });
  });
});
