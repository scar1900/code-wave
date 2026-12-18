import { describe, expect, it, vi } from "vitest";
import type { ResolvedGlobalRuntimeConfig } from "@shared/types/provider";
import {
  buildSummaryPrompt,
  createRequestDispatcher,
  extractSummaryText,
  generateSessionSummary,
  injectSessionContext,
  resolveSummaryModelSelector,
  summarizeSessionTranscript,
  type CompleteSimpleFn,
  type SummaryModelRegistry,
} from "./session-context";

const smolModel = { provider: "cw:provider-smol", id: "smol-model" };
const activeModel = { provider: "cw:provider-a", id: "model-a" };

const runtimeConfigWithSmol = {
  providers: [
    {
      id: "provider-a",
      runtimeProviderKey: "cw:provider-a",
      type: "openai-compatible",
      label: "Provider A",
      baseUrl: "https://example.com/v1",
      apiKey: "key-a",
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
    {
      id: "provider-smol",
      runtimeProviderKey: "cw:provider-smol",
      type: "openai-compatible",
      label: "Provider Smol",
      baseUrl: "https://smol.example.com/v1",
      apiKey: "key-smol",
      models: [
        {
          id: "smol-model",
          modelName: "smol-model",
          modelLabel: "Smol",
          contextSize: 128000,
          defaultThinkingLevel: "low",
        },
      ],
    },
  ],
  activeModelRef: { providerId: "provider-a", modelId: "model-a" },
  routing: {
    assignments: {
      smol: { providerId: "provider-smol", modelId: "smol-model" },
    },
  },
  mainAgentOrchestrator: true,
  maxParallelSubagents: 3,
  contextCompression: { autoThreshold: 0.8 },
} as unknown as ResolvedGlobalRuntimeConfig;

const runtimeConfigWithoutSmol = {
  ...runtimeConfigWithSmol,
  routing: { assignments: {} },
} as unknown as ResolvedGlobalRuntimeConfig;

const historyMessages = [
  { role: "user" as const, text: "帮我把登录改成 OAuth" },
  { role: "assistant" as const, text: "已改为 OAuth 并移除了密码登录" },
];

function createRegistry() {
  const find = vi.fn((provider: string, modelId: string) => {
    if (provider === "cw:provider-smol" && modelId === "smol-model") return smolModel;
    if (provider === "cw:provider-a" && modelId === "model-a") return activeModel;
    return undefined;
  });
  const resolver = vi.fn(
    (model: { id?: string }) => `api-key:${model.id ?? "unknown"}`,
  );
  const registry = { find, resolver } as unknown as SummaryModelRegistry;
  return { registry, find, resolver };
}

function createCompleteSimple(text: string | null = "历史会话摘要") {
  return vi.fn(async () => ({
    role: "assistant" as const,
    content: text === null ? [] : [{ type: "text" as const, text }],
    stopReason: "stop" as const,
  }));
}

function completeSimpleDeps(
  completeSimple: unknown,
  registry: SummaryModelRegistry,
  runtimeConfig: ResolvedGlobalRuntimeConfig = runtimeConfigWithSmol,
) {
  return {
    runtimeConfig,
    modelRegistry: registry,
    completeSimple: completeSimple as unknown as CompleteSimpleFn,
    sessionId: "session-live",
  };
}

describe("resolveSummaryModelSelector", () => {
  it("prefers the smol routing assignment when it resolves", () => {
    expect(resolveSummaryModelSelector(runtimeConfigWithSmol)).toEqual({
      providerId: "provider-smol",
      modelId: "smol-model",
    });
  });

  it("falls back to the active model when smol is not configured", () => {
    expect(resolveSummaryModelSelector(runtimeConfigWithoutSmol)).toEqual({
      providerId: "provider-a",
      modelId: "model-a",
    });
  });

  it("falls back to the active model when the smol ref does not resolve", () => {
    const config = {
      ...runtimeConfigWithSmol,
      routing: {
        assignments: { smol: { providerId: "provider-missing", modelId: "nope" } },
      },
    } as unknown as ResolvedGlobalRuntimeConfig;
    expect(resolveSummaryModelSelector(config)).toEqual({
      providerId: "provider-a",
      modelId: "model-a",
    });
  });
});

describe("buildSummaryPrompt", () => {
  it("builds the focus prompt verbatim", () => {
    const prompt = buildSummaryPrompt(historyMessages, "只总结认证决策");
    expect(prompt).toBe(
      "请根据以下会话记录，围绕用户指定的重点进行摘要。重点：只总结认证决策\n\n会话记录：\n" +
        "<user>\n帮我把登录改成 OAuth</user>\n\n<assistant>\n已改为 OAuth 并移除了密码登录</assistant>",
    );
  });

  it("builds the default prompt verbatim when no focus is given", () => {
    const prompt = buildSummaryPrompt(historyMessages, null);
    expect(prompt).toBe(
      "请对以下会话记录进行摘要，重点突出：(1) 达成的结论和决策，(2) 编写或编辑了哪些文档，(3) 修改了哪些代码文件及改动内容。\n\n会话记录：\n" +
        "<user>\n帮我把登录改成 OAuth</user>\n\n<assistant>\n已改为 OAuth 并移除了密码登录</assistant>",
    );
  });

  it("treats whitespace-only focus as no focus", () => {
    const prompt = buildSummaryPrompt(historyMessages, "   ");
    expect(prompt).not.toContain("用户指定的重点");
    expect(prompt).toContain("重点突出");
  });
});

describe("extractSummaryText", () => {
  it("joins text blocks and trims", () => {
    expect(
      extractSummaryText({
        role: "assistant",
        content: [
          { type: "thinking", thinking: "…" },
          { type: "text", text: " 第一段 " },
          { type: "text", text: "第二段\n" },
        ],
      } as never),
    ).toBe("第一段 第二段");
  });

  it("returns empty string when no text blocks exist", () => {
    expect(
      extractSummaryText({
        role: "assistant",
        content: [{ type: "thinking", thinking: "…" }],
      } as never),
    ).toBe("");
  });
});

describe("summarizeSessionTranscript", () => {
  it("summarizes history messages with a focus through the smol route", async () => {
    const { registry, find, resolver } = createRegistry();
    const completeSimple = createCompleteSimple();

    const summary = await summarizeSessionTranscript(
      completeSimpleDeps(completeSimple, registry),
      { messages: historyMessages, focus: "只总结认证决策" },
    );

    expect(summary).toBe("历史会话摘要");
    expect(find).toHaveBeenCalledWith("cw:provider-smol", "smol-model");
    expect(resolver).toHaveBeenCalledWith(smolModel, "session-live");

    const [model, context, options] = completeSimple.mock.calls[0] as unknown as [
      unknown,
      {
        systemPrompt?: string[];
        messages: Array<{ role: string; content: string }>;
        tools?: unknown[];
      },
      { apiKey?: unknown; maxTokens?: number; signal?: AbortSignal },
    ];
    expect(model).toBe(smolModel);
    expect(context.messages).toHaveLength(1);
    expect(context.messages[0].role).toBe("user");
    expect(context.messages[0].content).toContain("重点：只总结认证决策");
    expect(context.messages[0].content).toContain("<user>\n帮我把登录改成 OAuth</user>");
    expect(context.messages[0].content).toContain(
      "<assistant>\n已改为 OAuth 并移除了密码登录</assistant>",
    );
    expect(context.tools).toBeUndefined();
    expect(options.maxTokens).toBe(400);
    expect(options.signal).toBeInstanceOf(AbortSignal);
    expect(options.apiKey).toBe("api-key:smol-model");
  });

  it("falls back to the active model when no smol route is configured", async () => {
    const { registry, find } = createRegistry();
    const completeSimple = createCompleteSimple();

    await summarizeSessionTranscript(
      completeSimpleDeps(completeSimple, registry, runtimeConfigWithoutSmol),
      { messages: historyMessages, focus: null },
    );

    expect(find).toHaveBeenCalledWith("cw:provider-a", "model-a");
    const [, context] = completeSimple.mock.calls[0] as unknown as [
      unknown,
      { messages: Array<{ content: string }> },
      unknown,
    ];
    expect(context.messages[0].content).toContain("重点突出");
    expect(context.messages[0].content).not.toContain("用户指定的重点");
  });

  it("rejects when the runtime is not initialized", async () => {
    const completeSimple = createCompleteSimple();
    await expect(
      summarizeSessionTranscript(
        {
          runtimeConfig: null,
          modelRegistry: null,
          completeSimple: completeSimple as unknown as CompleteSimpleFn,
        },
        { messages: historyMessages, focus: null },
      ),
    ).rejects.toThrow("Runtime not initialized");
    expect(completeSimple).not.toHaveBeenCalled();
  });

  it("rejects empty transcripts before calling the model", async () => {
    const { registry } = createRegistry();
    const completeSimple = createCompleteSimple();
    const deps = completeSimpleDeps(completeSimple, registry);

    await expect(
      summarizeSessionTranscript(deps, { messages: [], focus: null }),
    ).rejects.toThrow("Session has no transcript messages");
    await expect(
      summarizeSessionTranscript(deps, {
        messages: [{ role: "user", text: "" }],
        focus: null,
      }),
    ).rejects.toThrow("Session has no transcript messages");
    expect(completeSimple).not.toHaveBeenCalled();
  });

  it("rejects when the model returns no text content", async () => {
    const { registry } = createRegistry();
    const completeSimple = createCompleteSimple(null);

    await expect(
      summarizeSessionTranscript(completeSimpleDeps(completeSimple, registry), {
        messages: historyMessages,
        focus: null,
      }),
    ).rejects.toThrow("Summary generation returned no content");
  });

  it("propagates provider errors", async () => {
    const { registry } = createRegistry();
    const completeSimple = vi.fn(async () => ({
      role: "assistant" as const,
      content: [],
      stopReason: "error" as const,
      errorMessage: "provider rate limited",
    }));

    await expect(
      summarizeSessionTranscript(completeSimpleDeps(completeSimple, registry), {
        messages: historyMessages,
        focus: null,
      }),
    ).rejects.toThrow("provider rate limited");
  });
});

describe("generateSessionSummary", () => {
  it("aborts the side request when the caller signal fires", async () => {
    const { registry } = createRegistry();
    let capturedSignal: AbortSignal | undefined;
    const completeSimple = vi.fn(
      (_model: unknown, _context: unknown, options: { signal?: AbortSignal }) => {
        capturedSignal = options.signal;
        // Mimic the real completeSimple: reject when the request is aborted.
        return new Promise((_resolve, reject) => {
          options.signal?.addEventListener("abort", () => reject(new Error("aborted")), {
            once: true,
          });
        });
      },
    );
    const caller = new AbortController();

    const pending = generateSessionSummary(
      {
        runtimeConfig: runtimeConfigWithSmol,
        modelRegistry: registry,
        completeSimple: completeSimple as unknown as CompleteSimpleFn,
      },
      "prompt",
      { signal: caller.signal },
    );
    const assertion = expect(pending).rejects.toThrow("aborted");
    caller.abort();
    await assertion;
    expect(capturedSignal?.aborted).toBe(true);
  });
});

describe("injectSessionContext", () => {
  const input = {
    content: "历史会话摘要",
    source: "图标资源整理与底座设计",
    sessionFile: "/tmp/project/.code-wave/sessions/session-a.jsonl",
    focus: "只总结认证决策",
    injectedAt: 1752700000000,
  };

  function createSession() {
    const sendCustomMessage = vi.fn(async () => true);
    return { session: { isStreaming: false, sendCustomMessage }, sendCustomMessage };
  }

  it("sends the summary as a hidden custom message without triggering a turn", async () => {
    const { session, sendCustomMessage } = createSession();

    await injectSessionContext(session, { isCompressing: false }, input);

    expect(sendCustomMessage).toHaveBeenCalledTimes(1);
    expect(sendCustomMessage).toHaveBeenCalledWith(
      {
        customType: "codewave-injected-session",
        content: "历史会话摘要",
        display: false,
        attribution: "user",
        details: {
          source: "图标资源整理与底座设计",
          sessionFile: "/tmp/project/.code-wave/sessions/session-a.jsonl",
          focus: "只总结认证决策",
          injectedAt: 1752700000000,
        },
      },
      { triggerTurn: false },
    );
  });

  it("normalizes a missing focus to null", async () => {
    const { session, sendCustomMessage } = createSession();

    await injectSessionContext(session, { isCompressing: false }, { ...input, focus: undefined });

    const [message] = sendCustomMessage.mock.calls[0] as unknown as [
      { details: Record<string, unknown> },
    ];
    expect(message.details.focus).toBeNull();
    expect(message.details.injectedAt).toBe(1752700000000);
  });

  it("queues the summary for the next turn while the session is streaming", async () => {
    const { session, sendCustomMessage } = createSession();
    session.isStreaming = true;

    await injectSessionContext(session, { isCompressing: false }, input);

    expect(sendCustomMessage).toHaveBeenCalledTimes(1);
    expect(sendCustomMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        customType: "codewave-injected-session",
        content: "历史会话摘要",
      }),
      { deliverAs: "nextTurn", triggerTurn: false },
    );
  });

  it("rejects while context compression is in progress", async () => {
    const { session, sendCustomMessage } = createSession();

    await expect(
      injectSessionContext(session, { isCompressing: true }, input),
    ).rejects.toThrow("Context compression in progress");
    expect(sendCustomMessage).not.toHaveBeenCalled();
  });
});

describe("createRequestDispatcher", () => {
  async function flushMicrotasks(): Promise<void> {
    for (let index = 0; index < 5; index += 1) {
      await Promise.resolve();
    }
  }

  it("keeps queued requests responsive while a summary hangs in the background", async () => {
    const events: string[] = [];
    let resolveSummary: ((value: unknown) => void) | undefined;
    const dispatcher = createRequestDispatcher({
      handleBackground: vi.fn(
        () =>
          new Promise((resolve) => {
            resolveSummary = resolve;
          }),
      ),
      handleQueued: vi.fn(async (message: { id: string }) => {
        events.push(`queued:${message.id}`);
      }),
      respond: (id) => {
        events.push(`respond:${id}`);
      },
      respondError: (id) => {
        events.push(`error:${id}`);
      },
      logError: () => {},
    });

    dispatcher.dispatch(
      JSON.stringify({ id: "sum-1", method: "summarizeSession", params: {} }),
    );
    dispatcher.dispatch(
      JSON.stringify({ id: "cat-1", method: "getComposerCatalog", params: {} }),
    );

    await flushMicrotasks();
    // The queued composer request answered first — the hanging summary did
    // not block the serial queue.
    expect(events).toEqual(["queued:cat-1"]);
    expect(dispatcher.backgroundSize).toBe(1);

    resolveSummary?.({ summary: "s" });
    await flushMicrotasks();
    expect(events).toEqual(["queued:cat-1", "respond:sum-1"]);
    expect(dispatcher.backgroundSize).toBe(0);
  });

  it("aborts background requests on abortAll and never responds twice", async () => {
    const events: string[] = [];
    let capturedSignal: AbortSignal | undefined;
    let resolveSummary: ((value: unknown) => void) | undefined;
    const dispatcher = createRequestDispatcher({
      handleBackground: (_message, signal) => {
        capturedSignal = signal;
        return new Promise((resolve) => {
          resolveSummary = resolve;
        });
      },
      handleQueued: async () => {},
      respond: (id) => {
        events.push(`respond:${id}`);
      },
      respondError: (id) => {
        events.push(`error:${id}`);
      },
      logError: () => {},
    });

    dispatcher.dispatch(
      JSON.stringify({ id: "sum-1", method: "summarizeSession", params: {} }),
    );
    dispatcher.abortAll();

    expect(capturedSignal?.aborted).toBe(true);
    expect(dispatcher.backgroundSize).toBe(0);

    // A late completion after abort must not produce a response.
    resolveSummary?.({ summary: "s" });
    await flushMicrotasks();
    expect(events).toEqual([]);
  });

  it("responds with the handler error when a background request fails", async () => {
    const events: string[] = [];
    const dispatcher = createRequestDispatcher({
      handleBackground: async () => {
        throw new Error("Summary generation returned no content");
      },
      handleQueued: async () => {},
      respond: (id) => {
        events.push(`respond:${id}`);
      },
      respondError: (id, error) => {
        events.push(`error:${id}:${error}`);
      },
      logError: () => {},
    });

    dispatcher.dispatch(
      JSON.stringify({ id: "sum-1", method: "summarizeSession", params: {} }),
    );
    await flushMicrotasks();

    expect(events).toEqual(["error:sum-1:Summary generation returned no content"]);
    expect(dispatcher.backgroundSize).toBe(0);
  });

  it("runs a priority request while a queued request hangs and makes later queued requests wait for it", async () => {
    const events: string[] = [];
    let resolveQueued: (() => void) | undefined;
    let resolvePriority: (() => void) | undefined;
    const dispatcher = createRequestDispatcher({
      handleQueued: (message: { id: string }) =>
        new Promise<void>((resolve) => {
          events.push(`queued:${message.id}`);
          if (message.id === "q-1") {
            resolveQueued = resolve;
          } else {
            resolve();
          }
        }),
      handlePriority: (message: { id: string }) =>
        new Promise<void>((resolve) => {
          events.push(`priority:${message.id}`);
          resolvePriority = resolve;
        }),
      handleBackground: async () => {},
      respond: (id: string) => {
        events.push(`respond:${id}`);
      },
      respondError: (id: string) => {
        events.push(`error:${id}`);
      },
      logError: (error: unknown) => {
        events.push(`log:${String(error)}`);
      },
    });
    dispatcher.dispatch(JSON.stringify({ id: "q-1", method: "someQueued", params: {} }));
    dispatcher.dispatch(JSON.stringify({ id: "ab-1", method: "abortCurrentTurn", params: {} }));
    dispatcher.dispatch(JSON.stringify({ id: "q-2", method: "otherQueued", params: {} }));

    await flushMicrotasks();
    expect(events).toEqual(["priority:ab-1", "queued:q-1"]);
    expect(dispatcher.prioritySize).toBe(1);

    resolvePriority?.();
    await flushMicrotasks();
    expect(events).toEqual(["priority:ab-1", "queued:q-1"]);
    expect(dispatcher.prioritySize).toBe(0);

    resolveQueued?.();
    await dispatcher.whenIdle();
    expect(events).toEqual(["priority:ab-1", "queued:q-1", "queued:q-2"]);
  });

  it("aborts priority requests on abortAll", async () => {
    const events: string[] = [];
    let capturedSignal: AbortSignal | undefined;
    const dispatcher = createRequestDispatcher({
      handleQueued: async () => {},
      handlePriority: (_message: { id: string }, signal: AbortSignal) => {
        capturedSignal = signal;
        return new Promise<void>(() => {});
      },
      handleBackground: async () => {},
      respond: (id: string) => {
        events.push(`respond:${id}`);
      },
      respondError: (id: string) => {
        events.push(`error:${id}`);
      },
      logError: () => {},
    });
    dispatcher.dispatch(JSON.stringify({ id: "p-1", method: "abortCurrentTurn", params: {} }));
    dispatcher.abortAll();

    expect(capturedSignal?.aborted).toBe(true);
    expect(dispatcher.prioritySize).toBe(0);
  });

  it("logs priority handler failures without responding for them", async () => {
    const events: string[] = [];
    const logged: unknown[] = [];
    const dispatcher = createRequestDispatcher({
      handleQueued: async () => {},
      handlePriority: (message: { id: string }) => {
        events.push(`priority:${message.id}`);
        throw new Error("boom");
      },
      handleBackground: async () => {},
      respond: (id: string) => {
        events.push(`respond:${id}`);
      },
      respondError: (id: string) => {
        events.push(`error:${id}`);
      },
      logError: (error: unknown) => {
        logged.push(error);
      },
    });
    dispatcher.dispatch(JSON.stringify({ id: "p-1", method: "abortCurrentTurn", params: {} }));
    await flushMicrotasks();

    expect(events).toEqual(["priority:p-1"]);
    expect(dispatcher.prioritySize).toBe(0);
    expect(logged).toHaveLength(1);
  });
});
