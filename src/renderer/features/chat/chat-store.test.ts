// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InjectedSession, InjectSessionResult } from "@shared/contracts/ipc";
import {
  useChatStore,
} from "./chat-store";
import { createInitialEnvironmentPanelState } from "@renderer/features/environment/environment-panel-state";
import { createInitialComposerDraft } from "./composer-state";

describe("useChatStore.applyRuntimeEvent", () => {
  beforeEach(() => {
    useChatStore.getState().resetMessages();
  });

  it("applies text-delta to the timeline and derives messages", () => {
    useChatStore.getState().applyRuntimeEvent({ type: "text-delta", delta: "Hello" });
    const state = useChatStore.getState();
    expect(state.timeline).toHaveLength(1);
    expect(state.timeline[0]).toMatchObject({
      kind: "message",
      role: "assistant",
      text: "Hello",
    });
    expect(state.messages).toEqual([
      { id: expect.any(String), role: "assistant", text: "Hello" },
    ]);
  });

  it("session-opened clears timeline when not restoring", () => {
    useChatStore.getState().applyRuntimeEvent({ type: "text-delta", delta: "x" });
    useChatStore.getState().applyRuntimeEvent({
      type: "session-opened",
      sessionId: "new",
      modelOverrides: { build: null, plan: null },
    });
    expect(useChatStore.getState().timeline).toEqual([]);
  });

  it("session-opened preserves timeline when isRestoring flag is true", () => {
    useChatStore.getState().applyRuntimeEvent({ type: "text-delta", delta: "x" });
    useChatStore.getState().applyRuntimeEvent(
      { type: "session-opened", sessionId: "old", modelOverrides: { build: null, plan: null } },
      { isRestoring: true },
    );
    expect(useChatStore.getState().timeline).toHaveLength(1);
  });

  it("keeps the restored timeline when the live runtime re-announces the same session", () => {
    // Restore replay: synthesized session-opened + transcript events arrive
    // with isRestoring, then ProjectRail pins currentSessionId from the
    // synthesized event. The first post-restore sendPrompt makes the sidecar
    // emit session-opened again (same id, no isRestoring flag) — the
    // same-session guard must keep the replayed timeline.
    const store = useChatStore.getState();
    store.applyRuntimeEvent(
      { type: "session-opened", sessionId: "session-a", sessionFile: "/tmp/session-a.jsonl", modelOverrides: { build: null, plan: null } },
      { isRestoring: true },
    );
    store.applyRuntimeEvent({ type: "user-message", text: "old question" }, { isRestoring: true });
    store.applyRuntimeEvent({ type: "text-delta", delta: "old answer" }, { isRestoring: true });
    store.setCurrentSessionId("session-a");
    const restoredTimelineLength = useChatStore.getState().timeline.length;
    expect(restoredTimelineLength).toBeGreaterThan(0);

    useChatStore.getState().applyRuntimeEvent(
      { type: "session-opened", sessionId: "session-a", sessionFile: "/tmp/session-a.jsonl", modelOverrides: { build: null, plan: null } },
      { isRestoring: false, currentSessionId: "session-a" },
    );

    const state = useChatStore.getState();
    expect(state.timeline).toHaveLength(restoredTimelineLength);
    expect(state.messages.map((m) => m.text)).toContain("old answer");
  });

  it("tool-start and tool-end produce a complete tool-call item", () => {
    useChatStore.getState().applyRuntimeEvent({
      type: "tool-start",
      toolName: "bash",
      toolCallId: "c1",
      args: { command: "echo hi" },
    });
    useChatStore.getState().applyRuntimeEvent({
      type: "tool-end",
      toolName: "bash",
      toolCallId: "c1",
      isError: false,
      result: "hi",
    });
    const state = useChatStore.getState();
    expect(state.timeline).toHaveLength(1);
    expect(state.timeline[0]).toMatchObject({
      kind: "tool-call",
      toolName: "bash",
      summary: "echo hi",
      isError: false,
    });
    expect(state.messages).toEqual([]);
  });
});

describe("chat-store new session transition", () => {
  beforeEach(() => {
    useChatStore.setState({
      projectId: "project-a",
      projectPath: "/tmp/project-a",
      currentAgentId: "default",
      currentSessionId: "session-a",
      runtimeState: "ready",
      appPhase: "ready",
      lastError: "old error",
      pendingApproval: {
        handle: "test-handle",
        generation: 0,
        requestId: "approval-1",
        toolCallId: "tool-1",
        toolName: "bash",
        commandClass: "read-shell",
        ruleKey: "bash:git status",
        title: "git status",
        projectId: "project-a",
        agentId: "default",
        sessionId: "session-a",
      },
      messages: [{ id: "m1", role: "assistant", text: "hello" }],
      timeline: [],
      restoreTargetSessionFile: "/tmp/project-a/.sessions/session-a.jsonl",
    });
  });

  it("moves the UI into runtime-initializing before the runtime call completes", () => {
    useChatStore.getState().beginNewSessionTransition();

    expect(useChatStore.getState()).toMatchObject({
      currentSessionId: null,
      runtimeState: "idle",
      appPhase: "runtime-initializing",
      pendingApproval: null,
      lastError: null,
      restoreTargetSessionFile: null,
      messages: [],
      timeline: [],
    });
  });
});

describe("chat-store session navigation", () => {
  beforeEach(() => {
    useChatStore.setState({
      projectId: "project-a",
      projectPath: "/tmp/project-a",
      currentAgentId: "default",
      currentSessionId: "session-a",
      runtimeState: "ready",
      appPhase: "ready",
      lastError: null,
      pendingApproval: null,
      sessionList: [],
      sessionListExpanded: false,
      sessionListLoading: false,
      sessionListError: null,
      restoringSessionFile: null,
      restoreSessionError: null,
      restoreTargetSessionFile: null,
      messages: [{ id: "m1", role: "assistant", text: "old transcript" }],
      timeline: [],
    });
  });

  it("stores session list results and clears local list errors", () => {
    useChatStore.getState().setSessionListError("failed");
    useChatStore.getState().setSessionList([
      {
        sessionId: "session-a",
        sessionFile: "/tmp/project-a/session-a.jsonl",
        updatedAt: "2026-07-02T10:00:00.000Z",
        createdAt: "2026-07-02T09:00:00.000Z",
        title: "inspect the app",
        titleSource: "first-user-message",
        isCurrent: true,
      },
    ]);

    expect(useChatStore.getState().sessionList).toHaveLength(1);
    expect(useChatStore.getState().sessionListError).toBeNull();
  });

  it("enters restoring state for a selected existing session", () => {
    useChatStore.getState().beginSessionRestore("/tmp/project-a/session-b.jsonl");

    expect(useChatStore.getState()).toMatchObject({
      runtimeState: "idle",
      appPhase: "session-restoring",
      restoringSessionFile: "/tmp/project-a/session-b.jsonl",
      restoreSessionError: null,
      pendingApproval: null,
      pendingRestoredSessionOpen: true,
      messages: [],
      timeline: [],
    });
  });

  it("keeps pendingRestoredSessionOpen true after completeSessionRestore", () => {
    useChatStore.getState().beginSessionRestore("/tmp/project-a/session-b.jsonl");
    useChatStore.getState().completeSessionRestore();

    const state = useChatStore.getState();
    expect(state.restoringSessionFile).toBeNull();
    expect(state.pendingRestoredSessionOpen).toBe(true);
    expect(state.appPhase).toBe("ready");
    expect(state.runtimeState).toBe("ready");
    expect(state.messages).toHaveLength(0);
  });

  it("records a targeted restore failure without clearing the project shell", () => {
    useChatStore.getState().beginSessionRestore("/tmp/project-a/session-b.jsonl");
    useChatStore.getState().failSessionRestore("Session file no longer exists");

    expect(useChatStore.getState()).toMatchObject({
      appPhase: "restore-failed",
      runtimeState: "error",
      restoringSessionFile: null,
      pendingRestoredSessionOpen: false,
      restoreSessionError: "Session file no longer exists",
      projectPath: "/tmp/project-a",
    });
  });
});

describe("chat-store environment panel", () => {
  beforeEach(() => {
    useChatStore.setState({
      environmentPanel: createInitialEnvironmentPanelState(),
    });
  });

  it("projects task lifecycle updates into the environment panel slice", () => {
    useChatStore.getState().applyRuntimeEvent({
      type: "tool-start",
      toolName: "task",
      toolCallId: "task-1",
      args: {
        subagent_type: "executor",
        description: "Wire the environment panel",
      },
    });
    useChatStore.getState().applyRuntimeEvent({
      type: "tool-end",
      toolName: "task",
      toolCallId: "task-1",
      isError: false,
    });

    expect(useChatStore.getState().environmentPanel.subagents.batchStatus).toBe("completed");
    expect(useChatStore.getState().environmentPanel.subagents.items).toHaveLength(1);
  });

  it("preserves branch state when a new session clears timeline activity", () => {
    useChatStore.getState().setGitBranchResult({
      ok: true,
      branchName: "main",
      isDetached: false,
      commitSha: null,
    });

    useChatStore.getState().beginNewSessionTransition();

    expect(useChatStore.getState().environmentPanel.branch.label).toBe("main");
    expect(useChatStore.getState().environmentPanel.todoRound).toBeNull();
    expect(useChatStore.getState().environmentPanel.subagents.items).toEqual([]);
  });
});

describe("chat-store composer and session-controls slices", () => {
  it("initializes composerDraft, composerCatalog, and sessionControls with defaults", () => {
    const state = useChatStore.getState();
    expect(state.composerDraft).toEqual(createInitialComposerDraft());
    expect(state.composerCatalog).toEqual({
      slashCommands: [],
      roleAgents: [],
      loading: false,
      error: null,
    });
    expect(state.sessionControls).toEqual({
      primaryMode: "build",
      goal: { enabled: false, objective: null },
      loop: { enabled: false, prompt: null, limitLabel: null },
      approvalPolicy: "approval",
      activePlanFilePath: null,
    });
  });

  it("setComposerDraft replaces the draft", () => {
    const newDraft = {
      segments: [{ kind: "text" as const, id: "t-1", text: "hello" }],
      selection: { segmentId: "t-1", offset: 5 },
      attachments: [],
    };
    useChatStore.getState().setComposerDraft(newDraft);
    expect(useChatStore.getState().composerDraft).toEqual(newDraft);
  });

  it("setComposerCatalog sets catalog items and clears loading/error", () => {
    useChatStore.getState().setComposerCatalogError("oops");
    useChatStore.getState().setComposerCatalogLoading(true);
    useChatStore.getState().setComposerCatalog({
      slashCommands: [{ name: "goal", source: "builtin", availability: "available" }],
      roleAgents: [{ name: "designer", kind: "role", source: "runtime-role", availability: "available" }],
    });
    const state = useChatStore.getState();
    expect(state.composerCatalog.slashCommands).toHaveLength(1);
    expect(state.composerCatalog.roleAgents).toHaveLength(1);
    expect(state.composerCatalog.loading).toBe(false);
    expect(state.composerCatalog.error).toBeNull();
  });

  it("setSessionControls replaces session controls state", () => {
    useChatStore.getState().setSessionControls({
      primaryMode: "plan",
      goal: { enabled: false, objective: null },
      loop: { enabled: false, prompt: null, limitLabel: null },
      approvalPolicy: "yolo",
      activePlanFilePath: "/plans/v1.md",
    });
    expect(useChatStore.getState().sessionControls.primaryMode).toBe("plan");
    expect(useChatStore.getState().sessionControls.approvalPolicy).toBe("yolo");
  });

  it("beginNewSessionTransition resets composerDraft to initial", () => {
    useChatStore.getState().setComposerDraft({
      segments: [{ kind: "text" as const, id: "t-x", text: "dirty" }],
      selection: { segmentId: "t-x", offset: 5 },
      attachments: [],
    });
    useChatStore.getState().beginNewSessionTransition();
    expect(useChatStore.getState().composerDraft).toEqual(createInitialComposerDraft());
  });
  it("beginNewSessionTransition resets activePlanFilePath to null", () => {
    useChatStore.getState().setSessionControls({
      primaryMode: "plan",
      goal: { enabled: false, objective: null },
      loop: { enabled: false, prompt: null, limitLabel: null },
      approvalPolicy: "approval",
      activePlanFilePath: "local://STALE.md",
    });
    useChatStore.getState().beginNewSessionTransition();
    expect(useChatStore.getState().sessionControls.activePlanFilePath).toBeNull();
  });

  it("beginSessionRestore resets composerDraft to initial", () => {
    useChatStore.getState().setComposerDraft({
      segments: [{ kind: "text" as const, id: "t-x", text: "dirty" }],
      selection: { segmentId: "t-x", offset: 5 },
      attachments: [],
    });
    useChatStore.getState().beginSessionRestore("/tmp/project-a/session-b.jsonl");
    expect(useChatStore.getState().composerDraft).toEqual(createInitialComposerDraft());
  });

  it("resetMessages resets composerDraft to initial", () => {
    useChatStore.getState().setComposerDraft({
      segments: [{ kind: "text" as const, id: "t-x", text: "dirty" }],
      selection: { segmentId: "t-x", offset: 5 },
      attachments: [],
    });
    useChatStore.getState().resetMessages();
    expect(useChatStore.getState().composerDraft).toEqual(createInitialComposerDraft());
  });
});

describe("contextUsage state", () => {
  it("initializes with zero usage", () => {
    const state = useChatStore.getState();
    expect(state.contextUsage).toEqual({
      usedTokens: 0,
      totalTokens: 0,
      compressing: false,
    });
  });

  it("setContextUsage updates state", () => {
    useChatStore.getState().setContextUsage({
      usedTokens: 50000,
      totalTokens: 128000,
      compressing: false,
    });
    expect(useChatStore.getState().contextUsage).toEqual({
      usedTokens: 50000,
      totalTokens: 128000,
      compressing: false,
    });
  });

  it("beginNewSessionTransition clears prior context usage", () => {
    useChatStore.getState().setContextUsage({
      usedTokens: 50000,
      totalTokens: 128000,
      compressing: true,
    });

    useChatStore.getState().beginNewSessionTransition();

    expect(useChatStore.getState().contextUsage).toEqual({
      usedTokens: 0,
      totalTokens: 0,
      compressing: false,
    });
  });
});

describe("chat-store session injection", () => {
  const injectSession = vi.fn();

  const injectionInput = {
    sessionFile: "/tmp/project-a/session-1.jsonl",
    sessionTitle: "Session 1",
    focus: "auth decisions",
  };

  beforeEach(() => {
    injectSession.mockReset();
    useChatStore.setState({
      environmentPanel: createInitialEnvironmentPanelState(),
    });
    vi.stubGlobal("window", { codeWave: { injectSession } });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function injectedSessions(): InjectedSession[] {
    return useChatStore.getState().environmentPanel.injectedSessions;
  }

  function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  it("writes an injecting record immediately and resolves to injected with the returned summary/title", async () => {
    const pending = deferred<InjectSessionResult>();
    injectSession.mockReturnValue(pending.promise);

    const run = useChatStore.getState().startSessionInjection(injectionInput);

    const inflight = injectedSessions();
    expect(inflight).toHaveLength(1);
    expect(inflight[0]).toMatchObject({
      sessionFile: injectionInput.sessionFile,
      sessionTitle: "Session 1",
      focus: "auth decisions",
      summary: "",
      status: "injecting",
    });
    expect(useChatStore.getState().isSessionInjected(injectionInput.sessionFile)).toBe(true);
    expect(injectSession).toHaveBeenCalledWith({
      sessionFile: injectionInput.sessionFile,
      focus: "auth decisions",
      injectedAt: inflight[0].injectedAt,
    });

    pending.resolve({ ok: true, summary: "condensed", sessionTitle: "Session 1 (renamed)" });
    await run;

    expect(injectedSessions()).toEqual([
      {
        ...inflight[0],
        status: "injected",
        summary: "condensed",
        sessionTitle: "Session 1 (renamed)",
      },
    ]);
  });

  it("marks the record as error with the reason when the IPC reports failure", async () => {
    injectSession.mockResolvedValue({ ok: false, reason: "Summary generation returned no content" });

    await useChatStore.getState().startSessionInjection(injectionInput);

    expect(injectedSessions()[0]).toMatchObject({
      status: "error",
      error: "Summary generation returned no content",
      summary: "",
    });
    // A failed record does not count as injected: retry or a fresh menu action is allowed.
    expect(useChatStore.getState().isSessionInjected(injectionInput.sessionFile)).toBe(false);
  });

  it("marks the record as error when the IPC throws", async () => {
    injectSession.mockRejectedValue(new Error("Runtime not initialized"));

    await useChatStore.getState().startSessionInjection(injectionInput);

    expect(injectedSessions()[0]).toMatchObject({
      status: "error",
      error: "Runtime not initialized",
    });
  });

  it("returns immediately without a second IPC call while the same file is injecting or injected", async () => {
    const pending = deferred<InjectSessionResult>();
    injectSession.mockReturnValue(pending.promise);

    const first = useChatStore.getState().startSessionInjection(injectionInput);
    await useChatStore.getState().startSessionInjection({
      ...injectionInput,
      sessionTitle: "Duplicate",
    });

    expect(injectSession).toHaveBeenCalledTimes(1);
    expect(injectedSessions()).toHaveLength(1);
    expect(injectedSessions()[0].sessionTitle).toBe("Session 1");

    pending.resolve({ ok: true, summary: "done", sessionTitle: "Session 1" });
    await first;

    await useChatStore.getState().startSessionInjection(injectionInput);
    expect(injectSession).toHaveBeenCalledTimes(1);
    expect(injectedSessions()).toHaveLength(1);
  });

  it("replaces an error record when the same file is injected again from the menu", async () => {
    injectSession.mockResolvedValueOnce({ ok: false, reason: "first failure" });
    await useChatStore.getState().startSessionInjection(injectionInput);
    const failedId = injectedSessions()[0].id;

    injectSession.mockResolvedValueOnce({ ok: true, summary: "s", sessionTitle: "t" });
    await useChatStore.getState().startSessionInjection(injectionInput);

    expect(injectedSessions()).toHaveLength(1);
    expect(injectedSessions()[0].id).not.toBe(failedId);
    expect(injectedSessions()[0]).toMatchObject({ status: "injected", summary: "s" });
    expect(injectSession).toHaveBeenCalledTimes(2);
  });

  it("retries an error record through the same id and clears the error", async () => {
    injectSession.mockResolvedValueOnce({ ok: false, reason: "first failure" });
    await useChatStore.getState().startSessionInjection(injectionInput);
    const failed = injectedSessions()[0];
    expect(failed.status).toBe("error");

    const pending = deferred<InjectSessionResult>();
    injectSession.mockReturnValueOnce(pending.promise);
    const retryRun = useChatStore.getState().retryInjectedSession(failed.id);

    const inflight = injectedSessions()[0];
    expect(inflight.id).toBe(failed.id);
    expect(inflight.status).toBe("injecting");
    expect(inflight).not.toHaveProperty("error");
    expect(injectSession).toHaveBeenCalledTimes(2);
    expect(injectSession).toHaveBeenLastCalledWith({
      sessionFile: failed.sessionFile,
      focus: failed.focus,
      injectedAt: failed.injectedAt,
    });

    pending.resolve({ ok: true, summary: "recovered", sessionTitle: "Session 1" });
    await retryRun;

    expect(injectedSessions()[0]).toMatchObject({
      id: failed.id,
      status: "injected",
      summary: "recovered",
    });
  });

  it("keeps retry single-flight and no-ops for non-error or unknown records", async () => {
    injectSession.mockResolvedValueOnce({ ok: false, reason: "boom" });
    await useChatStore.getState().startSessionInjection(injectionInput);
    const failedId = injectedSessions()[0].id;

    const pending = deferred<InjectSessionResult>();
    injectSession.mockReturnValue(pending.promise);
    const first = useChatStore.getState().retryInjectedSession(failedId);
    await useChatStore.getState().retryInjectedSession(failedId);
    await useChatStore.getState().retryInjectedSession("missing-id");

    expect(injectSession).toHaveBeenCalledTimes(2);

    pending.resolve({ ok: true, summary: "s", sessionTitle: "t" });
    await first;

    await useChatStore.getState().retryInjectedSession(failedId);
    expect(injectSession).toHaveBeenCalledTimes(2);
  });

  it("discards a late IPC result after a session switch cleared the record", async () => {
    const pending = deferred<InjectSessionResult>();
    injectSession.mockReturnValue(pending.promise);

    const run = useChatStore.getState().startSessionInjection(injectionInput);
    expect(injectedSessions()).toHaveLength(1);

    useChatStore.getState().beginNewSessionTransition();
    expect(injectedSessions()).toEqual([]);

    pending.resolve({ ok: true, summary: "stale", sessionTitle: "stale" });
    await run;

    expect(injectedSessions()).toEqual([]);
  });

  it("discards a late IPC result after the record was removed", async () => {
    const pending = deferred<InjectSessionResult>();
    injectSession.mockReturnValue(pending.promise);

    const run = useChatStore.getState().startSessionInjection(injectionInput);
    const id = injectedSessions()[0].id;

    useChatStore.getState().removeInjectedSession(id);
    expect(injectedSessions()).toEqual([]);

    pending.resolve({ ok: false, reason: "too late" });
    await run;

    expect(injectedSessions()).toEqual([]);
  });

  it("clears injected sessions on new-session transition, resetMessages and session restore", async () => {
    injectSession.mockResolvedValue({ ok: true, summary: "s", sessionTitle: "t" });

    await useChatStore.getState().startSessionInjection(injectionInput);
    useChatStore.getState().beginNewSessionTransition();
    expect(injectedSessions()).toEqual([]);

    await useChatStore.getState().startSessionInjection(injectionInput);
    useChatStore.getState().resetMessages();
    expect(injectedSessions()).toEqual([]);

    await useChatStore.getState().startSessionInjection(injectionInput);
    useChatStore.getState().beginSessionRestore("/tmp/project-a/session-2.jsonl");
    expect(injectedSessions()).toEqual([]);
  });

  it("rebuilds successful records from restored session-context-injected events without duplicates", () => {
    useChatStore.getState().beginSessionRestore("/tmp/project-a/current.jsonl");

    const restoredEvent = {
      type: "session-context-injected" as const,
      injectedSession: {
        id: "cm-1",
        sessionFile: "/tmp/project-a/source.jsonl",
        sessionTitle: "Source session",
        focus: null,
        summary: "restored summary",
        injectedAt: 1_751_000_000_000,
        status: "injected" as const,
      },
    };

    useChatStore.getState().applyRuntimeEvent(restoredEvent, { isRestoring: true });
    useChatStore.getState().applyRuntimeEvent(restoredEvent, { isRestoring: true });

    expect(injectedSessions()).toEqual([restoredEvent.injectedSession]);
    expect(useChatStore.getState().isSessionInjected("/tmp/project-a/source.jsonl")).toBe(true);
  });

  it("removeInjectedSession only drops the panel record without touching others or IPC", () => {
    useChatStore.getState().addInjectedSession({
      id: "inj-1",
      sessionFile: "/tmp/project-a/session-1.jsonl",
      sessionTitle: "Session 1",
      focus: null,
      summary: "a",
      injectedAt: 1_000,
      status: "injected",
    });
    useChatStore.getState().addInjectedSession({
      id: "inj-2",
      sessionFile: "/tmp/project-a/session-2.jsonl",
      sessionTitle: "Session 2",
      focus: null,
      summary: "b",
      injectedAt: 2_000,
      status: "injected",
    });

    useChatStore.getState().removeInjectedSession("inj-1");

    expect(injectedSessions().map((item) => item.id)).toEqual(["inj-2"]);
    expect(injectSession).not.toHaveBeenCalled();
  });
});

describe("isCompressing derived from contextUsage", () => {
  beforeEach(() => useChatStore.getState().resetMessages());

  it("becomes true when context usage reports compression", () => {
    useChatStore.getState().setContextUsage({
      usedTokens: 1,
      totalTokens: 2,
      compressing: true,
    });

    expect(useChatStore.getState().isCompressing).toBe(true);
  });

  it("becomes false when context usage reports no compression", () => {
    useChatStore.getState().setContextUsage({
      usedTokens: 1,
      totalTokens: 2,
      compressing: false,
    });

    expect(useChatStore.getState().isCompressing).toBe(false);
  });

  it("clears when messages are reset", () => {
    useChatStore.getState().setContextUsage({
      usedTokens: 1,
      totalTokens: 2,
      compressing: true,
    });

    useChatStore.getState().resetMessages();

    expect(useChatStore.getState().isCompressing).toBe(false);
  });

  it("clears when beginning a new session transition", () => {
    useChatStore.getState().setContextUsage({
      usedTokens: 1,
      totalTokens: 2,
      compressing: true,
    });

    useChatStore.getState().beginNewSessionTransition();

    expect(useChatStore.getState().isCompressing).toBe(false);
  });
});

describe("chat-store sessionsById isolation", () => {
  beforeEach(() => {
    useChatStore.setState({
      sessionsById: {},
      activeSessionHandle: null,
      projectId: null,
      projectPath: null,
      currentAgentId: "default",
      currentSessionId: null,
      runtimeState: "idle",
      appPhase: "project-unselected",
      lastError: null,
      pendingApproval: null,
      restoreTargetSessionFile: null,
      timeline: [],
      messages: [],
    });
  });

  it("registers a complete default session and allows seeds to override it", () => {
    useChatStore.getState().registerSession("handle-a");
    useChatStore.getState().registerSession("handle-b", {
      generation: 3,
      projectId: "project-b",
      runtimeState: "ready",
    });

    const { sessionsById } = useChatStore.getState();
    expect(Object.keys(sessionsById["handle-a"]).sort()).toEqual([
      "activeSubagentId",
      "appPhase",
      "composerDraft",
      "contextUsage",
      "currentAgentId",
      "currentSessionId",
      "environmentPanel",
      "generation",
      "handle",
      "imageAutoReferenceEnabled",
      "imageGenerationEnabled",
      "isCompressing",
      "isWaitingForWriteLock",
      "lastError",
      "messages",
      "modelOverrides",
      "pendingApproval",
      "pendingRestoredSessionOpen",
      "planAwaitingApproval",
      "projectId",
      "projectPath",
      "queuedMessages",
      "restoreSessionError",
      "restoreTargetSessionFile",
      "restoringSessionFile",
      "retryAttempt",
      "retryMaxAttempts",
      "runtimeState",
      "selectedThinkingLevel",
      "sessionControls",
      "timeline",
    ]);
    expect(sessionsById["handle-a"]).toMatchObject({
      handle: "handle-a",
      generation: 0,
      projectId: null,
      projectPath: null,
      currentAgentId: "default",
      currentSessionId: null,
      runtimeState: "idle",
      appPhase: "project-unselected",
      lastError: null,
      pendingApproval: null,
      restoreTargetSessionFile: null,
      timeline: [],
      messages: [],
      selectedThinkingLevel: "medium",
      activeSubagentId: null,
      queuedMessages: [],
      planAwaitingApproval: false,
      retryAttempt: null,
      retryMaxAttempts: null,
      isCompressing: false,
      contextUsage: { usedTokens: 0, totalTokens: 0, compressing: false },
      restoringSessionFile: null,
      restoreSessionError: null,
      pendingRestoredSessionOpen: false,
      isWaitingForWriteLock: false,
    });
    expect(sessionsById["handle-a"].environmentPanel).toEqual(
      createInitialEnvironmentPanelState(),
    );
    expect(sessionsById["handle-a"].composerDraft).toEqual(
      createInitialComposerDraft(),
    );
    expect(sessionsById["handle-a"].sessionControls).toEqual({
      primaryMode: "build",
      goal: { enabled: false, objective: null },
      loop: { enabled: false, prompt: null, limitLabel: null },
      approvalPolicy: "approval",
      activePlanFilePath: null,
    });
    expect(sessionsById["handle-b"]).toMatchObject({
      handle: "handle-b",
      generation: 3,
      projectId: "project-b",
      runtimeState: "ready",
    });
  });

  it("projects flat fields from the selected session (projectPath stays global)", () => {
    const timeline = [
      { kind: "message" as const, id: "message-a", role: "user" as const, text: "A", isStreaming: false },
    ];
    const messages = [{ id: "message-a", role: "user" as const, text: "A" }];
    // Seed the session with full state.
    useChatStore.getState().registerSession("handle-a", {
      projectId: "project-a",
      currentAgentId: "agent-a",
      currentSessionId: "session-a",
      runtimeState: "streaming",
      appPhase: "streaming",
      timeline,
      messages,
      queuedMessages: [{ id: "queued-a", text: "A", createdAt: 1 }],
    });
    // Set a global projectPath on top-level first (as mount Promise would).
    useChatStore.setState({ projectPath: "/projects/a" });

    useChatStore.getState().setActiveSession("handle-a");

    expect(useChatStore.getState()).toMatchObject({
      activeSessionHandle: "handle-a",
      projectId: "project-a",
      projectPath: "/projects/a",
      currentAgentId: "agent-a",
      currentSessionId: "session-a",
      runtimeState: "streaming",
      appPhase: "streaming",
      timeline,
      messages,
      queuedMessages: [{ id: "queued-a", text: "A", createdAt: 1 }],
    });

    useChatStore.getState().setActiveSession("missing-handle");
    // Session does not exist, so handle is set but no projection occurs.
    expect(useChatStore.getState().activeSessionHandle).toBe("missing-handle");
  });

  it("removes sessions and only clears the active handle when removing the active session", () => {
    useChatStore.getState().registerSession("handle-a");
    useChatStore.getState().registerSession("handle-b");
    useChatStore.getState().setActiveSession("handle-a");

    useChatStore.getState().removeSession("handle-b");
    expect(useChatStore.getState().sessionsById["handle-b"]).toBeUndefined();
    expect(useChatStore.getState().activeSessionHandle).toBe("handle-a");

    useChatStore.getState().removeSession("handle-a");
    expect(useChatStore.getState().sessionsById["handle-a"]).toBeUndefined();
    expect(useChatStore.getState().activeSessionHandle).toBeNull();
  });

  it("routes runtime events to their session without touching top-level state", () => {
    useChatStore.getState().registerSession("handle-a");
    useChatStore.getState().registerSession("handle-b");
    useChatStore.getState().setActiveSession("handle-a");

    useChatStore.getState().applyRuntimeEventToSession("handle-a", {
      type: "text-delta",
      delta: "A",
    });
    expect(useChatStore.getState().sessionsById["handle-a"].timeline).toHaveLength(1);
    // L1: top-level timeline is not updated by applyRuntimeEventToSession
    expect(useChatStore.getState().timeline).toHaveLength(0);

    useChatStore.getState().applyRuntimeEventToSession("handle-b", {
      type: "text-delta",
      delta: "B",
    });
    expect(useChatStore.getState().sessionsById["handle-b"].timeline).toHaveLength(1);
    expect(useChatStore.getState().sessionsById["handle-a"].timeline).toHaveLength(1);

    useChatStore.getState().applyRuntimeEventToSession("missing-handle", {
      type: "text-delta",
      delta: "X",
    });
    // No-op for unknown handle
  });

  it("tracks write-lock events without adding them to the timeline", () => {
    useChatStore.getState().registerSession("handle-a");

    useChatStore.getState().applyRuntimeEventToSession("handle-a", {
      type: "write-lock-requested",
      requestId: "request-a",
      toolCallId: "tool-a",
      commandClass: "write-shell",
    });
    expect(useChatStore.getState().sessionsById["handle-a"]).toMatchObject({
      isWaitingForWriteLock: true,
      timeline: [],
    });

    useChatStore.getState().applyRuntimeEventToSession("handle-a", {
      type: "write-lock-released",
      token: "token-a",
    });
    expect(useChatStore.getState().sessionsById["handle-a"]).toMatchObject({
      isWaitingForWriteLock: false,
      timeline: [],
    });
  });

  it("returns null without an active session and the active session once selected", () => {
    // useActiveChatSession is a React hook; verify the underlying selector instead.
    const store = useChatStore.getState();
    expect(
      store.activeSessionHandle
        ? store.sessionsById[store.activeSessionHandle] ?? null
        : null,
    ).toBeNull();
    useChatStore.getState().registerSession("handle-a");
    useChatStore.getState().setActiveSession("handle-a");
    const after = useChatStore.getState();
    expect(
      after.activeSessionHandle
        ? after.sessionsById[after.activeSessionHandle] ?? null
        : null,
    ).toBe(after.sessionsById["handle-a"]);
  });

  // applyRuntimeEventToSession does not accept a generation, so generation-stale
  // asynchronous events cannot be asserted at this store boundary yet.
  it("applyRuntimeEventToSession keeps per-session runtime/appPhase in sync so a later setActiveSession does not project stale defaults (regression for new-session bootstrap)", () => {
    // Reproduces the "未选择项目" bug after clicking 新建会话:
    //   1. Old session active, top-level appPhase="ready".
    //   2. New runtime created via createParallel; its bootstrap events
    //      (session-opened, status:ready) arrive BEFORE runtimeActiveHandleChanged,
    //      so they go through applyRuntimeEventToSession against the not-yet-active
    //      new session.
    //   3. runtimeActiveHandleChanged fires → setActiveSession(newHandle) projects
    //      the new session's stored state to top-level.
    // The stored state must reflect the bootstrap events, otherwise the defaults
    // (appPhase="project-unselected", runtimeState="idle") leak to top-level.
    useChatStore.getState().registerSession("handle-old");
    useChatStore.getState().setActiveSession("handle-old");
    useChatStore.setState({
      projectId: "project-a",
      projectPath: "/tmp/project-a",
      appPhase: "ready",
      runtimeState: "ready",
      currentSessionId: "session-old",
    });

    useChatStore.getState().registerSession("handle-new", { projectId: "project-a" });
    // New session still holds defaults before bootstrap events arrive.
    expect(useChatStore.getState().sessionsById["handle-new"].appPhase).toBe("project-unselected");
    expect(useChatStore.getState().sessionsById["handle-new"].runtimeState).toBe("idle");

    // Bootstrap events arrive while new session is NOT yet active.
    useChatStore.getState().applyRuntimeEventToSession("handle-new", {
      type: "session-opened",
      sessionId: "session-new",
      modelOverrides: { build: null, plan: null },
    });
    useChatStore.getState().applyRuntimeEventToSession("handle-new", {
      type: "status",
      runtimeState: "ready",
    });

    // Per-session stored state must now reflect the bootstrap events.
    expect(useChatStore.getState().sessionsById["handle-new"]).toMatchObject({
      appPhase: "ready",
      runtimeState: "ready",
      currentSessionId: "session-new",
    });

    // setActiveSession(newHandle) projects the stored state to top-level —
    // this must NOT regress the UI to "project-unselected".
    useChatStore.getState().setActiveSession("handle-new");
    expect(useChatStore.getState()).toMatchObject({
      activeSessionHandle: "handle-new",
      appPhase: "ready",
      runtimeState: "ready",
      currentSessionId: "session-new",
    });
  });

  it("beginNewSessionTransition preserves old session history so switching back does not lose content", () => {
    // Setup: handle-a active with session-a, user has asked a question and
    // LLM is streaming back.
    useChatStore.getState().registerSession("handle-a", {
      currentSessionId: "session-a",
      runtimeState: "streaming",
      appPhase: "streaming",
    });
    useChatStore.getState().setActiveSession("handle-a");
    useChatStore.getState().setCurrentSessionId("session-a");
    useChatStore.getState().applyRuntimeEvent({ type: "user-message", text: "hello" });
    useChatStore.getState().applyRuntimeEvent({ type: "text-delta", delta: " world" });
    const savedTimelineLength = useChatStore.getState().timeline.length;
    expect(savedTimelineLength).toBeGreaterThan(0);

    // User clicks "new chat" while session-a is still streaming.
    useChatStore.getState().beginNewSessionTransition();

    // simulate ChatPage's syncActiveSessionState after handle-b bootstrap events
    // arrive BEFORE runtimeActiveHandleChanged — this is the race that
    // currently overwrites handle-a's saved snapshot with cleared top-level.
    useChatStore.getState().applyRuntimeEventToSession(
      "handle-b",
      { type: "session-opened", sessionId: "session-b", sessionFile: "/tmp/b.jsonl", modelOverrides: { build: null, plan: null } },
    );
    useChatStore.getState().syncActiveSessionState();
    useChatStore.getState().applyRuntimeEventToSession(
      "handle-b",
      { type: "status", runtimeState: "ready" },
    );
    useChatStore.getState().syncActiveSessionState();

    // activate handle-b (activeHandleChanged arrives)
    useChatStore.getState().setActiveSession("handle-b");

    // Old session must still have its full timeline (not overwritten by
    // syncActiveSessionState during the transition window).
    const savedSession = useChatStore.getState().sessionsById["handle-a"];
    expect(savedSession).toBeDefined();
    expect(savedSession.timeline).toHaveLength(savedTimelineLength);
    expect(savedSession.currentSessionId).toBe("session-a");
    // runtimeState/appPhase must still reflect the streaming state that
    // was saved before beginNewSessionTransition cleared top-level.
    expect(savedSession.runtimeState).toBe("streaming");
    expect(savedSession.appPhase).toBe("streaming");

    // Background events for handle-a keep accumulating correctly.
    useChatStore.getState().applyRuntimeEventToSession(
      "handle-a",
      { type: "text-delta", delta: "!" },
      { currentSessionId: "session-a" },
    );
    const sessionsAfterBg = useChatStore.getState().sessionsById["handle-a"];
    expect(sessionsAfterBg.timeline.length).toBeGreaterThanOrEqual(savedTimelineLength);
    const lastMsg = sessionsAfterBg.timeline[sessionsAfterBg.timeline.length - 1];
    expect(lastMsg.kind === "message" && lastMsg.role === "assistant").toBe(true);
    if (lastMsg.kind === "message" && lastMsg.role === "assistant") {
      expect(lastMsg.text).toContain("!");
    }

    // Switch back to handle-a with a streaming RuntimeStatusEntry —
    // full history must be restored AND runtimeState/appPhase must be streaming.
    useChatStore.getState().setActiveSession("handle-a", {
      handle: "handle-a",
      runtimeState: "streaming",
      appPhase: "streaming",
      lifecycle: "streaming",
      projectId: "project-a",
      sessionId: "session-a",
      sessionFile: null,
      sessionTitle: null,
      workspaceMode: "shared-write",
      isolationMetadata: null,
      modelOverrides: { build: null, plan: null },
    });
    expect(useChatStore.getState().timeline.length).toBeGreaterThanOrEqual(savedTimelineLength);
    expect(useChatStore.getState().currentSessionId).toBe("session-a");
    expect(useChatStore.getState().runtimeState).toBe("streaming");
    expect(useChatStore.getState().appPhase).toBe("streaming");
  });

  it("beginSessionRestore preserves an in-progress session when returning from history", () => {
    useChatStore.getState().registerSession("handle-running", {
      projectId: "project-a",
      projectPath: "/tmp/project-a",
      currentSessionId: "session-running",
      runtimeState: "streaming",
      appPhase: "streaming",
    });
    useChatStore.getState().setActiveSession("handle-running");
    useChatStore.getState().applyRuntimeEvent({
      type: "user-message",
      text: "running question",
    });
    useChatStore.getState().applyRuntimeEvent({
      type: "text-delta",
      delta: "running answer",
    });
    const runningTimelineLength = useChatStore.getState().timeline.length;

    // Selecting a history entry clears the visible projection while its runtime
    // continues in the background. The running session must be snapshotted first.
    const restoreHandle = useChatStore
      .getState()
      .beginSessionRestore("/tmp/project-a/session-history.jsonl");
    expect(restoreHandle).toBe("handle-running");
    expect(useChatStore.getState().sessionTransitionFromHandle).toBe(
      "handle-running",
    );

    // The restored runtime becomes active after its bootstrap events arrive.
    useChatStore.getState().registerSession("handle-history", {
      projectId: "project-a",
      projectPath: "/tmp/project-a",
      currentSessionId: "session-history",
      runtimeState: "ready",
      appPhase: "ready",
    });
    useChatStore.getState().setActiveSession("handle-history");

    const savedRunningSession = useChatStore.getState().sessionsById["handle-running"];
    expect(savedRunningSession.timeline).toHaveLength(runningTimelineLength);
    expect(savedRunningSession.currentSessionId).toBe("session-running");
    expect(savedRunningSession.runtimeState).toBe("streaming");

    // Events emitted while history is visible still accumulate on the original
    // running runtime, then are projected intact when it is selected again.
    useChatStore.getState().applyRuntimeEventToSession(
      "handle-running",
      { type: "text-delta", delta: " continues" },
      { currentSessionId: "session-running" },
    );
    useChatStore.getState().setActiveSession("handle-running", {
      handle: "handle-running",
      runtimeState: "streaming",
      appPhase: "streaming",
      lifecycle: "streaming",
      projectId: "project-a",
      sessionId: "session-running",
      sessionFile: null,
      sessionTitle: null,
      workspaceMode: "shared-write",
      isolationMetadata: null,
      modelOverrides: { build: null, plan: null },
    });

    const restoredTexts = useChatStore.getState().messages.map((message) => message.text);
    expect(
      restoredTexts.some(
        (text) => text.includes("running answer") && text.includes("continues"),
      ),
    ).toBe(true);
    expect(useChatStore.getState().runtimeState).toBe("streaming");
  });

  it("clears the transition guard when a history restore fails", () => {
    useChatStore.getState().registerSession("handle-running", {
      currentSessionId: "session-running",
      runtimeState: "streaming",
      appPhase: "streaming",
    });
    useChatStore.getState().setActiveSession("handle-running");
    const restoreHandle = useChatStore
      .getState()
      .beginSessionRestore("/tmp/project-a/missing.jsonl");

    useChatStore.getState().failSessionRestore("Missing session", restoreHandle);

    expect(useChatStore.getState().sessionTransitionFromHandle).toBeNull();
  });

  it("recent-project switch preserves the old project session and restores it on return", () => {
    useChatStore.getState().registerSession("handle-a", {
      projectId: "project-a",
      projectPath: "/tmp/project-a",
      currentSessionId: "session-a",
      runtimeState: "streaming",
      appPhase: "streaming",
    });
    useChatStore.getState().setActiveSession("handle-a");
    useChatStore.getState().applyRuntimeEvent({ type: "user-message", text: "old question" });
    useChatStore.getState().applyRuntimeEvent({ type: "text-delta", delta: "old answer" });
    const savedTimeline = useChatStore.getState().timeline;

    useChatStore.getState().beginProjectSwitch("project-b", "/tmp/project-b");

    expect(useChatStore.getState()).toMatchObject({
      projectId: "project-b",
      projectPath: "/tmp/project-b",
      activeSessionHandle: null,
      currentSessionId: null,
      runtimeState: "idle",
      appPhase: "runtime-initializing",
      restoringSessionFile: null,
      timeline: [],
      messages: [],
    });
    expect(useChatStore.getState().sessionsById["handle-a"].timeline).toEqual(
      savedTimeline,
    );

    useChatStore.getState().applyRuntimeEventToSession(
      "handle-a",
      { type: "text-delta", delta: "background answer" },
      { currentSessionId: "session-a" },
    );
    useChatStore.getState().setActiveSession("handle-a", {
      handle: "handle-a",
      runtimeState: "streaming",
      appPhase: "streaming",
      lifecycle: "streaming",
      projectId: "project-a",
      sessionId: "session-a",
      sessionFile: null,
      sessionTitle: null,
      workspaceMode: "shared-write",
      isolationMetadata: null,
      modelOverrides: { build: null, plan: null },
    });

    const restoredTexts = useChatStore.getState().messages.map((message) => message.text);
    expect(
      restoredTexts.some(
        (text) => text.includes("old answer") && text.includes("background answer"),
      ),
    ).toBe(true);
  });

  it("opening another project preserves the running session and restores it on return", () => {
    useChatStore.getState().registerSession("handle-running", {
      projectId: "project-a",
      projectPath: "/tmp/project-a",
      currentSessionId: "session-running",
      runtimeState: "streaming",
      appPhase: "streaming",
    });
    useChatStore.getState().setActiveSession("handle-running");
    useChatStore.getState().applyRuntimeEvent({
      type: "user-message",
      text: "open-project question",
    });
    useChatStore.getState().applyRuntimeEvent({
      type: "text-delta",
      delta: "open-project answer",
    });

    // OpenProjectButton passes null here because the selected directory has not
    // yet been assigned a project id. This must preserve the old runtime cache.
    useChatStore.getState().beginProjectSwitch(null, "/tmp/opened-project");
    useChatStore.getState().applyRuntimeEventToSession(
      "handle-running",
      { type: "text-delta", delta: " while away" },
      { currentSessionId: "session-running" },
    );
    useChatStore.getState().setActiveSession("handle-running", {
      handle: "handle-running",
      runtimeState: "streaming",
      appPhase: "streaming",
      lifecycle: "streaming",
      projectId: "project-a",
      sessionId: "session-running",
      sessionFile: null,
      sessionTitle: null,
      workspaceMode: "shared-write",
      isolationMetadata: null,
      modelOverrides: { build: null, plan: null },
    });

    const restoredTexts = useChatStore.getState().messages.map((message) => message.text);
    expect(
      restoredTexts.some(
        (text) =>
          text.includes("open-project answer") && text.includes("while away"),
      ),
    ).toBe(true);
  });

  it("targets a late restore completion to the original session after a project switch", () => {
    useChatStore.getState().registerSession("handle-a", {
      projectId: "project-a",
      projectPath: "/tmp/project-a",
      currentSessionId: "session-a",
    });
    useChatStore.getState().setActiveSession("handle-a");
    const restoreHandle = useChatStore
      .getState()
      .beginSessionRestore("/tmp/project-a/session-old.jsonl");
    expect(restoreHandle).toBe("handle-a");

    useChatStore.getState().beginProjectSwitch("project-b", "/tmp/project-b");
    useChatStore.getState().registerSession("handle-b", {
      projectId: "project-b",
      projectPath: "/tmp/project-b",
      currentSessionId: "session-b",
      runtimeState: "ready",
      appPhase: "ready",
    });
    useChatStore.getState().setActiveSession("handle-b");

    useChatStore.getState().completeSessionRestore(restoreHandle);

    expect(useChatStore.getState()).toMatchObject({
      activeSessionHandle: "handle-b",
      projectId: "project-b",
      runtimeState: "ready",
      appPhase: "ready",
      restoringSessionFile: null,
    });
    expect(useChatStore.getState().sessionsById["handle-a"]).toMatchObject({
      restoringSessionFile: null,
      restoreTargetSessionFile: null,
      runtimeState: "ready",
      appPhase: "ready",
    });
  });

  it("switching to another running session and back preserves both history and background output", () => {
    useChatStore.getState().registerSession("handle-a", {
      projectId: "project-a",
      projectPath: "/tmp/project-a",
      currentSessionId: "session-a",
      runtimeState: "streaming",
      appPhase: "streaming",
    });
    useChatStore.getState().setActiveSession("handle-a");
    useChatStore.getState().setCurrentSessionId("session-a");
    useChatStore.getState().applyRuntimeEvent({ type: "user-message", text: "question" });
    useChatStore.getState().applyRuntimeEvent({ type: "text-delta", delta: "answer" });

    // A second live runtime is selected directly; no destructive transition runs.
    useChatStore.getState().registerSession("handle-b", {
      projectId: "project-a",
      projectPath: "/tmp/project-a",
      currentSessionId: "session-b",
      runtimeState: "streaming",
      appPhase: "streaming",
    });
    useChatStore.getState().setActiveSession("handle-b");

    useChatStore.getState().applyRuntimeEventToSession(
      "handle-a",
      { type: "text-delta", delta: " while viewing b" },
      { currentSessionId: "session-a" },
    );
    useChatStore.getState().setActiveSession("handle-a", {
      handle: "handle-a",
      runtimeState: "streaming",
      appPhase: "streaming",
      lifecycle: "streaming",
      projectId: "project-a",
      sessionId: "session-a",
      sessionFile: null,
      sessionTitle: null,
      workspaceMode: "shared-write",
      isolationMetadata: null,
      modelOverrides: { build: null, plan: null },
    });

    const restoredTexts = useChatStore.getState().messages.map((message) => message.text);
    expect(
      restoredTexts.some(
        (text) => text.includes("answer") && text.includes("while viewing b"),
      ),
    ).toBe(true);
    expect(useChatStore.getState().runtimeState).toBe("streaming");
  });
});

describe("useChatStore image generation", () => {
  beforeEach(() => {
    useChatStore.setState({
      imageGenerationEnabled: false,
      timeline: [],
      messages: [],
    });
  });

  it("setImageGenerationEnabled toggles the flag", () => {
    useChatStore.getState().setImageGenerationEnabled(true);
    expect(useChatStore.getState().imageGenerationEnabled).toBe(true);

    useChatStore.getState().setImageGenerationEnabled(false);
    expect(useChatStore.getState().imageGenerationEnabled).toBe(false);
  });

  it("defaults imageAutoReferenceEnabled to true", () => {
    expect(useChatStore.getState().imageAutoReferenceEnabled).toBe(true);
  });

  it("setImageAutoReferenceEnabled toggles the flag", () => {
    useChatStore.getState().setImageAutoReferenceEnabled(false);
    expect(useChatStore.getState().imageAutoReferenceEnabled).toBe(false);

    useChatStore.getState().setImageAutoReferenceEnabled(true);
    expect(useChatStore.getState().imageAutoReferenceEnabled).toBe(true);
  });

  it("appendImageMessage adds image items to timeline", () => {
    const images = [
      { b64: "abc", mimeType: "image/png", cachedPath: "/tmp/img1.png" },
      { b64: "def", mimeType: "image/png", cachedPath: "/tmp/img2.png" },
    ];

    useChatStore.getState().appendImageMessage(images);

    const state = useChatStore.getState();
    expect(state.timeline).toHaveLength(2);
    expect(state.timeline[0]).toMatchObject({
      kind: "image",
      role: "assistant",
      b64: "abc",
      mimeType: "image/png",
      cachedPath: "/tmp/img1.png",
      isStreaming: false,
    });
    expect(state.timeline[1]).toMatchObject({
      kind: "image",
      b64: "def",
      cachedPath: "/tmp/img2.png",
    });
  });

  it("appendImageMessage preserves existing timeline items", () => {
    useChatStore.getState().applyRuntimeEvent({
      type: "user-message",
      text: "hello",
    });

    useChatStore.getState().appendImageMessage([
      { b64: "xyz", mimeType: "image/png", cachedPath: "/tmp/img3.png" },
    ]);

    const state = useChatStore.getState();
    expect(state.timeline).toHaveLength(2);
    expect(state.timeline[0].kind).toBe("message");
    expect(state.timeline[1].kind).toBe("image");
  });
});
