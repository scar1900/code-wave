import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import * as zod from "@oh-my-pi/omptype/zod";
import type {
  ExtensionAPI,
  ToolCallEvent,
  ToolResultEvent,
} from "@oh-my-pi/pi-coding-agent";
import {
  createSkillGateExtension,
  SKILL_GATE_EVENT_CHANNEL,
  SKILL_GATE_LEDGER_ENTRY,
  SKILL_GATE_PRESERVE_KEY,
  SKILL_GATE_REARM_EVENT,
  SKILL_GATE_MODE_EVENT,
} from "./skill-gate-extension";

const agentMock = vi.hoisted(() => ({
  getActiveSkills: vi.fn<
    () => readonly { name: string; description: string; filePath: string; source: string }[]
  >(),
  discoverContextFiles: vi.fn<
    (cwd?: string) => Promise<Array<{ path: string; content: string; depth?: number }>>
  >(),
}));

vi.mock("@oh-my-pi/pi-coding-agent", () => agentMock);

type ToolContent = { type: "text"; text: string };
type ToolHandler = (event: ToolCallEvent | ToolResultEvent, context: unknown) => unknown;
type LifecycleHandler = (payload: unknown, context: unknown) => unknown;

type SentMessage = { msg: unknown; options?: unknown };
type AppendedEntry = { customType: string; data: unknown };
type EmittedEvent = { channel: string; payload: unknown };

type RegisteredTool = {
  name: string;
  label: string;
  approval: string;
  description: string;
  parameters: unknown;
  execute: (...args: unknown[]) => unknown;
};

type FakeContext = {
  cwd: string;
  sessionManager: { getSessionId: () => string };
};

type FakeApi = {
  on(event: string, handler: unknown): void;
  events: {
    on(event: string, callback: LifecycleHandler): void;
    emit(channel: string, payload: unknown): void;
  };
  sendMessage(msg: unknown, options?: unknown): void;
  appendEntry(customType: string, data?: unknown): void;
  registerTool(tool: RegisteredTool): void;
  zod: typeof zod;
  _getHandler(event: string, index?: number): unknown;
  _getEventHandlers(event: string): LifecycleHandler[];
  _getSentMessages(): SentMessage[];
  _getAppendedEntries(): AppendedEntry[];
  _getEmittedEvents(): EmittedEvent[];
  _getRegisteredTool(name: string): RegisteredTool | undefined;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object";
}

function createFakeApi(cwd: string, sessionId: string): { api: FakeApi; ctx: FakeContext } {
  const handlers = new Map<string, unknown[]>();
  const eventHandlers = new Map<string, LifecycleHandler[]>();
  const sentMessages: SentMessage[] = [];
  const appendedEntries: AppendedEntry[] = [];
  const emittedEvents: EmittedEvent[] = [];
  const tools = new Map<string, RegisteredTool>();

  const ctx: FakeContext = {
    cwd,
    sessionManager: { getSessionId: () => sessionId },
  };

  const api: FakeApi = {
    on(event, handler) {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
    },
    events: {
      on(event, callback) {
        const list = eventHandlers.get(event) ?? [];
        list.push(callback);
        eventHandlers.set(event, list);
      },
      emit(channel, payload) {
        emittedEvents.push({ channel, payload });
        const list = eventHandlers.get(channel) ?? [];
        for (const handler of list) {
          handler(payload, ctx);
        }
      },
    },
    sendMessage(msg, options) {
      sentMessages.push({ msg, options });
    },
    appendEntry(customType, data) {
      appendedEntries.push({ customType, data });
    },
    registerTool(tool) {
      tools.set(tool.name, tool);
    },
    zod,
    _getHandler(event, index = 0) {
      return handlers.get(event)?.[index];
    },
    _getEventHandlers(event) {
      return eventHandlers.get(event) ?? [];
    },
    _getSentMessages() {
      return sentMessages;
    },
    _getAppendedEntries() {
      return appendedEntries;
    },
    _getEmittedEvents() {
      return emittedEvents;
    },
    _getRegisteredTool(name) {
      return tools.get(name);
    },
  };

  return { api, ctx };
}

function registerExtension(api: FakeApi): void {
  createSkillGateExtension()(api as unknown as ExtensionAPI);
}

function makeToolCallEvent(
  toolName: string,
  input: Record<string, unknown>,
): ToolCallEvent {
  return { type: "tool_call", toolName, toolCallId: "call-1", input };
}

function makeToolResultEvent(
  toolName: string,
  input: Record<string, unknown>,
  content: ToolContent[],
  isError = false,
): ToolResultEvent {
  return {
    type: "tool_result",
    toolName,
    toolCallId: "call-1",
    input,
    content,
    isError,
    details: undefined,
  };
}

function requireHandler(api: FakeApi, event: string, index = 0): ToolHandler {
  const handler = api._getHandler(event, index);
  if (typeof handler !== "function") throw new Error(`Missing ${event} handler at index ${index}`);
  return handler as ToolHandler;
}

function requireLifecycleHandler(api: FakeApi, event: string, index = 0): LifecycleHandler {
  const handler = api._getHandler(event, index);
  if (typeof handler !== "function") throw new Error(`Missing ${event} lifecycle handler at index ${index}`);
  return handler as LifecycleHandler;
}

function requireBlockResult(result: unknown): { block: boolean; reason: string } {
  if (!isRecord(result)) throw new Error("Expected block result record");
  if (typeof result.block !== "boolean") throw new Error("Expected block boolean");
  if (typeof result.reason !== "string") throw new Error("Expected reason string");
  return { block: result.block, reason: result.reason };
}

function requireContentResult(result: unknown): { content: ToolContent[] } {
  if (!isRecord(result)) throw new Error("Expected content result record");
  if (!Array.isArray(result.content)) throw new Error("Expected content array");
  const content: ToolContent[] = [];
  for (const item of result.content) {
    if (!isRecord(item) || typeof item.type !== "string" || typeof item.text !== "string") {
      throw new Error("Expected content item with type and text");
    }
    content.push({ type: item.type, text: item.text } as ToolContent);
  }
  return { content };
}

async function createFixtureDir(): Promise<string> {
  return await mkdtemp(join(tmpdir(), "skill-gate-"));
}

async function createSkillFixture(
  dir: string,
  name: string,
  body: string,
  alwaysApply = false,
): Promise<string> {
  const skillDir = join(dir, "skills", name);
  await mkdir(skillDir, { recursive: true });
  const filePath = join(skillDir, "SKILL.md");
  const frontmatter = `---\nalwaysApply: ${alwaysApply}\ndescription: ${name} skill\n---\n`;
  await writeFile(filePath, frontmatter + body);
  return filePath;
}

async function createAgentsFixture(dir: string, content: string): Promise<string> {
  const filePath = join(dir, "AGENTS.md");
  await writeFile(filePath, content);
  return filePath;
}

async function hashFile(filePath: string): Promise<string> {
  const content = await readFile(filePath, "utf8");
  return createHash("sha256").update(content).digest("hex");
}

function findAppendedPhase(entries: AppendedEntry[], phase: string): AppendedEntry | undefined {
  return entries.find((entry) => {
    if (!isRecord(entry.data)) return false;
    return entry.data.phase === phase;
  });
}

function findEmittedPhase(events: EmittedEvent[], phase: string): EmittedEvent | undefined {
  return events.find((event) => {
    if (!isRecord(event.payload)) return false;
    return event.payload.phase === phase;
  });
}

function setActiveSkills(skills: { name: string; description: string; filePath: string; source: string }[]): void {
  agentMock.getActiveSkills.mockReturnValue(skills);
}

function setContextFiles(contextFiles: { path: string; content: string; depth?: number }[]): void {
  agentMock.discoverContextFiles.mockResolvedValue(contextFiles);
}

describe("skill gate extension", () => {
  it("session_start emits required and appends ledger for alwaysApply skill", async () => {
    const dir = await createFixtureDir();
    const skillPath = await createSkillFixture(dir, "required-skill", "Required body", true);

    const { api, ctx } = createFakeApi(dir, "session-1");
    registerExtension(api);

    setActiveSkills([
      { name: "required-skill", description: "A required skill", filePath: skillPath, source: "project" },
    ]);
    setContextFiles([]);

    const handler = requireLifecycleHandler(api, "session_start");
    await handler({}, ctx);

    const emitted = findEmittedPhase(api._getEmittedEvents(), "required");
    expect(emitted).toBeDefined();
    if (emitted) {
      expect(emitted.channel).toBe(SKILL_GATE_EVENT_CHANNEL);
      if (isRecord(emitted.payload)) {
        expect(emitted.payload.skillName).toBe("required-skill");
      }
    }

    const ledger = findAppendedPhase(api._getAppendedEntries(), "required");
    expect(ledger).toBeDefined();
    if (ledger && isRecord(ledger.data)) {
      expect(ledger.customType).toBe(SKILL_GATE_LEDGER_ENTRY);
      expect(ledger.data.skillName).toBe("required-skill");
      expect(ledger.data.phase).toBe("required");
      expect(ledger.data.version).toBe(1);
    }
  });

  it("before_agent_start auto-injects required-skills message and records evidence", async () => {
    const dir = await createFixtureDir();
    const skillPath = await createSkillFixture(dir, "required-skill", "Auto-loaded body", true);

    const { api, ctx } = createFakeApi(dir, "session-1");
    registerExtension(api);

    setActiveSkills([
      { name: "required-skill", description: "A required skill", filePath: skillPath, source: "project" },
    ]);
    setContextFiles([]);

    const startHandler = requireLifecycleHandler(api, "session_start");
    await startHandler({}, ctx);

    const beforeStartHandler = requireLifecycleHandler(api, "before_agent_start");

    const result = (await beforeStartHandler(
      { type: "before_agent_start", prompt: "", systemPrompt: [] },
      ctx,
    )) as { message?: { customType: string; display: boolean; content: string } } | undefined;
    // before_agent_start returns a single merged message (required-skills body + listing reminder)
    // injected into the current turn via the handler's return value — not via api.sendMessage.
    expect(result?.message).toBeDefined();
    if (result?.message) {
      expect(result.message.customType).toBe("codewave-skill-gate-reminder");
      expect(result.message.display).toBe(false);
      expect(typeof result.message.content).toBe("string");
      expect(result.message.content).toContain("<required-skills>");
      expect(result.message.content).toContain("Auto-loaded body");
    }

    const emitted = findEmittedPhase(api._getEmittedEvents(), "loaded");
    expect(emitted).toBeDefined();

    const ledger = findAppendedPhase(api._getAppendedEntries(), "loaded");
    expect(ledger).toBeDefined();
    if (ledger && isRecord(ledger.data)) {
      expect(ledger.data.skillName).toBe("required-skill");
      expect(ledger.data.contentHash).toBe(await hashFile(skillPath));
    }
  });

  it("skill tool execute returns body and records evidence", async () => {
    const dir = await createFixtureDir();
    const skillPath = await createSkillFixture(dir, "manual-skill", "Manual body", false);

    const { api, ctx } = createFakeApi(dir, "session-1");
    registerExtension(api);

    setActiveSkills([
      { name: "manual-skill", description: "A manual skill", filePath: skillPath, source: "project" },
    ]);
    setContextFiles([]);

    const startHandler = requireLifecycleHandler(api, "session_start");
    await startHandler({}, ctx);

    const beforeStartHandler = requireLifecycleHandler(api, "before_agent_start");
    await beforeStartHandler({ type: "before_agent_start", prompt: "", systemPrompt: [] }, ctx);

    const skillTool = api._getRegisteredTool("skill");
    expect(skillTool).toBeDefined();
    if (!skillTool) return;

    const result = await skillTool.execute("call-1", { name: "manual-skill" }, undefined, undefined, ctx);
    const contentResult = requireContentResult(result);
    expect(contentResult.content[0]?.text).toContain("Manual body");
    expect(contentResult.content[0]?.text).toContain(skillPath);

    const emitted = findEmittedPhase(api._getEmittedEvents(), "loaded");
    expect(emitted).toBeDefined();
    if (emitted && isRecord(emitted.payload)) {
      expect(emitted.payload.skillName).toBe("manual-skill");
    }

    const ledger = findAppendedPhase(api._getAppendedEntries(), "loaded");
    expect(ledger).toBeDefined();
    if (ledger && isRecord(ledger.data)) {
      expect(ledger.data.skillName).toBe("manual-skill");
      expect(ledger.data.contentHash).toBe(await hashFile(skillPath));
    }
  });

  it("skill tool execute with unknown name returns error and no ledger", async () => {
    const dir = await createFixtureDir();
    const { api, ctx } = createFakeApi(dir, "session-1");
    registerExtension(api);

    setActiveSkills([]);
    setContextFiles([]);

    const startHandler = requireLifecycleHandler(api, "session_start");
    await startHandler({}, ctx);

    const beforeStartHandler = requireLifecycleHandler(api, "before_agent_start");
    await beforeStartHandler({ type: "before_agent_start", prompt: "", systemPrompt: [] }, ctx);

    const skillTool = api._getRegisteredTool("skill");
    expect(skillTool).toBeDefined();
    if (!skillTool) return;

    const result = await skillTool.execute("call-1", { name: "unknown" }, undefined, undefined, ctx);
    const contentResult = requireContentResult(result);
    expect(contentResult.content[0]?.text).toContain("Unknown skill");
    expect(contentResult.content[0]?.text).toContain("unknown");
    expect(isRecord(result) && result.isError).toBe(true);

    // 只有 before_agent_start 后没有 required，所以没有 loaded ledger。
    expect(findAppendedPhase(api._getAppendedEntries(), "loaded")).toBeUndefined();
  });

  it("tool_call for edit before load blocks with skill required reason", async () => {
    const dir = await createFixtureDir();
    const skillPath = await createSkillFixture(dir, "required-skill", "Body", true);

    const { api, ctx } = createFakeApi(dir, "session-1");
    registerExtension(api);

    setActiveSkills([
      { name: "required-skill", description: "A required skill", filePath: skillPath, source: "project" },
    ]);
    setContextFiles([]);

    const startHandler = requireLifecycleHandler(api, "session_start");
    await startHandler({}, ctx);

    const beforeStartHandler = requireLifecycleHandler(api, "before_agent_start");
    await beforeStartHandler({ type: "before_agent_start", prompt: "", systemPrompt: [] }, ctx);

    // 模拟 agent_end 清除 evidence，确保 edit 工具在没有任何 evidence 时被拦截。
    const endHandler = requireLifecycleHandler(api, "agent_end");
    await endHandler({ type: "agent_end", messages: [] }, ctx);

    const editHandler = requireHandler(api, "tool_call", 0);
    const result = await editHandler(makeToolCallEvent("edit", { file: "src/foo.ts" }), ctx);

    const blockResult = requireBlockResult(result);
    expect(blockResult.block).toBe(true);
    expect(blockResult.reason).toContain('Call skill({ name: "required-skill" })');

    const emitted = findEmittedPhase(api._getEmittedEvents(), "denied");
    expect(emitted).toBeDefined();
    if (emitted && isRecord(emitted.payload)) {
      expect(emitted.payload.skillName).toBe("required-skill");
      expect(emitted.payload.denyCode).toBe("SKILL_REQUIRED");
    }

    const ledger = findAppendedPhase(api._getAppendedEntries(), "denied");
    expect(ledger).toBeDefined();
    if (ledger && isRecord(ledger.data)) {
      expect(ledger.data.denyCode).toBe("SKILL_REQUIRED");
      expect(ledger.data.toolName).toBe("edit");
    }
  });

  it("tool_call for edit after skill tool load is allowed", async () => {
    const dir = await createFixtureDir();
    const skillPath = await createSkillFixture(dir, "required-skill", "Body", true);

    const { api, ctx } = createFakeApi(dir, "session-1");
    registerExtension(api);

    setActiveSkills([
      { name: "required-skill", description: "A required skill", filePath: skillPath, source: "project" },
    ]);
    setContextFiles([]);

    const startHandler = requireLifecycleHandler(api, "session_start");
    await startHandler({}, ctx);

    const beforeStartHandler = requireLifecycleHandler(api, "before_agent_start");
    await beforeStartHandler({ type: "before_agent_start", prompt: "", systemPrompt: [] }, ctx);

    const skillTool = api._getRegisteredTool("skill");
    expect(skillTool).toBeDefined();
    if (!skillTool) return;
    await skillTool.execute("call-1", { name: "required-skill" }, undefined, undefined, ctx);

    const editHandler = requireHandler(api, "tool_call", 0);
    const result = await editHandler(makeToolCallEvent("edit", { file: "src/foo.ts" }), ctx);

    expect(result).toBeUndefined();
  });

  it("tool_call for read bootstrap is always allowed", async () => {
    const dir = await createFixtureDir();
    const skillPath = await createSkillFixture(dir, "required-skill", "Body", true);

    const { api, ctx } = createFakeApi(dir, "session-1");
    registerExtension(api);

    setActiveSkills([
      { name: "required-skill", description: "A required skill", filePath: skillPath, source: "project" },
    ]);
    setContextFiles([]);

    const startHandler = requireLifecycleHandler(api, "session_start");
    await startHandler({}, ctx);

    const beforeStartHandler = requireLifecycleHandler(api, "before_agent_start");
    await beforeStartHandler({ type: "before_agent_start", prompt: "", systemPrompt: [] }, ctx);

    const endHandler = requireLifecycleHandler(api, "agent_end");
    await endHandler({ type: "agent_end", messages: [] }, ctx);

    const readHandler = requireHandler(api, "tool_call", 0);
    const result = await readHandler(
      makeToolCallEvent("read", { path: "src/foo.ts" }),
      ctx,
    );

    expect(result).toBeUndefined();
  });

  it("tool_result for read(skill://name) records evidence; sub-path does not", async () => {
    const dir = await createFixtureDir();
    const skillPath = await createSkillFixture(dir, "skill-a", "Body A", false);

    const { api, ctx } = createFakeApi(dir, "session-1");
    registerExtension(api);

    setActiveSkills([
      { name: "skill-a", description: "Skill A", filePath: skillPath, source: "project" },
    ]);
    setContextFiles([]);

    const startHandler = requireLifecycleHandler(api, "session_start");
    await startHandler({}, ctx);

    const beforeStartHandler = requireLifecycleHandler(api, "before_agent_start");
    await beforeStartHandler({ type: "before_agent_start", prompt: "", systemPrompt: [] }, ctx);

    const resultHandler = requireHandler(api, "tool_result", 0);
    await resultHandler(
      makeToolResultEvent("read", { path: "skill://skill-a" }, [{ type: "text", text: "ok" }]),
      ctx,
    );

    const loadedLedger = findAppendedPhase(api._getAppendedEntries(), "loaded");
    expect(loadedLedger).toBeDefined();
    if (loadedLedger && isRecord(loadedLedger.data)) {
      expect(loadedLedger.data.skillName).toBe("skill-a");
    }

    const beforeSubPath = api._getAppendedEntries().length;

    await resultHandler(
      makeToolResultEvent("read", { path: "skill://skill-a/file.ts" }, [{ type: "text", text: "ok" }]),
      ctx,
    );

    expect(api._getAppendedEntries().length).toBe(beforeSubPath);
  });

  it("agent_end clears evidence and next loop re-activates", async () => {
    const dir = await createFixtureDir();
    const skillPath = await createSkillFixture(dir, "required-skill", "Body", true);

    const { api, ctx } = createFakeApi(dir, "session-1");
    registerExtension(api);

    setActiveSkills([
      { name: "required-skill", description: "A required skill", filePath: skillPath, source: "project" },
    ]);
    setContextFiles([]);

    const startHandler = requireLifecycleHandler(api, "session_start");
    await startHandler({}, ctx);

    const beforeStartHandler = requireLifecycleHandler(api, "before_agent_start");
    await beforeStartHandler({ type: "before_agent_start", prompt: "", systemPrompt: [] }, ctx);

    const loadedLedger1 = findAppendedPhase(api._getAppendedEntries(), "loaded");
    expect(loadedLedger1).toBeDefined();
    if (loadedLedger1 && isRecord(loadedLedger1.data)) {
      expect(loadedLedger1.data.loopId).toBe("session-1:1");
    }

    const endHandler = requireLifecycleHandler(api, "agent_end");
    await endHandler({ type: "agent_end", messages: [] }, ctx);

    // 第二个 loop 会重新自动激活。
    await beforeStartHandler({ type: "before_agent_start", prompt: "", systemPrompt: [] }, ctx);

    const loadedLedgers = api._getAppendedEntries().filter((entry) => {
      if (!isRecord(entry.data)) return false;
      return entry.data.phase === "loaded";
    });
    expect(loadedLedgers.length).toBe(2);
    if (loadedLedgers[1] && isRecord(loadedLedgers[1].data)) {
      expect(loadedLedgers[1].data.loopId).toBe("session-1:2");
    }
  });

  it("stale detection denies after SKILL.md mutation", async () => {
    const dir = await createFixtureDir();
    const skillPath = await createSkillFixture(dir, "required-skill", "Original body", true);

    const { api, ctx } = createFakeApi(dir, "session-1");
    registerExtension(api);

    setActiveSkills([
      { name: "required-skill", description: "A required skill", filePath: skillPath, source: "project" },
    ]);
    setContextFiles([]);

    const startHandler = requireLifecycleHandler(api, "session_start");
    await startHandler({}, ctx);

    const beforeStartHandler = requireLifecycleHandler(api, "before_agent_start");
    await beforeStartHandler({ type: "before_agent_start", prompt: "", systemPrompt: [] }, ctx);

    // 修改 SKILL.md 内容，使之前记录的证据失效。
    await writeFile(skillPath, "---\nalwaysApply: true\ndescription: changed\n---\nChanged body");

    const editHandler = requireHandler(api, "tool_call", 0);
    const result = await editHandler(makeToolCallEvent("edit", { file: "src/foo.ts" }), ctx);

    const blockResult = requireBlockResult(result);
    expect(blockResult.block).toBe(true);

    const staleEmitted = findEmittedPhase(api._getEmittedEvents(), "stale");
    expect(staleEmitted).toBeDefined();

    const deniedEmitted = findEmittedPhase(api._getEmittedEvents(), "denied");
    expect(deniedEmitted).toBeDefined();
    if (deniedEmitted && isRecord(deniedEmitted.payload)) {
      expect(deniedEmitted.payload.skillName).toBe("required-skill");
    }
  });

  it("session.compacting preserves required snapshot without evidence", async () => {
    const dir = await createFixtureDir();
    const skillPath = await createSkillFixture(dir, "required-skill", "Body", true);

    const { api, ctx } = createFakeApi(dir, "session-1");
    registerExtension(api);

    setActiveSkills([
      { name: "required-skill", description: "A required skill", filePath: skillPath, source: "project" },
    ]);
    setContextFiles([]);

    const startHandler = requireLifecycleHandler(api, "session_start");
    await startHandler({}, ctx);

    const beforeStartHandler = requireLifecycleHandler(api, "before_agent_start");
    await beforeStartHandler({ type: "before_agent_start", prompt: "", systemPrompt: [] }, ctx);

    const compactingHandler = requireLifecycleHandler(api, "session.compacting");
    const result = await compactingHandler(
      { type: "session.compacting", sessionId: "session-1", messages: [] },
      ctx,
    );

    if (!isRecord(result)) throw new Error("Expected compacting result record");
    if (!isRecord(result.preserveData)) throw new Error("Expected preserveData record");
    const skillGateData = result.preserveData[SKILL_GATE_PRESERVE_KEY];
    if (!isRecord(skillGateData)) throw new Error("Expected skill gate data record");

    expect(skillGateData.version).toBe(1);
    expect(Array.isArray(skillGateData.required)).toBe(true);
    if (Array.isArray(skillGateData.required)) {
      expect(skillGateData.required.length).toBe(1);
      const requiredSkill = skillGateData.required[0];
      if (isRecord(requiredSkill)) {
        expect(requiredSkill.name).toBe("required-skill");
        expect(requiredSkill.origin).toBe("always-apply");
      }
    }

    expect("evidence" in skillGateData).toBe(false);
    expect("contentHash" in skillGateData).toBe(false);
  });

  it("missing required skill from AGENTS.md emits required and denies SKILL_MISSING", async () => {
    const dir = await createFixtureDir();
    const agentsPath = await createAgentsFixture(
      dir,
      "# Instructions\n\nYou MUST use skill://missing-skill for every task.\n",
    );

    const { api, ctx } = createFakeApi(dir, "session-1");
    registerExtension(api);

    setActiveSkills([]);
    setContextFiles([{ path: agentsPath, content: await readFile(agentsPath, "utf8") }]);

    const startHandler = requireLifecycleHandler(api, "session_start");
    await startHandler({}, ctx);

    const emitted = findEmittedPhase(api._getEmittedEvents(), "required");
    expect(emitted).toBeDefined();
    if (emitted && isRecord(emitted.payload)) {
      expect(emitted.payload.skillName).toBe("missing-skill");
    }

    const beforeStartHandler = requireLifecycleHandler(api, "before_agent_start");
    await beforeStartHandler({ type: "before_agent_start", prompt: "", systemPrompt: [] }, ctx);

    const editHandler = requireHandler(api, "tool_call", 0);
    const result = await editHandler(makeToolCallEvent("edit", { file: "src/foo.ts" }), ctx);

    const blockResult = requireBlockResult(result);
    expect(blockResult.block).toBe(true);

    const deniedEmitted = findEmittedPhase(api._getEmittedEvents(), "denied");
    expect(deniedEmitted).toBeDefined();
    if (deniedEmitted && isRecord(deniedEmitted.payload)) {
      expect(deniedEmitted.payload.denyCode).toBe("SKILL_MISSING");
      expect(deniedEmitted.payload.skillName).toBe("missing-skill");
    }

    const ledger = findAppendedPhase(api._getAppendedEntries(), "denied");
    expect(ledger).toBeDefined();
    if (ledger && isRecord(ledger.data)) {
      expect(ledger.data.denyCode).toBe("SKILL_MISSING");
    }
  });

  it("before_agent_start always returns skill listing reminder even without required skills", async () => {
    const dir = await createFixtureDir();
    const skillPath = await createSkillFixture(dir, "wiki-rules", "Body", false);

    const { api, ctx } = createFakeApi(dir, "session-1");
    registerExtension(api);

    setActiveSkills([
      { name: "wiki-rules", description: "Project coding standards", filePath: skillPath, source: "project" },
    ]);
    setContextFiles([]);

    const sessionStartHandler = requireLifecycleHandler(api, "session_start");
    await sessionStartHandler({}, ctx);

    // First before_agent_start — reminder is returned synchronously for the CURRENT turn,
    // not queued via api.sendMessage (nextTurn queuing arrives one turn too late, see impl comment).
    const beforeStartHandler = requireLifecycleHandler(api, "before_agent_start");
    const result1 = (await beforeStartHandler(
      { type: "before_agent_start", prompt: "", systemPrompt: [] },
      ctx,
    )) as { message?: { customType: string; content: string } } | undefined;

    expect(result1?.message).toBeDefined();
    if (result1?.message) {
      expect(result1.message.customType).toBe("codewave-skill-gate-reminder");
      expect(result1.message.content).toContain("wiki-rules");
      expect(result1.message.content).toContain("Project coding standards");
      expect(result1.message.content).toContain("BLOCKING REQUIREMENT");
    }

    // Second before_agent_start — should return again every loop
    const result2 = (await beforeStartHandler(
      { type: "before_agent_start", prompt: "", systemPrompt: [] },
      ctx,
    )) as { message?: { customType: string; content: string } } | undefined;
    expect(result2?.message).toBeDefined();
  });


  it("does not send listing reminder when no skills available", async () => {
    const dir = await createFixtureDir();

    const { api, ctx } = createFakeApi(dir, "session-1");
    registerExtension(api);

    setActiveSkills([]);
    setContextFiles([]);

    const sessionStartHandler = requireLifecycleHandler(api, "session_start");
    await sessionStartHandler({}, ctx);

    const beforeStartHandler = requireLifecycleHandler(api, "before_agent_start");
    const result = (await beforeStartHandler(
      { type: "before_agent_start", prompt: "", systemPrompt: [] },
      ctx,
    )) as { message?: unknown } | undefined;

    expect(result?.message).toBeUndefined();
  });

  it("plan mode: read is gated after evidence cleared by rearm", async () => {
    const dir = await createFixtureDir();
    const skillPath = await createSkillFixture(dir, "wiki-rules", "Plan-mode rules body", false);
    const agentsPath = await createAgentsFixture(
      dir,
      "## Rules\n\n**MUST** call `skill://wiki-rules` before writing code.",
    );
    const agentsContent = "## Rules\n\n**MUST** call `skill://wiki-rules` before writing code.";

    const { api, ctx } = createFakeApi(dir, "session-1");
    registerExtension(api);

    setActiveSkills([
      { name: "wiki-rules", description: "Project coding standards", filePath: skillPath, source: "project" },
    ]);
    setContextFiles([{ path: agentsPath, content: agentsContent }]);

    const sessionStartHandler = requireLifecycleHandler(api, "session_start");
    await sessionStartHandler({}, ctx);

    const beforeStartHandler = requireLifecycleHandler(api, "before_agent_start");
    await beforeStartHandler({ type: "before_agent_start", prompt: "", systemPrompt: [] }, ctx);

    // Switch to plan mode
    api.events.emit(SKILL_GATE_MODE_EVENT, { primaryMode: "plan" });

    const editHandler = requireHandler(api, "tool_call", 0);

    // read is allowed in non-plan mode (bootstrap-exempt) — confirm regression guard
    // Now plan mode is active: read is side-effect, but evidence is set (auto-loaded).
    // Trigger rearm to clear evidence, simulating plan→build transition
    api.events.emit(SKILL_GATE_REARM_EVENT, {});

    // After rearm, evidence cleared — read should be blocked in plan mode
    for (const tool of ["read", "grep", "task"]) {
      const result = await editHandler(makeToolCallEvent(tool, { path: "src/foo.ts" }), ctx);
      const block = requireBlockResult(result);
      expect(block.block).toBe(true);
      expect(block.reason).toContain("wiki-rules");
    }

    // skill/ask/resolve should still pass through even after rearm
    for (const tool of ["skill", "ask", "resolve"]) {
      const result = await editHandler(makeToolCallEvent(tool, {}), ctx);
      expect(result).toBeUndefined();
    }
  });

  it("plan mode: non-plan read is still bootstrap-exempt (regression)", async () => {
    const dir = await createFixtureDir();
    const skillPath = await createSkillFixture(dir, "wiki-rules", "Rules body", true);

    const { api, ctx } = createFakeApi(dir, "session-1");
    registerExtension(api);

    setActiveSkills([
      { name: "wiki-rules", description: "Project coding standards", filePath: skillPath, source: "project" },
    ]);
    setContextFiles([]);

    const sessionStartHandler = requireLifecycleHandler(api, "session_start");
    await sessionStartHandler({}, ctx);

    const beforeStartHandler = requireLifecycleHandler(api, "before_agent_start");
    await beforeStartHandler({ type: "before_agent_start", prompt: "", systemPrompt: [] }, ctx);

    // Default (non-plan mode): read is bootstrap, should pass
    const editHandler = requireHandler(api, "tool_call", 0);
    const result = await editHandler(makeToolCallEvent("read", { path: "src/foo.ts" }), ctx);
    expect(result).toBeUndefined();
  });

  it("rearm event clears evidence and re-emits required + listing", async () => {
    const dir = await createFixtureDir();
    const skillPath = await createSkillFixture(dir, "wiki-rules", "Body", true);

    const { api, ctx } = createFakeApi(dir, "session-1");
    registerExtension(api);

    setActiveSkills([
      { name: "wiki-rules", description: "Rules", filePath: skillPath, source: "project" },
    ]);
    setContextFiles([]);

    const sessionStartHandler = requireLifecycleHandler(api, "session_start");
    await sessionStartHandler({}, ctx);

    const beforeStartHandler = requireLifecycleHandler(api, "before_agent_start");
    await beforeStartHandler({ type: "before_agent_start", prompt: "", systemPrompt: [] }, ctx);

    // Load skill via skill tool so evidence is set
    const skillTool = api._getRegisteredTool("skill");
    expect(skillTool).toBeDefined();
    await skillTool!.execute("call-1", { name: "wiki-rules" });

    // edit should now be allowed (evidence present)
    const editHandler = requireHandler(api, "tool_call", 0);
    const resultBefore = await editHandler(makeToolCallEvent("edit", { file: "src/foo.ts" }), ctx);
    expect(resultBefore).toBeUndefined();

    // Trigger rearm
    api._getSentMessages().length = 0;
    api.events.emit(SKILL_GATE_REARM_EVENT, {});

    // edit should now be blocked again (evidence cleared)
    const resultAfter = await editHandler(makeToolCallEvent("edit", { file: "src/foo.ts" }), ctx);
    const block = requireBlockResult(resultAfter);
    expect(block.block).toBe(true);

    // Listing reminder should have been re-sent
    const messages = api._getSentMessages();
    const listing = messages.filter(
      (m) => isRecord(m.msg) && m.msg.customType === "codewave-skill-listing-reminder",
    );
    expect(listing.length).toBe(1);
  });
});
