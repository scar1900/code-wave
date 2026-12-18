// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";
import { useChatStore } from "./chat-store";
import { ChatPage } from "./ChatPage";

describe("new session flow", () => {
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
      },
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  it("full flow: welcome → message → standard layout", async () => {
    seedChatState({ timeline: [] });

    await act(async () => {
      root.render(<ChatPage />);
    });

    // Allow promise chains from useEffect to settle
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });

    // Verify welcome layout (no chat-stage-body in welcome mode)
    expect(container.querySelector(".chat-stage-body")).toBeNull();

    // Simulate adding a message
    await act(async () => {
      useChatStore.setState({
        timeline: [
          {
            kind: "message" as const,
            id: "msg-1",
            role: "user" as const,
            text: "hello",
            isStreaming: false,
          },
        ],
      });
    });

    // Verify standard layout
    expect(container.querySelector(".chat-stage-body")).not.toBeNull();
  });

  it("beginNewSessionTransition returns to welcome layout", async () => {
    seedChatState({
      timeline: [
        {
          kind: "message" as const,
          id: "msg-1",
          role: "user" as const,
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

    // Verify standard layout
    expect(container.querySelector(".chat-stage-body")).not.toBeNull();

    // Call beginNewSessionTransition
    await act(async () => {
      useChatStore.getState().beginNewSessionTransition();
    });

    // Verify welcome layout returns
    expect(container.querySelector(".chat-stage-body")).toBeNull();
  });

  it("manual restore path unaffected", async () => {
    seedChatState({ timeline: [] });

    // Simulate beginning a session restore
    await act(async () => {
      useChatStore.getState().beginSessionRestore("/some/session.jsonl");
    });

    expect(useChatStore.getState().restoringSessionFile).toBe("/some/session.jsonl");

    // Simulate completing the restore
    await act(async () => {
      useChatStore.getState().completeSessionRestore();
    });

    expect(useChatStore.getState().restoringSessionFile).toBeNull();
  });
});

function seedChatState({
  timeline,
}: {
  timeline: Array<{
    kind: "message";
    id: string;
    role: "user" | "assistant";
    text: string;
    isStreaming: boolean;
  }>;
}) {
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
