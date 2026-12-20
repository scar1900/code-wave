import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import { discoverProviderModels } from "./provider-model-discovery";

const mocks = vi.hoisted(() => ({
  spawn: vi.fn(),
  resolveBunExecutable: vi.fn(() => "bun"),
  buildSidecarEnv: vi.fn(async (base: NodeJS.ProcessEnv) => ({
    ...base,
    HTTPS_PROXY: "http://127.0.0.1:7890",
  })),
}));

vi.mock("node:child_process", () => ({ spawn: mocks.spawn }));
vi.mock("electron", () => ({ app: { isPackaged: true } }));
vi.mock("@main/platform/path-env", () => ({
  resolveBunExecutable: mocks.resolveBunExecutable,
  getMacOsPathWithLocalBin: (path: string | undefined) => path ?? "",
}));
vi.mock("@main/platform/proxy-settings", () => ({
  buildSidecarEnv: mocks.buildSidecarEnv,
}));

describe("discoverProviderModels", () => {
  beforeEach(() => {
    mocks.spawn.mockReset();
    mocks.buildSidecarEnv.mockClear();
    mocks.resolveBunExecutable.mockClear();
  });

  it("spawns the helper with the proxy environment from buildSidecarEnv", async () => {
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
          `${JSON.stringify({ ok: true, models: [] })}\n`,
        );
        child.emit("exit", 0);
      }),
    });
    mocks.spawn.mockReturnValue(child);

    const result = await discoverProviderModels({
      provider: "openai-compatible",
      apiKey: "k",
      baseUrl: "https://x.example/v1",
    });

    expect(result).toEqual([]);
    expect(mocks.buildSidecarEnv).toHaveBeenCalledTimes(1);
    expect(mocks.resolveBunExecutable).toHaveBeenCalledTimes(1);
    expect(mocks.resolveBunExecutable).toHaveBeenCalledWith({
      isPackaged: true,
      resourcesPath: process.resourcesPath,
    });
    expect(mocks.buildSidecarEnv).toHaveBeenCalledWith(process.env);
    const env = mocks.spawn.mock.calls[0]?.[2]?.env;
    expect(env.HTTPS_PROXY).toBe("http://127.0.0.1:7890");
    expect(child.stdin.write).toHaveBeenCalledWith(
      `${JSON.stringify({ provider: "openai-compatible", apiKey: "k", baseUrl: "https://x.example/v1" })}\n`,
    );
  });
});
