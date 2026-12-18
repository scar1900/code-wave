import { readFileSync } from "node:fs";
import { describe, expect, it, vi, beforeEach } from "vitest";
import agentCommsProtocol from "./agent-comms-protocol";
import { getPromptOverrides } from "./prompt-overrides.js";

// SDK types are erased at runtime; this module only imports them as types.
vi.mock("@oh-my-pi/pi-coding-agent", () => ({}));

type ToolContent = { type: string; text: string };
type ToolCallEvent = {
  type: "tool_call";
  toolName: string;
  toolCallId: string;
  input: Record<string, unknown>;
};
type ToolResultEvent = {
  type: "tool_result";
  toolName: string;
  toolCallId: string;
  input: Record<string, unknown>;
  content: ToolContent[];
  isError: boolean;
};
type ToolHandler = (event: ToolCallEvent | ToolResultEvent, context: unknown) => unknown;
type LifecycleHandler = (payload: unknown) => unknown;
type SentMessage = { msg: unknown; options?: unknown };
type FakeApi = {
  on(event: string, handler: ToolHandler): void;
  events: { on(event: string, callback: LifecycleHandler): void };
  sendMessage(msg: unknown, options?: unknown): void;
  _getHandler(event: string, index?: number): ToolHandler | undefined;
  _getEventHandlers(event: string): LifecycleHandler[];
  _getSentMessages(): SentMessage[];
};
type BlockResult = { block: boolean; reason: string };
type ContentResult = { content: ToolContent[] };

function createFakeApi(): FakeApi {
  const handlers = new Map<string, ToolHandler[]>();
  const eventHandlers = new Map<string, LifecycleHandler[]>();
  const sentMessages: SentMessage[] = [];

  return {
    on(event, handler) {
      const registeredHandlers = handlers.get(event) ?? [];
      registeredHandlers.push(handler);
      handlers.set(event, registeredHandlers);
    },
    events: {
      on(event, callback) {
        const registeredHandlers = eventHandlers.get(event) ?? [];
        registeredHandlers.push(callback);
        eventHandlers.set(event, registeredHandlers);
      },
    },
    sendMessage(msg, options) {
      sentMessages.push({ msg, options });
    },
    _getHandler(event, index = 0) {
      return handlers.get(event)?.[index];
    },
    _getEventHandlers(event) {
      return eventHandlers.get(event) ?? [];
    },
    _getSentMessages() {
      return sentMessages;
    },
  };
}

function registerProtocol(api: FakeApi): void {
  // The production factory needs a full ExtensionAPI; the fake implements only its exercised surface.
  agentCommsProtocol(api as unknown as Parameters<typeof agentCommsProtocol>[0]);
}

function makeToolCallEvent(toolName: string, input: Record<string, unknown>): ToolCallEvent {
  return { type: "tool_call", toolName, toolCallId: "call-1", input };
}

function makeToolResultEvent(
  toolName: string,
  input: Record<string, unknown>,
  content: ToolContent[],
  isError = false,
): ToolResultEvent {
  return { type: "tool_result", toolName, toolCallId: "call-1", input, content, isError };
}

function requireHandler(api: FakeApi, event: string, index: number): ToolHandler {
  const handler = api._getHandler(event, index);
  if (!handler) throw new Error(`Missing ${event} handler at index ${index}`);
  return handler;
}

function requireBlockResult(result: unknown): BlockResult {
  if (
    !result ||
    typeof result !== "object" ||
    !("block" in result) ||
    !("reason" in result) ||
    typeof result.block !== "boolean" ||
    typeof result.reason !== "string"
  ) {
    throw new Error("Expected a protocol block result");
  }
  return result as BlockResult;
}

function requireContentResult(result: unknown): ContentResult {
  if (!result || typeof result !== "object" || !("content" in result) || !Array.isArray(result.content)) {
    throw new Error("Expected a protocol content result");
  }
  return { content: result.content as ToolContent[] };
}

function requireRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object") throw new Error("Expected a record");
  return value as Record<string, unknown>;
}

describe("agent communications protocol", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("blocks irc send messages longer than 2000 characters", () => {
    const api = createFakeApi();
    registerProtocol(api);
    const handler = requireHandler(api, "tool_call", 0);

    const result = requireBlockResult(
      handler(makeToolCallEvent("irc", { op: "send", message: "x".repeat(2001) }), {}),
    );

    expect(result.block).toBe(true);
    expect(result.reason).toContain("yield");
  });

  it("blocks irc send with report-like content", () => {
    const api = createFakeApi();
    registerProtocol(api);
    const handler = requireHandler(api, "tool_call", 1);

    const result = requireBlockResult(
      handler(
        makeToolCallEvent("irc", {
          op: "send",
          message: "Findings: the code has bugs\n- bug 1\n- bug 2",
        }),
        {},
      ),
    );

    expect(result.block).toBe(true);
    expect(result.reason).toContain("报告格式");
  });

  it("allows normal short irc coordination messages", () => {
    const api = createFakeApi();
    registerProtocol(api);
    const shortHandler = requireHandler(api, "tool_call", 0);
    const sniffHandler = requireHandler(api, "tool_call", 1);
    const event = makeToolCallEvent("irc", { op: "send", message: "src/auth.ts 我在改，别动" });

    expect(shortHandler(event, {})).toBeUndefined();
    expect(sniffHandler(event, {})).toBeUndefined();
  });

  it("blocks report-demanding irc messages when subagents are in-flight", () => {
    const api = createFakeApi();
    registerProtocol(api);
    const [stateHandler] = api._getEventHandlers("task:subagent:lifecycle");
    if (!stateHandler) throw new Error("Missing lifecycle state handler");
    stateHandler({ id: "sub-1", status: "started" });

    const handler = requireHandler(api, "tool_call", 2);
    const reportRequest =
      "你的结构化输出 schema 校验失败，但 findings 已经生成。请把完整审查报告用纯文本 irc 回复给我：所有 findings（title + body + 严重级别 + 证据），以及结尾结论。";
    const event = makeToolCallEvent("irc", { op: "send", message: reportRequest.repeat(3) });
    const result = requireBlockResult(handler(event, {}));

    expect(result.block).toBe(true);
    expect(result.reason).toContain("job poll");
    expect(result.reason).toContain("1");

    stateHandler({ id: "sub-1", status: "completed" });
    expect(handler(event, {})).toBeUndefined();
  });

  it("appends job poll tip to irc wait timeout results", () => {
    const api = createFakeApi();
    registerProtocol(api);
    const handler = requireHandler(api, "tool_result", 0);

    const result = requireContentResult(
      handler(
        makeToolResultEvent("irc", { op: "wait" }, [{ type: "text", text: "no message" }]),
        {},
      ),
    );

    expect(result.content.length).toBeGreaterThan(1);
    expect(result.content[1]?.text).toContain("job poll");
  });

  it("appends failed-receipt clarification to irc send results", () => {
    const api = createFakeApi();
    registerProtocol(api);
    const handler = requireHandler(api, "tool_result", 1);

    const result = requireContentResult(
      handler(
        makeToolResultEvent("irc", { op: "send", message: "hi" }, [{ type: "text", text: "Send failed" }]),
        {},
      ),
    );

    expect(result.content.length).toBeGreaterThan(1);
    expect(result.content[1]?.text).toContain("failed 含义");
  });

  it("calls sendMessage with triggerTurn when subagent completes", () => {
    const api = createFakeApi();
    registerProtocol(api);
    const lifecycleHandlers = api._getEventHandlers("task:subagent:lifecycle");
    const wakeHandler = lifecycleHandlers[1];
    if (!wakeHandler) throw new Error("Missing lifecycle wake handler");

    wakeHandler({ id: "sub-2", status: "completed" });

    const messages = api._getSentMessages();
    expect(messages.length).toBe(1);
    const options = requireRecord(messages[0]?.options);
    const message = requireRecord(messages[0]?.msg);
    expect(options.triggerTurn).toBe(true);
    expect(options.deliverAs).toBe("steer");
    expect(message.customType).toBe("agent-comms-protocol");
    expect(message.display).toBe(false);
  });

  it("SDK prompts retain the protocol's yield and hub anchors", () => {
    const prompt = readFileSync(
      new URL(
        "../../node_modules/@oh-my-pi/pi-coding-agent/src/prompts/system/subagent-system-prompt.md",
        import.meta.url,
      ),
      "utf-8",
    );
    const hubMd = readFileSync(
      new URL("../../node_modules/@oh-my-pi/pi-coding-agent/src/prompts/tools/hub.md", import.meta.url),
      "utf-8",
    );

    expect(prompt).toContain("only way to return a final result");
    expect(hubMd).toContain("not pasted blobs");
  });

  it("appends the changed-files contract to batch task calls", () => {
    const api = createFakeApi();
    registerProtocol(api);
    const handler = requireHandler(api, "tool_call", 3);
    const contract = getPromptOverrides().subagentChangedFiles?.contract ?? "";

    const original = { context: "shared", tasks: [{ name: "a", task: "do x" }] };
    const result = requireRecord(handler(makeToolCallEvent("task", original), {}));
    const input = requireRecord(result.input);
    const context = String(input.context ?? "");

    expect(context.endsWith(contract)).toBe(true);
    expect(context.split(contract)).toHaveLength(2);
    expect(input.tasks).toEqual(original.tasks);
  });

  it("appends the changed-files contract to flat task calls", () => {
    const api = createFakeApi();
    registerProtocol(api);
    const handler = requireHandler(api, "tool_call", 3);
    const contract = getPromptOverrides().subagentChangedFiles?.contract ?? "";

    const result = requireRecord(handler(makeToolCallEvent("task", { task: "do y" }), {}));
    const input = requireRecord(result.input);
    const task = String(input.task ?? "");

    expect(task).toContain("do y");
    expect(task.endsWith(contract)).toBe(true);
  });

  it("does not mutate the original task call input", () => {
    const api = createFakeApi();
    registerProtocol(api);
    const handler = requireHandler(api, "tool_call", 3);

    const original = { context: "shared", tasks: [{ name: "a", task: "do x" }] };
    const saved = structuredClone(original);

    handler(makeToolCallEvent("task", original), {});

    expect(original).toEqual(saved);
  });

  it("returns undefined when the task call already contains the changed-files marker", () => {
    const api = createFakeApi();
    registerProtocol(api);
    const handler = requireHandler(api, "tool_call", 3);

    expect(
      handler(makeToolCallEvent("task", { context: "x <code-wave-changed-files>", task: "do x" }), {}),
    ).toBeUndefined();
    expect(handler(makeToolCallEvent("task", { task: "do y </code-wave-changed-files>" }), {})).toBeUndefined();
    expect(
      handler(
        makeToolCallEvent("task", {
          context: "shared",
          tasks: [{ name: "a", task: "do <code-wave-changed-files> x" }],
        }),
        {},
      ),
    ).toBeUndefined();
  });

  it("returns undefined for non-task tools", () => {
    const api = createFakeApi();
    registerProtocol(api);
    const handler = requireHandler(api, "tool_call", 3);

    expect(handler(makeToolCallEvent("irc", { op: "send", message: "hi" }), {})).toBeUndefined();
  });
});
