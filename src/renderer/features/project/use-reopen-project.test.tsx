// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useChatStore } from "@renderer/features/chat/chat-store";
import { useReopenProject } from "./use-reopen-project";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

function Probe({ onValue }: { onValue: (value: ReturnType<typeof useReopenProject>) => void }) {
  const value = useReopenProject();
  onValue(value);
  return null;
}

describe("useReopenProject", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;
  let captured: ReturnType<typeof useReopenProject>[];

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);
    captured = [];

    useChatStore.setState({
      projectId: "project-a",
      projectPath: "/tmp/project-a",
      currentAgentId: "default",
      currentSessionId: "session-0",
      runtimeState: "ready",
      appPhase: "ready",
      lastError: null,
      pendingApproval: null,
      recentProjects: [],
      restoreTargetSessionFile: null,
      activeModelLabel: "provider/model",
      modelDirectoryConfigured: true,
      suggestedPromptKeys: ["inspect", "nextStep", "reviewBranch"],
      messages: [],
      timeline: [],
      selectedThinkingLevel: "medium",
      sessionList: [],
      sessionListExpanded: false,
      sessionListLoading: false,
      sessionListError: null,
      restoringSessionFile: null,
      restoreSessionError: null,
    });

    Object.defineProperty(window, "codeWave", {
      configurable: true,
      value: {},
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  it("returns a stable callback identity across renders", () => {
    act(() => {
      root.render(<Probe onValue={(value) => captured.push(value)} />);
    });

    expect(captured.length).toBeGreaterThan(0);
    const first = captured.at(-1)!;

    act(() => {
      useChatStore.setState({ projectPath: "/tmp/project-b" });
    });

    act(() => {
      useChatStore.setState({ sessionListLoading: true });
    });

    const after = captured.at(-1)!;
    expect(after).toBe(first);
  });

  it("returns a stable callback identity when unrelated ui-preferences state changes", () => {
    act(() => {
      root.render(<Probe onValue={(value) => captured.push(value)} />);
    });

    const first = captured.at(-1)!;

    act(() => {
      useChatStore.setState({ runtimeState: "streaming" });
    });

    expect(captured.at(-1)!).toBe(first);
  });

  it("does not propagate restoreTargetSessionFile from getAppStatus when reopening a project", async () => {
    useChatStore.setState({ restoreTargetSessionFile: null });

    act(() => {
      root.render(<Probe onValue={(value) => captured.push(value)} />);
    });

    const reopenProject = captured.at(-1)!;

    const api = window.codeWave as any;
    api.openRecentProject = vi.fn().mockResolvedValue({ ok: true });
    api.getAppStatus = vi.fn().mockResolvedValue({
      restoreTargetSessionFile: "/some/path.jsonl",
    });
    api.getModelDirectory = vi.fn().mockResolvedValue({
      ok: true,
      isConfigured: true,
      activeModelRef: null,
      providers: [],
      routing: { assignments: {} },
    });
    api.initializeRuntime = vi.fn().mockResolvedValue({ ok: true });
    api.listProjectSessions = vi.fn().mockResolvedValue({
      ok: true,
      sessions: [],
    });
    api.getRecentProjects = vi.fn().mockResolvedValue([]);
    api.getComposerCatalog = vi
      .fn()
      .mockResolvedValue({ ok: true, slashCommands: [], roleAgents: [], sessionControls: [] });

    await act(async () => {
      await reopenProject("/tmp/test-project", "test-project-id");
    });

    // The store must NOT have picked up the restore target from the IPC
    expect(useChatStore.getState().restoreTargetSessionFile).toBeNull();
  });

  it("calls setActiveRuntime with targetHandle and projects status to store", async () => {
    act(() => {
      root.render(<Probe onValue={(value) => captured.push(value)} />);
    });
    const reopenProject = captured.at(-1)!;

    const api = window.codeWave as any;
    api.openRecentProject = vi.fn().mockResolvedValue({ ok: true });
    api.getModelDirectory = vi.fn().mockResolvedValue({
      ok: true,
      isConfigured: true,
      activeModelRef: null,
      providers: [],
      routing: { assignments: {} },
    });
    api.initializeRuntime = vi.fn().mockResolvedValue({ ok: true });
    api.listProjectSessions = vi.fn().mockResolvedValue({ ok: true, sessions: [] });
    api.getRecentProjects = vi.fn().mockResolvedValue([]);
    api.getComposerCatalog = vi.fn().mockResolvedValue({ ok: true, slashCommands: [], roleAgents: [], sessionControls: [] });
    api.setActiveRuntime = vi.fn().mockResolvedValueOnce({ ok: true });
    api.listRuntimeStatuses = vi.fn().mockResolvedValue([{
      handle: "target-handle",
      runtimeState: "ready",
      appPhase: "ready",
      lifecycle: "ready",
      projectId: "test-project",
      sessionId: "session-1",
      sessionFile: null,
      sessionTitle: "Test Session",
      workspaceMode: "shared-write",
      isolationMetadata: null,
    }]);

    await act(async () => {
      await reopenProject("/test", "test-project", "target-handle");
    });

    expect(api.setActiveRuntime).toHaveBeenCalledWith("target-handle");
    expect(api.listRuntimeStatuses).toHaveBeenCalled();
    expect(useChatStore.getState().activeSessionHandle).toBe("target-handle");
  });

  it("does not call setActiveRuntime when targetHandle is omitted", async () => {
    act(() => {
      root.render(<Probe onValue={(value) => captured.push(value)} />);
    });
    const reopenProject = captured.at(-1)!;

    const api = window.codeWave as any;
    api.openRecentProject = vi.fn().mockResolvedValue({ ok: true });
    api.getModelDirectory = vi.fn().mockResolvedValue({
      ok: true,
      isConfigured: true,
      activeModelRef: null,
      providers: [],
      routing: { assignments: {} },
    });
    api.initializeRuntime = vi.fn().mockResolvedValue({ ok: true });
    api.listProjectSessions = vi.fn().mockResolvedValue({ ok: true, sessions: [] });
    api.getRecentProjects = vi.fn().mockResolvedValue([]);
    api.getComposerCatalog = vi.fn().mockResolvedValue({ ok: true, slashCommands: [], roleAgents: [], sessionControls: [] });
    api.setActiveRuntime = vi.fn().mockResolvedValue({ ok: true });

    await act(async () => {
      await reopenProject("/test", "test-project");
    });

    expect(api.setActiveRuntime).not.toHaveBeenCalled();
  });
});

