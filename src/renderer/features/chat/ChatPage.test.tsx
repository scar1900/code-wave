// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";
import { useInspectorStore } from "@renderer/features/inspector/inspector-store";
import { useChatStore } from "./chat-store";
import { ChatPage } from "./ChatPage";

describe("ChatPage", () => {
  it("does not render the prompt suggestions strip below the conversation", () => {
    const source = readFileSync(
      resolve(process.cwd(), "src/renderer/features/chat/ChatPage.tsx"),
      "utf8",
    );

    expect(source).not.toMatch(/PromptSuggestions/);
  });

  it("hydrates ui-preferences from preload API without calling getComposerCatalog on mount", async () => {
    const getComposerCatalog = vi.fn().mockResolvedValue({
      ok: true,
      slashCommands: [],
      roleAgents: [],
      sessionControls: {
        primaryMode: "build",
        goal: { enabled: false, objective: null },
        loop: { enabled: false, prompt: null, limitLabel: null },
        approvalPolicy: "yolo",
        activePlanFilePath: null,
      },
    });

    Object.defineProperty(window, "codeWave", {
      configurable: true,
      value: {
        getAppStatus: vi.fn().mockResolvedValue({
          projectId: "project-a",
          activeProjectPath: "/tmp/project-a",
          currentAgentId: "default",
          currentSessionId: null,
          lastSessionFile: null,
          restoreTargetSessionFile: null,
          runtimeState: "ready",
          appPhase: "ready",
          pendingApproval: null,
          lastError: null,
          sessionControls: {
            primaryMode: "build",
            goal: { enabled: false, objective: null },
            loop: { enabled: false, prompt: null, limitLabel: null },
            approvalPolicy: "approval",
            activePlanFilePath: null,
          },
        }),
        getComposerCatalog,
        getRecentProjects: vi.fn().mockResolvedValue([]),
        getUiPreferences: vi.fn().mockResolvedValue({
          ok: true,
          locale: "en-US",
          lastView: "chat",
          composerApprovalPolicy: "yolo",
        }),
        subscribeRuntimeEvents: vi.fn(() => () => {}),
        subscribeActiveHandleChanged: vi.fn(() => () => {}),
        getModelDirectory: vi.fn().mockResolvedValue({
          ok: true,
          providers: [],
          activeModelRef: null,
          routing: { assignments: {} },
          isConfigured: false,
        }),
        listProjectSessions: vi.fn().mockResolvedValue({ ok: true, sessions: [] }),
        getCurrentGitBranch: vi.fn().mockResolvedValue({
          ok: true,
          branchName: "main",
          isDetached: false,
          commitSha: "abc123",
        }),
        getProjectGitDiff: vi.fn().mockResolvedValue({
          ok: true,
          diff: { files: [], stagedFiles: [], workingDirectory: "/tmp/project-a" },
        }),
      },
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = ReactDOM.createRoot(container);

    await act(async () => {
      root.render(<ChatPage />);
    });

    // Mount no longer fires getComposerCatalog (sidecar not ready → would always fail).
    // Catalog refresh now happens via session-opened events or useReopenProject.
    expect(getComposerCatalog).not.toHaveBeenCalled();
    // Hydrated composerApprovalPolicy comes from getUiPreferences, not getAppStatus.
    expect(useUiPreferencesStore.getState().composerApprovalPolicy).toBe("yolo");

    act(() => root.unmount());
    container.remove();
  });

  it("does NOT trigger plan-awaiting-approval on streaming→ready transition in plan mode (e.g. user abort, compression complete)", async () => {
    let runtimeListener:
      | ((envelope: {
          projectId: string;
          agentId: string;
          sessionId: string | null;
          event: { type: string; runtimeState?: string };
        }) => void)
      | null = null;

    Object.defineProperty(window, "codeWave", {
      configurable: true,
      value: {
        getAppStatus: vi.fn().mockResolvedValue({
          projectId: "project-a",
          activeProjectPath: "/tmp/project-a",
          currentAgentId: "default",
          currentSessionId: null,
          lastSessionFile: null,
          restoreTargetSessionFile: null,
          runtimeState: "streaming",
          appPhase: "streaming",
          pendingApproval: null,
          lastError: null,
          sessionControls: {
            primaryMode: "plan",
            goal: { enabled: false, objective: null },
            loop: { enabled: false, prompt: null, limitLabel: null },
            approvalPolicy: "approval",
            activePlanFilePath: null,
          },
        }),
        getComposerCatalog: vi.fn().mockResolvedValue({ ok: true, slashCommands: [], roleAgents: [], sessionControls: { primaryMode: "plan", goal: { enabled: false, objective: null }, loop: { enabled: false, prompt: null, limitLabel: null }, approvalPolicy: "approval", activePlanFilePath: null } }),
        getRecentProjects: vi.fn().mockResolvedValue([]),
        getUiPreferences: vi.fn().mockResolvedValue({ ok: true, locale: "en-US", lastView: "chat", composerApprovalPolicy: "approval" }),
        subscribeRuntimeEvents: vi.fn((cb: (envelope: unknown) => void) => {
          runtimeListener = cb as typeof runtimeListener;
          return () => {};
        }),
        subscribeActiveHandleChanged: vi.fn(() => () => {}),
        getModelDirectory: vi.fn().mockResolvedValue({ ok: true, providers: [], activeModelRef: null, routing: { assignments: {} }, isConfigured: false }),
        listProjectSessions: vi.fn().mockResolvedValue({ ok: true, sessions: [] }),
        getCurrentGitBranch: vi.fn().mockResolvedValue({ ok: true, branchName: "main", isDetached: false, commitSha: "abc123" }),
        getProjectGitDiff: vi.fn().mockResolvedValue({
          ok: true,
          diff: { files: [], stagedFiles: [], workingDirectory: "/tmp/project-a" },
        }),
      },
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = ReactDOM.createRoot(container);

    await act(async () => {
      root.render(<ChatPage />);
    });

    expect(useChatStore.getState().planAwaitingApproval).toBe(false);

    await act(async () => {
      runtimeListener?.({
        projectId: "project-a",
        agentId: "default",
        sessionId: "session-1",
        event: { type: "status", runtimeState: "ready" },
      });
    });

    expect(useChatStore.getState().planAwaitingApproval).toBe(false);

    act(() => root.unmount());
    container.remove();
  });

  it("sets planAwaitingApproval and activePlanFilePath on plan-approval-requested event", async () => {
    useChatStore.setState({ planAwaitingApproval: false });
    let runtimeListener:
      | ((envelope: {
          handle: string;
          runtimeInstanceId: string;
          generation: number;
          eventSeq: number;
          projectId: string;
          agentId: string;
          sessionId: string | null;
          event: { type: string; planFilePath?: string; title?: string };
        }) => void)
      | null = null;

    Object.defineProperty(window, "codeWave", {
      configurable: true,
      value: {
        getAppStatus: vi.fn().mockResolvedValue({
          projectId: "project-a",
          activeProjectPath: "/tmp/project-a",
          currentAgentId: "default",
          currentSessionId: null,
          lastSessionFile: null,
          restoreTargetSessionFile: null,
          runtimeState: "streaming",
          appPhase: "streaming",
          pendingApproval: null,
          lastError: null,
          sessionControls: {
            primaryMode: "plan",
            goal: { enabled: false, objective: null },
            loop: { enabled: false, prompt: null, limitLabel: null },
            approvalPolicy: "approval",
            activePlanFilePath: null,
          },
        }),
        getComposerCatalog: vi.fn().mockResolvedValue({ ok: true, slashCommands: [], roleAgents: [], sessionControls: { primaryMode: "plan", goal: { enabled: false, objective: null }, loop: { enabled: false, prompt: null, limitLabel: null }, approvalPolicy: "approval", activePlanFilePath: null } }),
        getRecentProjects: vi.fn().mockResolvedValue([]),
        getUiPreferences: vi.fn().mockResolvedValue({ ok: true, locale: "en-US", lastView: "chat", composerApprovalPolicy: "approval" }),
        subscribeRuntimeEvents: vi.fn((cb: (envelope: unknown) => void) => {
          runtimeListener = cb as typeof runtimeListener;
          return () => {};
        }),
        subscribeActiveHandleChanged: vi.fn(() => () => {}),
        getModelDirectory: vi.fn().mockResolvedValue({ ok: true, providers: [], activeModelRef: null, routing: { assignments: {} }, isConfigured: false }),
        listProjectSessions: vi.fn().mockResolvedValue({ ok: true, sessions: [] }),
        getCurrentGitBranch: vi.fn().mockResolvedValue({ ok: true, branchName: "main", isDetached: false, commitSha: "abc123" }),
        getProjectGitDiff: vi.fn().mockResolvedValue({
          ok: true,
          diff: { files: [], stagedFiles: [], workingDirectory: "/tmp/project-a" },
        }),
      },
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = ReactDOM.createRoot(container);

    await act(async () => {
      root.render(<ChatPage />);
    });

    expect(useChatStore.getState().planAwaitingApproval).toBe(false);

    await act(async () => {
      useChatStore.setState({ activeSessionHandle: "test-handle" });
      runtimeListener?.({
        handle: "test-handle",
        runtimeInstanceId: "test-instance",
        generation: 0,
        eventSeq: 0,
        projectId: "project-a",
        agentId: "default",
        sessionId: "session-1",
        event: {
          type: "plan-approval-requested",
          planFilePath: "local://my-feature-plan.md",
          title: "my-feature",
        },
      });
    });

    expect(useChatStore.getState().planAwaitingApproval).toBe(true);
    expect(useChatStore.getState().sessionControls.activePlanFilePath).toBe(
      "local://my-feature-plan.md",
    );

    act(() => root.unmount());
    container.remove();
  });

  it("keeps background events in their project session while another project is active", async () => {
    let runtimeListener:
      | ((envelope: {
          handle: string;
          runtimeInstanceId: string;
          generation: number;
          eventSeq: number;
          projectId: string;
          agentId: string;
          sessionId: string | null;
          event: { type: string; delta?: string };
        }) => void)
      | null = null;

    useChatStore.setState({
      sessionsById: {},
      activeSessionHandle: null,
      projectId: "project-b",
      projectPath: "/tmp/project-b",
      currentSessionId: "session-b",
      runtimeState: "ready",
      appPhase: "ready",
      timeline: [],
      messages: [],
    });
    useChatStore.getState().registerSession("handle-a", {
      projectId: "project-a",
      projectPath: "/tmp/project-a",
      currentSessionId: "session-a",
    });
    useChatStore.getState().applyRuntimeEventToSession(
      "handle-a",
      { type: "user-message", text: "old question" },
      { currentSessionId: "session-a" },
    );
    useChatStore.getState().applyRuntimeEventToSession(
      "handle-a",
      { type: "text-delta", delta: "old answer" },
      { currentSessionId: "session-a" },
    );
    useChatStore.getState().registerSession("handle-b", {
      projectId: "project-b",
      projectPath: "/tmp/project-b",
      currentSessionId: "session-b",
      runtimeState: "ready",
      appPhase: "ready",
    });
    useChatStore.getState().setActiveSession("handle-b");

    Object.defineProperty(window, "codeWave", {
      configurable: true,
      value: {
        getAppStatus: vi.fn().mockResolvedValue({
          projectId: "project-b",
          activeProjectPath: "/tmp/project-b",
          currentAgentId: "default",
          currentSessionId: "session-b",
          lastSessionFile: null,
          restoreTargetSessionFile: null,
          runtimeState: "ready",
          appPhase: "ready",
          pendingApproval: null,
          lastError: null,
          sessionControls: {
            primaryMode: "build",
            goal: { enabled: false, objective: null },
            loop: { enabled: false, prompt: null, limitLabel: null },
            approvalPolicy: "approval",
            activePlanFilePath: null,
          },
        }),
        getRecentProjects: vi.fn().mockResolvedValue([]),
        getUiPreferences: vi.fn().mockResolvedValue({
          ok: true,
          locale: "en-US",
          lastView: "chat",
          composerApprovalPolicy: "approval",
        }),
        subscribeRuntimeEvents: vi.fn((cb: (envelope: unknown) => void) => {
          runtimeListener = cb as typeof runtimeListener;
          return () => {};
        }),
        subscribeActiveHandleChanged: vi.fn(() => () => {}),
        getModelDirectory: vi.fn().mockResolvedValue({
          ok: true,
          providers: [],
          activeModelRef: null,
          routing: { assignments: {} },
          isConfigured: false,
        }),
        listProjectSessions: vi.fn().mockResolvedValue({ ok: true, sessions: [] }),
        getCurrentGitBranch: vi.fn().mockResolvedValue({
          ok: true,
          branchName: "main",
          isDetached: false,
          commitSha: "abc123",
        }),
        getProjectGitDiff: vi.fn().mockResolvedValue({
          ok: true,
          diff: { files: [], stagedFiles: [], workingDirectory: "/tmp/project-b" },
        }),
      },
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = ReactDOM.createRoot(container);

    await act(async () => {
      root.render(<ChatPage />);
    });

    await act(async () => {
      runtimeListener?.({
        handle: "handle-a",
        runtimeInstanceId: "runtime-a",
        generation: 0,
        eventSeq: 1,
        projectId: "project-a",
        agentId: "default",
        sessionId: "session-a",
        event: { type: "text-delta", delta: "background answer" },
      });
    });

    expect(useChatStore.getState().messages).toEqual([]);
    const backgroundTexts = useChatStore
      .getState()
      .sessionsById["handle-a"]
      .messages.map((message) => message.text);
    expect(
      backgroundTexts.some(
        (text) => text.includes("old answer") && text.includes("background answer"),
      ),
    ).toBe(true);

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

    act(() => root.unmount());
    container.remove();
  });
});

describe("ChatPage layout", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);

    useUiPreferencesStore.setState({
      locale: "zh-CN",
      view: "chat",
      lastProjectId: undefined,
    });
    // Reset stores that leak between top-level describe blocks
    useInspectorStore.getState().resetForProject(null);

    Object.defineProperty(window, "codeWave", {
      configurable: true,
      writable: true,
      value: {
        getAppStatus: vi.fn().mockResolvedValue({
          projectId: null,
          activeProjectPath: null,
          currentAgentId: "default",
          currentSessionId: null,
          runtimeState: "idle",
          appPhase: "ready",
          pendingApproval: null,
          lastError: null,
          restoreTargetSessionFile: null,
          sessionControls: {
            primaryMode: "build",
            goal: { enabled: false, objective: null },
            loop: { enabled: false, prompt: null, limitLabel: null },
            approvalPolicy: "approval",
            activePlanFilePath: null,
          },
        }),
        getRecentProjects: vi.fn().mockResolvedValue([]),
        getUiPreferences: vi.fn().mockResolvedValue({
          ok: true,
          locale: "zh-CN",
          lastView: "chat",
          lastProjectId: undefined,
        }),
        subscribeRuntimeEvents: vi.fn().mockReturnValue(() => {}),
        subscribeActiveHandleChanged: vi.fn(() => () => {}),
        listProjectSessions: vi.fn().mockResolvedValue({ ok: true, sessions: [] }),
        getModelDirectory: vi.fn().mockResolvedValue({
          ok: true,
          isConfigured: false,
          providers: [],
          activeModelRef: null,
          routing: { assignments: {} },
        }),
        getCurrentGitBranch: vi.fn().mockResolvedValue({
          ok: true,
          branchName: "main",
          isDetached: false,
          commitSha: "abc123",
        }),
        getProjectGitDiff: vi.fn().mockResolvedValue({
          ok: true,
          diff: { files: [], stagedFiles: [], workingDirectory: "/tmp/project-a" },
        }),
      },
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  it("renders welcome layout when timeline is empty", async () => {
    seedChatState({ timeline: [] });

    await act(async () => {
      root.render(<ChatPage />);
    });

    // Allow promise chains from useEffect to settle
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(container.querySelector(".welcome-stage")).not.toBeNull();
    expect(container.querySelector(".chat-stage-body")).toBeNull();
  });

  it("renders standard layout when timeline has messages", async () => {
    seedChatState({
      timeline: [
        {
          kind: "message" as const,
          id: "msg-1",
          role: "user",
          text: "hello",
          isStreaming: false,
        },
      ],
    });

    await act(async () => {
      root.render(<ChatPage />);
    });

    // Allow promise chains from useEffect to settle
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    expect(container.querySelector(".chat-stage-body")).not.toBeNull();
    expect(container.querySelector(".message.user .bubble")).not.toBeNull();
    expect(container.querySelector(".speaker-icon, .speaker-name")).toBeNull();
  });

  it("renders EnvironmentPanel when inspector is closed and RightInspector when open", async () => {
    seedChatState({
      timeline: [
        {
          kind: "message" as const,
          id: "msg-1",
          role: "user",
          text: "hello",
          isStreaming: false,
        },
      ],
    });

    await act(async () => {
      root.render(<ChatPage />);
    });

    // Allow promise chains from useEffect to settle
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    // Inspector closed by default → EnvironmentPanel should be visible, RightInspector hidden
    expect(container.querySelector("[aria-label='Environment panel']")).not.toBeNull();
    expect(container.querySelector("[aria-label='Inspector panel']")?.getAttribute("aria-hidden")).toBe("true");

    const toggle = container.querySelector<HTMLButtonElement>(
      ".app-actions button[aria-pressed]",
    );
    expect(toggle).not.toBeNull();
    await act(async () => {
      toggle?.click();
    });
    expect(toggle?.getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector("[aria-label='Inspector panel']")?.getAttribute("aria-hidden")).toBe("false");
    expect(container.querySelector("[aria-label='Environment panel']")).toBeNull();
    await act(async () => { toggle?.click(); });
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector("#project-inspector")?.getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelector("[aria-label='Environment panel']")).not.toBeNull();
  });
});

function seedChatState({ timeline }: { timeline: Array<{ kind: "message"; id: string; role: "user" | "assistant"; text: string; isStreaming: boolean }> }) {
  useChatStore.setState({
    projectId: null,
    projectPath: null,
    currentAgentId: "default",
    currentSessionId: null,
    runtimeState: "ready",
    appPhase: "ready",
    lastError: null,
    pendingApproval: null,
    recentProjects: [],
    restoreTargetSessionFile: null,
    activeModelLabel: null,
    modelDirectoryConfigured: false,
    suggestedPromptKeys: ["inspect", "nextStep", "reviewBranch"],
    timeline,
    messages: [],
    selectedThinkingLevel: "medium",
  });
}
