import { describe, expect, it, vi } from "vitest";
import { join } from "node:path";
import { app } from "electron";
import { AgentRuntimeAdapter } from "./agent-runtime-adapter";
import { classifyApprovalRequest } from "./permission-classifier";
import {
  getProjectSessionState,
  resetProjectSessionState,
  setProjectSessionState,
} from "./project-session-store";

vi.mock("electron", () => ({
  app: {
    isPackaged: false,
  },
}));

describe("AgentRuntimeAdapter.parseSidecarMessage", () => {
  it("parses sidecar response messages", () => {
    const message = AgentRuntimeAdapter.parseSidecarMessage(
      JSON.stringify({
        kind: "response",
        id: "1",
        ok: true,
        result: {
          projectId: "project-a",
          agentId: "default",
          sessionId: "session-a",
          runtimeState: "ready",
        },
      }),
    );

    expect(message).toEqual({
      kind: "response",
      id: "1",
      ok: true,
      result: {
        projectId: "project-a",
        agentId: "default",
        sessionId: "session-a",
        runtimeState: "ready",
      },
    });
  });

  it("parses sidecar event envelopes", () => {
    const message = AgentRuntimeAdapter.parseSidecarMessage(
      JSON.stringify({
        kind: "event",
        payload: {
          projectId: "project-a",
          agentId: "default",
          sessionId: "session-a",
          event: {
            type: "text-delta",
            delta: "hello",
          },
        },
      }),
    );

    expect(message).toEqual({
      kind: "event",
      payload: {
        projectId: "project-a",
        agentId: "default",
        sessionId: "session-a",
        event: {
          type: "text-delta",
          delta: "hello",
        },
      },
    });
  });

  it("parses approval-requested sidecar events", () => {
    const message = AgentRuntimeAdapter.parseSidecarMessage(
      JSON.stringify({
        kind: "event",
        payload: {
          projectId: "project-a",
          agentId: "default",
          sessionId: "session-a",
          event: {
            type: "approval-requested",
            request: {
              requestId: "approval-1",
              toolCallId: "tool-1",
              toolName: "bash",
              title: "git commit -m test",
              projectId: "project-a",
              agentId: "default",
              sessionId: "session-a",
              rawInput: { command: "git commit -m test" },
            },
          },
        },
      }),
    );

    expect(message).toEqual({
      kind: "event",
      payload: {
        projectId: "project-a",
        agentId: "default",
        sessionId: "session-a",
        event: {
          type: "approval-requested",
          request: {
            requestId: "approval-1",
            toolCallId: "tool-1",
            toolName: "bash",
            title: "git commit -m test",
            projectId: "project-a",
            agentId: "default",
            sessionId: "session-a",
            rawInput: { command: "git commit -m test" },
          },
        },
      },
    });
  });

  it("parses bootstrap requests with resolved provider config", () => {
    const message = AgentRuntimeAdapter.parseSidecarMessage(
      JSON.stringify({
        kind: "response",
        id: "2",
        ok: true,
        result: {
          projectId: "project-a",
          agentId: "default",
          sessionId: null,
          runtimeState: "ready",
        },
      }),
    );

    expect(message).toEqual({
      kind: "response",
      id: "2",
      ok: true,
      result: {
        projectId: "project-a",
        agentId: "default",
        sessionId: null,
        runtimeState: "ready",
      },
    });
  });

  it("parses a sidecar response for active-model switching", () => {
    const message = AgentRuntimeAdapter.parseSidecarMessage(
      JSON.stringify({
        kind: "response",
        id: "switch-1",
        ok: true,
        result: {
          switched: true,
          runtimeState: "ready",
        },
      }),
    );

    expect(message).toEqual({
      kind: "response",
      id: "switch-1",
      ok: true,
      result: {
        switched: true,
        runtimeState: "ready",
      },
    });
  });
});

describe("approval request handling contracts", () => {
  it("classifies bash approval payloads before any UI decision is shown", () => {
    expect(
      classifyApprovalRequest({
        toolName: "bash",
        rawInput: { command: "git status --short" },
      }),
    ).toEqual({
      commandClass: "read-shell",
      ruleKey: "bash:git status",
    });
  });
});

describe("AgentRuntimeAdapter pendingApproval enrichment", () => {
  it("enriches pendingApproval with commandClass/ruleKey and survives subsequent events", () => {
    resetProjectSessionState();
    const adapter = new AgentRuntimeAdapter();
    adapter.subscribeStatusChange(setProjectSessionState);
    const handleLine = (
      adapter as unknown as { handleSidecarLine: (line: string) => void }
    ).handleSidecarLine.bind(adapter);

    const approvalEnvelope = {
      projectId: "project-a",
      agentId: "default",
      sessionId: "session-a",
      event: {
        type: "approval-requested" as const,
        request: {
          requestId: "approval-1",
          toolCallId: "tool-1",
          toolName: "bash",
          title: "git commit -m test",
          projectId: "project-a",
          agentId: "default",
          sessionId: "session-a",
          rawInput: { command: "git commit -m test" },
        },
      },
    };
    handleLine(JSON.stringify({ kind: "event", payload: approvalEnvelope }));

    const afterApproval = getProjectSessionState().pendingApproval;
    expect(afterApproval?.commandClass).toBe("write-shell");
    expect(afterApproval?.ruleKey).toBe("bash:git commit");

    handleLine(
      JSON.stringify({
        kind: "event",
        payload: {
          projectId: "project-a",
          agentId: "default",
          sessionId: "session-a",
          event: { type: "status", runtimeState: "awaiting-approval" },
        },
      }),
    );

    const afterStatus = getProjectSessionState().pendingApproval;
    expect(afterStatus?.commandClass).toBe("write-shell");
    expect(afterStatus?.ruleKey).toBe("bash:git commit");

    resetProjectSessionState();
  });

  it("clears stale approval state once runtime leaves awaiting-approval", () => {
    resetProjectSessionState();
    const adapter = new AgentRuntimeAdapter();
    adapter.subscribeStatusChange(setProjectSessionState);
    const handleLine = (
      adapter as unknown as { handleSidecarLine: (line: string) => void }
    ).handleSidecarLine.bind(adapter);

    handleLine(
      JSON.stringify({
        kind: "event",
        payload: {
          projectId: "project-a",
          agentId: "default",
          sessionId: "session-a",
          event: {
            type: "approval-requested",
            request: {
              requestId: "approval-1",
              toolCallId: "tool-1",
              toolName: "bash",
              title: "git commit -m test",
              projectId: "project-a",
              agentId: "default",
              sessionId: "session-a",
              rawInput: { command: "git commit -m test" },
            },
          },
        },
      }),
    );

    handleLine(
      JSON.stringify({
        kind: "event",
        payload: {
          projectId: "project-a",
          agentId: "default",
          sessionId: "session-a",
          event: { type: "status", runtimeState: "ready" },
        },
      }),
    );

    handleLine(
      JSON.stringify({
        kind: "event",
        payload: {
          projectId: "project-a",
          agentId: "default",
          sessionId: "session-a",
          event: {
            type: "text-delta",
            delta: "done",
          },
        },
      }),
    );

    expect(getProjectSessionState()).toMatchObject({
      runtimeState: "ready",
      appPhase: "ready",
      pendingApproval: null,
      lastError: null,
    });

    resetProjectSessionState();
  });

  it("persists runtime error detail into session state", () => {
    resetProjectSessionState();
    const adapter = new AgentRuntimeAdapter();
    adapter.subscribeStatusChange(setProjectSessionState);
    const handleLine = (
      adapter as unknown as { handleSidecarLine: (line: string) => void }
    ).handleSidecarLine.bind(adapter);

    handleLine(
      JSON.stringify({
        kind: "event",
        payload: {
          projectId: "project-a",
          agentId: "default",
          sessionId: "session-a",
          event: {
            type: "status",
            runtimeState: "error",
            detail: "Sidecar process exited (code=1)\nstack line 1",
          },
        },
      }),
    );

    expect(getProjectSessionState()).toMatchObject({
      runtimeState: "error",
      appPhase: "runtime-error",
      lastError: "Sidecar process exited (code=1)\nstack line 1",
      pendingApproval: null,
    });

    resetProjectSessionState();
  });
});

describe("AgentRuntimeAdapter.switchActiveModel", () => {
  it("returns switched false when the sidecar child is not running", async () => {
    const adapter = new AgentRuntimeAdapter();

    await expect(
      adapter.switchActiveModel({ providerId: "provider-a", modelId: "model-a" }),
    ).resolves.toEqual({ switched: false, modelOverrides: { build: null, plan: null } });
  });

  it("throws when the sidecar responds with ok false", async () => {
    const adapter = new AgentRuntimeAdapter();

    (adapter as unknown as {
      child: { stdin: { write: (payload: string) => boolean } };
    }).child = {
      stdin: {
        write: (payload: string) => {
          const request = JSON.parse(payload) as { id: string };
          (
            adapter as unknown as {
              handleSidecarLine: (line: string) => void;
            }
          ).handleSidecarLine(
            JSON.stringify({
              kind: "response",
              id: request.id,
              ok: false,
              error: "model-not-found",
            }),
          );
          return true;
        },
      },
    };

    await expect(
      adapter.switchActiveModel({ providerId: "provider-a", modelId: "model-a" }),
    ).rejects.toThrow("model-not-found");
  });

  it("returns switched true on a successful sidecar response", async () => {
    const adapter = new AgentRuntimeAdapter();

    (adapter as unknown as {
      child: { stdin: { write: (payload: string) => boolean } };
    }).child = {
      stdin: {
        write: (payload: string) => {
          const request = JSON.parse(payload) as { id: string };
          (
            adapter as unknown as {
              handleSidecarLine: (line: string) => void;
            }
          ).handleSidecarLine(
            JSON.stringify({
              kind: "response",
              id: request.id,
              ok: true,
              result: { switched: true, runtimeState: "ready", modelOverrides: { build: null, plan: null } },
            }),
          );
          return true;
        },
      },
    };

    await expect(
      adapter.switchActiveModel({ providerId: "provider-a", modelId: "model-a" }),
    ).resolves.toEqual({ switched: true, modelOverrides: { build: null, plan: null } });
  });
});

describe("AgentRuntimeAdapter.getMcpAuthStates", () => {
  it("sends getMcpAuthStates and returns server auth states from the sidecar response", async () => {
    const adapter = new AgentRuntimeAdapter();

    const writtenLines: string[] = [];
    // 测试私有字段：命名常量承载一次性 cast，避免内联 cast 成员访问。
    const adapterWithPrivate = adapter as unknown as {
      child: { stdin: { write: (payload: string) => boolean } };
      handleSidecarLine: (line: string) => void;
    };
    adapterWithPrivate.child = {
      stdin: {
        write: (payload: string) => {
          writtenLines.push(payload);
          const request = JSON.parse(payload) as { id: string };
          adapterWithPrivate.handleSidecarLine(
            JSON.stringify({
              kind: "response",
              id: request.id,
              ok: true,
              result: { states: { a: "authorized" } },
            }),
          );
          return true;
        },
      },
    };

    await expect(adapter.getMcpAuthStates(["a"])).resolves.toEqual({
      ok: true,
      states: { a: "authorized" },
    });

    expect(writtenLines).toHaveLength(1);
    const requestLine = JSON.parse(writtenLines[0]) as {
      method: string;
      params: { serverNames: string[] };
    };
    expect(requestLine.method).toBe("getMcpAuthStates");
    expect(requestLine.params.serverNames).toEqual(["a"]);
  });
});

describe("AgentRuntimeAdapter request timeouts", () => {
  it("keeps a longer timeout window for bootstrap requests than for interactive requests", async () => {
    vi.useFakeTimers();

    try {
      const adapter = new (AgentRuntimeAdapter as unknown as {
        new (options: {
          requestTimeoutMsByMethod: Partial<Record<"bootstrapProject" | "sendPrompt", number>>;
        }): AgentRuntimeAdapter;
      })({
        requestTimeoutMsByMethod: {
          bootstrapProject: 50,
          sendPrompt: 5,
        },
      });

      (adapter as unknown as {
        child: { stdin: { write: (payload: string) => boolean } };
      }).child = {
        stdin: {
          write: (payload: string) => {
            const request = JSON.parse(payload) as { id: string };
            setTimeout(() => {
              (
                adapter as unknown as {
                  handleSidecarLine: (line: string) => void;
                }
              ).handleSidecarLine(
                JSON.stringify({
                  kind: "response",
                  id: request.id,
                  ok: true,
                  result: {},
                }),
              );
            }, 20);
            return true;
          },
        },
      };

      const bootstrapPromise = (
        adapter as unknown as {
          sendRequest: (request: unknown) => Promise<{ ok: boolean }>;
        }
      ).sendRequest({
        id: "bootstrap-1",
        method: "bootstrapProject",
        params: {
          projectId: "project-a",
          projectPath: "/tmp/project-a",
          runtimeConfig: {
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
                    modelLabel: "model-a",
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
          },
        },
      });

      await vi.advanceTimersByTimeAsync(20);
      await expect(bootstrapPromise).resolves.toMatchObject({ ok: true });

      let promptState: "pending" | "resolved" | "rejected" = "pending";
      void (
        adapter as unknown as {
          sendRequest: (request: unknown) => Promise<unknown>;
        }
      )
        .sendRequest({
          id: "prompt-1",
          method: "sendPrompt",
          params: {
            agentId: "default",
            input: "hello",
          },
        })
        .then(
          () => {
            promptState = "resolved";
          },
          () => {
            promptState = "rejected";
          },
        );

      await vi.advanceTimersByTimeAsync(6);
      await Promise.resolve();

      expect(promptState).toBe("rejected");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("AgentRuntimeAdapter bootstrap helpers", () => {
  it("builds bootstrap params with builtin skill toggles", () => {
    const request = AgentRuntimeAdapter.buildBootstrapProjectRequest(
      {
        projectId: "project-a",
        projectPath: "/tmp/project-a",
        builtinSkillToggles: { "api-codegen": true },
      },
      {
        providers: [],
        activeModelRef: { providerId: "p1", modelId: "m1" },
        routing: { assignments: {} },
        mainAgentOrchestrator: true,
        maxParallelSubagents: 3,
        contextCompression: { autoThreshold: 0.8 },
        projectMemory: { enabled: true },
      },
      undefined,
    );

    if (request.method !== "bootstrapProject") {
      throw new Error("expected bootstrapProject request");
    }

    expect(request.params.builtinSkillToggles).toEqual({ "api-codegen": true });
  });

  it("carries workspaceCwd into bootstrap params and falls back to projectPath", () => {
    const runtimeConfig = {
      providers: [],
      activeModelRef: { providerId: "p1", modelId: "m1" },
      routing: { assignments: {} },
      mainAgentOrchestrator: true,
      maxParallelSubagents: 3,
      contextCompression: { autoThreshold: 0.8 as const },
      projectMemory: { enabled: true },
    };

    const isolated = AgentRuntimeAdapter.buildBootstrapProjectRequest(
      {
        projectId: "project-a",
        projectPath: "/tmp/project-a",
        workspaceCwd: "/tmp/iso",
      },
      runtimeConfig,
      undefined,
    );

    if (isolated.method !== "bootstrapProject") {
      throw new Error("expected bootstrapProject request");
    }

    expect(isolated.params.workspaceCwd).toBe("/tmp/iso");

    const shared = AgentRuntimeAdapter.buildBootstrapProjectRequest(
      {
        projectId: "project-a",
        projectPath: "/tmp/project-a",
      },
      runtimeConfig,
      undefined,
    );

    if (shared.method !== "bootstrapProject") {
      throw new Error("expected bootstrapProject request");
    }

    expect(shared.params.workspaceCwd).toBe("/tmp/project-a");
  });

  it("resolves the dev resources path from the build directory", () => {
    vi.spyOn(app, "isPackaged", "get").mockReturnValue(false);

    expect(AgentRuntimeAdapter.resolveResourcesPath()).toBe(join(process.cwd(), "build"));
  });
});
