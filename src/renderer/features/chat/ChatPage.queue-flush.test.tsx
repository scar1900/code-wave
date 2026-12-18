// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RuntimeEventEnvelope } from "@shared/contracts/ipc";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";
import { useChatStore } from "./chat-store";
import { ChatPage } from "./ChatPage";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

describe("ChatPage queue flush", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;
  let runtimeListener: ((envelope: RuntimeEventEnvelope) => void) | null;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);
    runtimeListener = null;
    const sendMessage = vi.fn().mockResolvedValue({ ok: true });

    useUiPreferencesStore.setState({
      locale: "en-US",
      view: "chat",
      lastProjectId: undefined,
    });

    useChatStore.getState().resetMessages();
    useChatStore.setState({
      projectId: "project-a",
      projectPath: "/tmp/project-a",
      currentAgentId: "default",
      currentSessionId: "session-a",
      activeSessionHandle: "test-handle",
      runtimeState: "streaming",
      appPhase: "streaming",
      planAwaitingApproval: false,
      isCompressing: false,
      queuedMessages: [
        { id: "queued-1", text: "Queued message", createdAt: 1 },
      ],
      sessionControls: {
        primaryMode: "build",
        goal: { enabled: false, objective: null },
        loop: { enabled: false, prompt: null, limitLabel: null },
        approvalPolicy: "approval",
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
          currentSessionId: "session-a",
          lastSessionFile: null,
          restoreTargetSessionFile: null,
          runtimeState: "streaming",
          appPhase: "streaming",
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
          lastProjectId: undefined,
          composerApprovalPolicy: "approval",
        }),
        subscribeRuntimeEvents: vi.fn((callback: (envelope: RuntimeEventEnvelope) => void) => {
          runtimeListener = callback;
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
          diff: { files: [], stagedFiles: [], workingDirectory: "/tmp/project-a" },
        }),
        sendMessage,
      },
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  it("keeps queued messages when ready arrives during compression", async () => {
    useChatStore.setState({ isCompressing: true });

    await act(async () => {
      root.render(<ChatPage />);
    });

    await act(async () => {
      runtimeListener?.({
        projectId: "project-a",
        agentId: "default",
        sessionId: "session-a",
        event: { type: "status", runtimeState: "ready" },
      } as RuntimeEventEnvelope);
    });

    expect(useChatStore.getState().queuedMessages).toHaveLength(1);
    expect(window.codeWave.sendMessage).not.toHaveBeenCalled();
  });

  it("flushes queued messages when ready arrives outside compression", async () => {
    const images = [{ type: "image" as const, data: "YWJj", mimeType: "image/png" }];
    const store = useChatStore.getState();
    store.clearQueuedMessages();
    store.enqueueMessage("before", images);
    store.updateQueuedMessage(useChatStore.getState().queuedMessages[0].id, "edited");
    await act(async () => {
      root.render(<ChatPage />);
    });

    await act(async () => {
      runtimeListener?.({
        handle: "test-handle",
        runtimeInstanceId: "test-instance",
        generation: 0,
        eventSeq: 0,
        projectId: "project-a",
        agentId: "default",
        sessionId: "session-a",
        event: { type: "status", runtimeState: "ready" },
      } as RuntimeEventEnvelope);
    });

    expect(useChatStore.getState().queuedMessages).toHaveLength(0);
    expect(window.codeWave.sendMessage).toHaveBeenCalledTimes(1);
    expect(window.codeWave.sendMessage).toHaveBeenCalledWith("test-handle", expect.objectContaining({ input: "edited", images }));
  });
});
