import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { app } from "electron";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ResolvedGlobalRuntimeConfig } from "@shared/types/provider";

vi.mock("electron", () => ({
  app: {
    isPackaged: false,
    getPath: vi.fn(),
    relaunch: vi.fn(),
    exit: vi.fn(),
  },
}));

type FakeChild = EventEmitter & {
  stdout: PassThrough;
  stderr: PassThrough;
  stdin: {
    write: (payload: string) => boolean;
  };
  kill: (signal?: NodeJS.Signals | number) => boolean;
};

function createFakeChild(): FakeChild {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const child = new EventEmitter() as FakeChild;

  child.stdout = stdout;
  child.stderr = stderr;
  child.stdin = {
    write: (payload: string) => {
      for (const line of payload.split("\n").map((entry) => entry.trim()).filter(Boolean)) {
        const message = JSON.parse(line) as {
          id: string;
          method: string;
          params?: { projectId?: string };
        };
        if (message.method === "bootstrapProject") {
          stdout.write(
            `${JSON.stringify({
              kind: "response",
              id: message.id,
              ok: true,
              result: {
                projectId: message.params?.projectId ?? "project-a",
                agentId: "default",
                sessionId: null,
                runtimeState: "ready",
              },
            })}\n`,
          );
          continue;
        }

        stdout.write(
          `${JSON.stringify({
            kind: "response",
            id: message.id,
            ok: true,
            result: {},
          })}\n`,
        );
      }

      return true;
    },
  };
  child.kill = () => true;

  return child;
}

const runtimeConfig: ResolvedGlobalRuntimeConfig = {
  providers: [
    {
      id: "provider-a",
      runtimeProviderKey: "cw:provider-a",
      type: "openai-compatible",
      label: "Provider A",
      baseUrl: "https://example.com/v1",
      apiKey: "test-key",
      models: [
        {
          id: "model-a",
          modelName: "model-a",
          modelLabel: "Model A",
          contextSize: 200000,
          defaultThinkingLevel: "medium",
        },
      ],
    },
  ],
  activeModelRef: { providerId: "provider-a", modelId: "model-a" },
  routing: { assignments: {} },
  mainAgentOrchestrator: true,
  maxParallelSubagents: 3,
  contextCompression: { autoThreshold: 0.8 },
  projectMemory: { enabled: true },
};

describe("AgentRuntimeAdapter sidecar lifecycle", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("keeps the newest sidecar active when a force-killed older sidecar exits later", async () => {
    const children: FakeChild[] = [];

    vi.doMock("node:child_process", () => ({
      spawn: vi.fn(() => {
        const child = createFakeChild();
        children.push(child);
        return child;
      }),
    }));

    const { AgentRuntimeAdapter } = await import("./agent-runtime-adapter");
    const adapter = new AgentRuntimeAdapter();

    await adapter.initializeWithConfig(
      {
        projectId: "project-a",
        projectPath: "/tmp/project-a",
      },
      runtimeConfig,
    );

    adapter.forceKill();

    await adapter.initializeWithConfig(
      {
        projectId: "project-a",
        projectPath: "/tmp/project-a",
        forceNewSession: true,
      },
      runtimeConfig,
    );

    expect(children).toHaveLength(2);

    children[0].emit("exit", null, "SIGKILL");

    await expect(adapter.sendMessage({ input: "hello" })).resolves.toBeUndefined();
  });

  it("passes composerApprovalPolicy through to bootstrapProject params", async () => {
    let capturedParams: Record<string, unknown> | null = null;

    vi.doMock("node:child_process", () => ({
      spawn: vi.fn(() => {
        const child = createFakeChild();
        const originalWrite = child.stdin.write.bind(child.stdin);
        child.stdin.write = (payload: string) => {
          for (const line of payload.split("\n").map((entry) => entry.trim()).filter(Boolean)) {
            const message = JSON.parse(line) as {
              id: string;
              method: string;
              params?: Record<string, unknown>;
            };
            if (message.method === "bootstrapProject") {
              capturedParams = message.params ?? null;
            }
          }
          return originalWrite(payload);
        };
        return child;
      }),
    }));

    const { AgentRuntimeAdapter } = await import("./agent-runtime-adapter");
    const adapter = new AgentRuntimeAdapter();

    await adapter.initializeWithConfig(
      {
        projectId: "project-a",
        projectPath: "/tmp/project-a",
        composerApprovalPolicy: "yolo",
      },
      runtimeConfig,
    );

    expect(capturedParams).not.toBeNull();
    expect(capturedParams!.approvalPolicy).toBe("yolo");
  });

  it("sends context compression updates to the sidecar", async () => {
    const requests: Array<{ method: string; params?: Record<string, unknown> }> = [];

    vi.doMock("node:child_process", () => ({
      spawn: vi.fn(() => {
        const child = createFakeChild();
        const originalWrite = child.stdin.write.bind(child.stdin);
        child.stdin.write = (payload: string) => {
          for (const line of payload.split("\n").map((entry) => entry.trim()).filter(Boolean)) {
            const message = JSON.parse(line) as {
              method: string;
              params?: Record<string, unknown>;
            };
            requests.push({ method: message.method, params: message.params });
          }
          return originalWrite(payload);
        };
        return child;
      }),
    }));

    const { AgentRuntimeAdapter } = await import("./agent-runtime-adapter");
    const adapter = new AgentRuntimeAdapter();

    await adapter.initializeWithConfig(
      {
        projectId: "project-a",
        projectPath: "/tmp/project-a",
      },
      runtimeConfig,
    );

    await adapter.updateContextCompressionConfig({
      autoThreshold: 0.7,
    });

    expect(
      requests.some(
        (request) =>
          request.method === "contextCompression:setConfig" &&
          request.params?.config &&
          JSON.stringify(request.params.config) ===
            JSON.stringify({ autoThreshold: 0.7 }),
      ),
    ).toBe(true);
  });

  it("defaults approvalPolicy to undefined when composerApprovalPolicy is not provided", async () => {
    let capturedParams: Record<string, unknown> | null = null;

    vi.doMock("node:child_process", () => ({
      spawn: vi.fn(() => {
        const child = createFakeChild();
        const originalWrite = child.stdin.write.bind(child.stdin);
        child.stdin.write = (payload: string) => {
          for (const line of payload.split("\n").map((entry) => entry.trim()).filter(Boolean)) {
            const message = JSON.parse(line) as {
              id: string;
              method: string;
              params?: Record<string, unknown>;
            };
            if (message.method === "bootstrapProject") {
              capturedParams = message.params ?? null;
            }
          }
          return originalWrite(payload);
        };
        return child;
      }),
    }));

    const { AgentRuntimeAdapter } = await import("./agent-runtime-adapter");
    const adapter = new AgentRuntimeAdapter();

    await adapter.initializeWithConfig(
      {
        projectId: "project-a",
        projectPath: "/tmp/project-a",
      },
      runtimeConfig,
    );

    expect(capturedParams).not.toBeNull();
    expect(capturedParams!.approvalPolicy).toBeUndefined();
  });

  it("kills the sidecar on shutdown even when graceful shutdown times out", async () => {
    const killCalls: string[] = [];

    vi.doMock("node:child_process", () => ({
      spawn: vi.fn(() => {
        const child = createFakeChild();
        const originalWrite = child.stdin.write.bind(child.stdin);
        // Don't respond to shutdownRuntime — simulate a stuck sidecar.
        child.stdin.write = (payload: string) => {
          for (const line of payload.split("\n").map((e) => e.trim()).filter(Boolean)) {
            const message = JSON.parse(line) as { id: string; method: string };
            if (message.method === "bootstrapProject") {
              child.stdout.write(
                `${JSON.stringify({
                  kind: "response",
                  id: message.id,
                  ok: true,
                  result: { projectId: "project-a", agentId: "default", sessionId: null, runtimeState: "ready" },
                })}\n`,
              );
            }
            // shutdownRuntime gets no response -> sendRequest will time out
          }
          return originalWrite(payload);
        };
        child.kill = (signal?: NodeJS.Signals | number) => {
          killCalls.push(String(signal ?? "SIGTERM"));
          return true;
        };
        return child;
      }),
    }));

    const { AgentRuntimeAdapter } = await import("./agent-runtime-adapter");
    const adapter = new AgentRuntimeAdapter({
      requestTimeoutMsByMethod: { shutdownRuntime: 50 },
    });

    await adapter.initializeWithConfig(
      { projectId: "project-a", projectPath: "/tmp/project-a" },
      runtimeConfig,
    );

    await adapter.shutdown();

    // shutdown must have attempted to kill the child (at least SIGTERM)
    expect(killCalls.length).toBeGreaterThanOrEqual(1);
    expect(killCalls[0]).toBe("SIGTERM");
  });

  it("passes streamingBehavior through to sendPrompt params", async () => {
    let capturedParams: Record<string, unknown> | null = null;

    vi.doMock("node:child_process", () => ({
      spawn: vi.fn(() => {
        const child = createFakeChild();
        const originalWrite = child.stdin.write.bind(child.stdin);
        child.stdin.write = (payload: string) => {
          for (const line of payload.split("\n").map((entry) => entry.trim()).filter(Boolean)) {
            const message = JSON.parse(line) as {
              method: string;
              params?: Record<string, unknown>;
            };
            if (message.method === "sendPrompt") {
              capturedParams = message.params ?? null;
            }
          }
          return originalWrite(payload);
        };
        return child;
      }),
    }));

    const { AgentRuntimeAdapter } = await import("./agent-runtime-adapter");
    const adapter = new AgentRuntimeAdapter();

    await adapter.initializeWithConfig(
      {
        projectId: "project-a",
        projectPath: "/tmp/project-a",
      },
      runtimeConfig,
    );

    await adapter.sendMessage({
      input: "queue this",
      thinkingLevel: "medium",
      streamingBehavior: "followUp",
    });

    expect(capturedParams).toEqual({
      agentId: "default",
      input: "queue this",
      thinkingLevel: "medium",
      streamingBehavior: "followUp",
    });
  });

  it("sends summarizeSession with messages and focus and resolves the summary", async () => {
    let capturedParams: Record<string, unknown> | null = null;

    vi.doMock("node:child_process", () => ({
      spawn: vi.fn(() => {
        const child = createFakeChild();
        const originalWrite = child.stdin.write.bind(child.stdin);
        child.stdin.write = (payload: string) => {
          for (const line of payload.split("\n").map((entry) => entry.trim()).filter(Boolean)) {
            const message = JSON.parse(line) as {
              id: string;
              method: string;
              params?: Record<string, unknown>;
            };
            if (message.method === "summarizeSession") {
              capturedParams = message.params ?? null;
              child.stdout.write(
                `${JSON.stringify({
                  kind: "response",
                  id: message.id,
                  ok: true,
                  result: { summary: "历史会话摘要" },
                })}\n`,
              );
              return true;
            }
          }
          return originalWrite(payload);
        };
        return child;
      }),
    }));

    const { AgentRuntimeAdapter } = await import("./agent-runtime-adapter");
    const adapter = new AgentRuntimeAdapter();

    await adapter.initializeWithConfig(
      {
        projectId: "project-a",
        projectPath: "/tmp/project-a",
      },
      runtimeConfig,
    );

    const messages = [
      { role: "user" as const, text: "帮我把登录改成 OAuth" },
      { role: "assistant" as const, text: "已改为 OAuth 并移除了密码登录" },
    ];
    const result = await adapter.summarizeSession({ messages, focus: "只总结认证决策" });

    expect(capturedParams).toEqual({ messages, focus: "只总结认证决策" });
    expect(result).toEqual({ ok: true, summary: "历史会话摘要" });
  });

  it("sends injectContext with the full payload", async () => {
    let capturedParams: Record<string, unknown> | null = null;

    vi.doMock("node:child_process", () => ({
      spawn: vi.fn(() => {
        const child = createFakeChild();
        const originalWrite = child.stdin.write.bind(child.stdin);
        child.stdin.write = (payload: string) => {
          for (const line of payload.split("\n").map((entry) => entry.trim()).filter(Boolean)) {
            const message = JSON.parse(line) as {
              method: string;
              params?: Record<string, unknown>;
            };
            if (message.method === "injectContext") {
              capturedParams = message.params ?? null;
            }
          }
          return originalWrite(payload);
        };
        return child;
      }),
    }));

    const { AgentRuntimeAdapter } = await import("./agent-runtime-adapter");
    const adapter = new AgentRuntimeAdapter();

    await adapter.initializeWithConfig(
      {
        projectId: "project-a",
        projectPath: "/tmp/project-a",
      },
      runtimeConfig,
    );

    const result = await adapter.injectContext({
      content: "历史会话摘要",
      source: "图标资源整理与底座设计",
      sessionFile: "/tmp/project-a/.code-wave/sessions/session-a.jsonl",
      focus: null,
      injectedAt: 1752700000000,
    });

    expect(capturedParams).toEqual({
      content: "历史会话摘要",
      source: "图标资源整理与底座设计",
      sessionFile: "/tmp/project-a/.code-wave/sessions/session-a.jsonl",
      focus: null,
      injectedAt: 1752700000000,
    });
    expect(result).toEqual({ ok: true });
  });

  it("keeps the sidecar reason when summarizeSession or injectContext fails", async () => {
    vi.doMock("node:child_process", () => ({
      spawn: vi.fn(() => {
        const child = createFakeChild();
        const originalWrite = child.stdin.write.bind(child.stdin);
        child.stdin.write = (payload: string) => {
          for (const line of payload.split("\n").map((entry) => entry.trim()).filter(Boolean)) {
            const message = JSON.parse(line) as { id: string; method: string };
            if (message.method === "summarizeSession" || message.method === "injectContext") {
              child.stdout.write(
                `${JSON.stringify({
                  kind: "response",
                  id: message.id,
                  ok: false,
                  error:
                    message.method === "summarizeSession"
                      ? "Summary generation returned no content"
                      : "Session is streaming",
                })}\n`,
              );
              return true;
            }
          }
          return originalWrite(payload);
        };
        return child;
      }),
    }));

    const { AgentRuntimeAdapter } = await import("./agent-runtime-adapter");
    const adapter = new AgentRuntimeAdapter();

    await adapter.initializeWithConfig(
      {
        projectId: "project-a",
        projectPath: "/tmp/project-a",
      },
      runtimeConfig,
    );

    await expect(
      adapter.summarizeSession({ messages: [{ role: "user", text: "hi" }], focus: null }),
    ).resolves.toEqual({ ok: false, reason: "Summary generation returned no content" });
    await expect(
      adapter.injectContext({
        content: "摘要",
        source: "标题",
        sessionFile: "/tmp/session-a.jsonl",
        focus: null,
        injectedAt: 1752700000000,
      }),
    ).resolves.toEqual({ ok: false, reason: "Session is streaming" });
  });

  it("rejects summarizeSession and injectContext when the sidecar does not answer in time", async () => {
    vi.doMock("node:child_process", () => ({
      spawn: vi.fn(() => {
        const child = createFakeChild();
        const originalWrite = child.stdin.write.bind(child.stdin);
        child.stdin.write = (payload: string) => {
          for (const line of payload.split("\n").map((entry) => entry.trim()).filter(Boolean)) {
            const message = JSON.parse(line) as { method: string };
            if (message.method === "summarizeSession" || message.method === "injectContext") {
              // Never respond — force the adapter-side timeout.
              return true;
            }
          }
          return originalWrite(payload);
        };
        return child;
      }),
    }));

    const { AgentRuntimeAdapter } = await import("./agent-runtime-adapter");
    const adapter = new AgentRuntimeAdapter({
      requestTimeoutMsByMethod: { summarizeSession: 50, injectContext: 50 },
    });

    await adapter.initializeWithConfig(
      {
        projectId: "project-a",
        projectPath: "/tmp/project-a",
      },
      runtimeConfig,
    );

    await expect(
      adapter.summarizeSession({ messages: [{ role: "user", text: "hi" }], focus: null }),
    ).rejects.toThrow("sidecar request timed out: summarizeSession");
    await expect(
      adapter.injectContext({
        content: "摘要",
        source: "标题",
        sessionFile: "/tmp/session-a.jsonl",
        focus: null,
        injectedAt: 1752700000000,
      }),
    ).rejects.toThrow("sidecar request timed out: injectContext");
  });

  it("returns Runtime not initialized for summarizeSession and injectContext before bootstrap", async () => {
    vi.doMock("node:child_process", () => ({
      spawn: vi.fn(() => createFakeChild()),
    }));

    const { AgentRuntimeAdapter } = await import("./agent-runtime-adapter");
    const adapter = new AgentRuntimeAdapter();

    await expect(
      adapter.summarizeSession({ messages: [{ role: "user", text: "hi" }], focus: null }),
    ).resolves.toEqual({ ok: false, reason: "Runtime not initialized" });
    await expect(
      adapter.injectContext({
        content: "摘要",
        source: "标题",
        sessionFile: "/tmp/session-a.jsonl",
        focus: null,
        injectedAt: 1752700000000,
      }),
    ).resolves.toEqual({ ok: false, reason: "Runtime not initialized" });
  });

  it("persists sidecar stderr to a per-sidecar log under userData/logs", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "code-wave-stderr-log-"));
    vi.mocked(app.getPath).mockImplementation((name: string) =>
      name === "userData" ? dataDir : "",
    );

    let child: FakeChild | null = null;
    vi.doMock("node:child_process", () => ({
      spawn: vi.fn(() => {
        child = createFakeChild();
        return child;
      }),
    }));

    // resetModules 后必须重新加载被测模块，让 doMock 的 child_process 生效。
    const { AgentRuntimeAdapter } = await import("./agent-runtime-adapter");
    const adapter = new AgentRuntimeAdapter();
    await adapter.initializeWithConfig(
      { projectId: "project-a", projectPath: "/tmp/project-a" },
      runtimeConfig,
    );

    child!.stderr.write("[sidecar] permission cancelled tool=bash toolCallId=t1 reason=turn-aborted\n");
    const { promise: flushed, resolve: markFlushed } = Promise.withResolvers<void>();
    setImmediate(markFlushed);
    await flushed;

    const logsDir = join(dataDir, "logs");
    const files = readdirSync(logsDir);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^sidecar-.+\.log$/);
    expect(readFileSync(join(logsDir, files[0]), "utf8")).toContain(
      "permission cancelled tool=bash toolCallId=t1 reason=turn-aborted",
    );

    vi.mocked(app.getPath).mockReset();
  });
});
