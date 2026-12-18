// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PendingIsolationRecord } from "@shared/contracts/ipc";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";
import { useChatStore } from "@renderer/features/chat/chat-store";
import { createInitialEnvironmentPanelState } from "@renderer/features/environment/environment-panel-state";
import { useAttentionSessionsStore } from "./attention-sessions-store";
import { ProjectRail } from "./ProjectRail";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

describe("ProjectRail sessions", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);
    useUiPreferencesStore.setState({ locale: "en-US", view: "chat", lastProjectId: undefined });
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
      timeline: [{ kind: "message", id: "msg-0", role: "user", text: "hello", isStreaming: false }],
      selectedThinkingLevel: "medium",
      sessionList: Array.from({ length: 12 }, (_, index) => ({
        sessionId: `session-${index}`,
        sessionFile: `/tmp/project-a/session-${index}.jsonl`,
        updatedAt: `2026-07-02T${String(12 - index).padStart(2, "0")}:00:00.000Z`,
        createdAt: `2026-07-02T${String(10 - index).padStart(2, "0")}:00:00.000Z`,
        title: `Session ${index}`,
        titleSource: "first-user-message",
        isCurrent: index === 0,
      })),
      sessionListExpanded: false,
      sessionListLoading: false,
      sessionListError: null,
      restoringSessionFile: null,
      restoreSessionError: null,
      environmentPanel: createInitialEnvironmentPanelState(),
      runtimeStatuses: {},
      sessionsById: {},
      activeSessionHandle: null,
    });
    useAttentionSessionsStore.setState({ bySessionId: {} });
    Object.defineProperty(window, "codeWave", {
      configurable: true,
      value: {
        startNewSession: vi.fn().mockResolvedValue({ ok: true }),
        startNewSessionWithMode: vi.fn().mockResolvedValue({ ok: true }),
        restoreProjectSession: vi.fn().mockResolvedValue({ ok: true, sessionFile: "/tmp/project-a/session-1.jsonl" }),
        setActiveRuntime: vi.fn().mockResolvedValue({ ok: true }),
        listRuntimeStatuses: vi.fn().mockResolvedValue([]),
        listProjectSessions: vi.fn().mockResolvedValue({ ok: true, sessions: [] }),
        readSessionTranscript: vi.fn().mockResolvedValue({
          ok: true,
          messages: [],
        }),
        readSessionTranscriptEvents: vi.fn().mockResolvedValue({
          ok: true,
          events: [
            {
              projectId: "project-a",
              agentId: "default",
              sessionId: "session-1",
              event: { type: "text-delta", delta: "hello" },
            },
          ],
        }),
        renameSession: vi.fn().mockResolvedValue({ ok: true }),
        injectSession: vi.fn().mockResolvedValue({
          ok: true,
          summary: "injected summary",
          sessionTitle: "Session 1",
        }),
        listPendingIsolationRecords: vi.fn().mockResolvedValue({ ok: true, records: [] }),
        mergeIsolationRecords: vi.fn().mockResolvedValue({ ok: true, merged: [], state: "merged" as const }),
        getModelDirectory: vi.fn().mockResolvedValue({
          ok: true,
          providers: [],
          activeModelRef: null,
          routing: { assignments: {} },
          isConfigured: false,
        }),
      },
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  function sessionButton(title: string): HTMLButtonElement {
    const button = Array.from(
      container.querySelectorAll<HTMLButtonElement>(".session-item"),
    ).find((item) => item.textContent?.includes(title));
    if (!button) throw new Error(`session button not found: ${title}`);
    return button;
  }

  async function openContextMenu(button: HTMLButtonElement, coords = { x: 120, y: 120 }) {
    await act(async () => {
      button.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: coords.x,
          clientY: coords.y,
        }),
      );
    });
  }

  function getMenu(): HTMLElement {
    const menu = document.querySelector<HTMLElement>('[role="menu"]');
    if (!menu) throw new Error("context menu not found");
    return menu;
  }

  function menuItems(): HTMLButtonElement[] {
    return Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
  }

  function getDialog(): HTMLElement {
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    if (!dialog) throw new Error("dialog not found");
    return dialog;
  }

  function dialogButton(text: string): HTMLButtonElement {
    const button = Array.from(getDialog().querySelectorAll("button")).find(
      (item) => item.textContent === text,
    );
    if (!button) throw new Error(`dialog button not found: ${text}`);
    return button;
  }

  function setControlValue(control: HTMLInputElement | HTMLTextAreaElement, value: string) {
    const prototype =
      control instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(control, value);
    control.dispatchEvent(new Event("input", { bubbles: true }));
  }

  async function pressKey(target: Element, key: string) {
    await act(async () => {
      target.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
      );
    });
  }

  async function clickElement(element: Element) {
    await act(async () => {
      element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
  }

  function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((resolvePromise, rejectPromise) => {
      resolve = resolvePromise;
      reject = rejectPromise;
    });
    return { promise, resolve, reject };
  }

  it("shows the newest ten sessions by default and expands inline", async () => {
    await act(async () => {
      root.render(<ProjectRail />);
    });

    expect(container.textContent).toContain("Sessions");
    expect(container.textContent).toContain("Session 0");
    expect(container.textContent).toContain("Session 9");
    expect(container.textContent).not.toContain("Session 10");

    const more = Array.from(container.querySelectorAll("button")).find((button) => button.textContent === "More");
    await act(async () => {
      more?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container.textContent).toContain("Session 10");
    expect(container.textContent).toContain("Show less");
  });

  it("highlights the current session", async () => {
    await act(async () => {
      root.render(<ProjectRail />);
    });

    const current = container.querySelector(".session-item.active") as HTMLButtonElement;
    expect(current.textContent).toContain("Session 0");
  });

  it("does not highlight any session when the timeline is empty (new session state)", async () => {
    useChatStore.setState({
      timeline: [],
    });

    await act(async () => {
      root.render(<ProjectRail />);
    });

    const current = container.querySelector(".session-item.active");
    expect(current).toBeNull();
  });

  it("restores the clicked session file", async () => {
    await act(async () => {
      root.render(<ProjectRail />);
    });

    const target = Array.from(container.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Session 1"),
    );
    await act(async () => {
      target?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(window.codeWave.restoreProjectSession).toHaveBeenCalledWith({
      projectPath: "/tmp/project-a",
      projectId: "project-a",
      sessionFile: "/tmp/project-a/session-1.jsonl",
    });
    expect(window.codeWave.readSessionTranscriptEvents).toHaveBeenCalledWith({
      sessionFile: "/tmp/project-a/session-1.jsonl",
    });
    expect(useChatStore.getState().messages).toHaveLength(1);
    expect(useChatStore.getState().messages[0]).toMatchObject({
      role: "assistant",
      text: "hello",
    });
    expect(useChatStore.getState().appPhase).toBe("ready");
  });
  it("focuses a running session instead of restoring it", async () => {
    const runningStatus = {
      handle: "runtime-1",
      runtimeState: "streaming" as const,
      appPhase: "streaming" as const,
      lifecycle: "streaming" as const,
      projectId: "project-a",
      sessionId: "session-1",
      sessionFile: null,
      sessionTitle: null,
      workspaceMode: "shared-write" as const,
      isolationMetadata: null,
      modelOverrides: { build: null, plan: null },
    };
    useChatStore.getState().registerSession("runtime-1", {
      projectId: "project-a",
      projectPath: "/tmp/project-a",
      currentSessionId: "session-1",
      runtimeState: "streaming",
      appPhase: "streaming",
    });
    useChatStore.getState().setRuntimeStatuses([runningStatus]);
    vi.mocked(window.codeWave.listRuntimeStatuses).mockResolvedValue([runningStatus]);

    await act(async () => {
      root.render(<ProjectRail />);
    });
    await clickElement(sessionButton("Session 1"));

    expect(window.codeWave.setActiveRuntime).toHaveBeenCalledWith("runtime-1");
    expect(window.codeWave.restoreProjectSession).not.toHaveBeenCalled();
    expect(useChatStore.getState().activeSessionHandle).toBe("runtime-1");
  });

  it("uses the latest runtime status after focusing a session", async () => {
    const staleStatus = {
      handle: "runtime-1",
      runtimeState: "streaming" as const,
      appPhase: "streaming" as const,
      lifecycle: "streaming" as const,
      projectId: "project-a",
      sessionId: "session-1",
      sessionFile: null,
      sessionTitle: null,
      workspaceMode: "shared-write" as const,
      isolationMetadata: null,
      modelOverrides: { build: null, plan: null },
    };
    const latestStatus = {
      ...staleStatus,
      runtimeState: "retrying" as const,
      appPhase: "retrying" as const,
      lifecycle: "streaming" as const,
    };
    useChatStore.getState().setRuntimeStatuses([staleStatus]);
    vi.mocked(window.codeWave.listRuntimeStatuses)
      .mockResolvedValueOnce([staleStatus]) // Initial poll.
      .mockResolvedValueOnce([latestStatus]); // Refresh after activation.

    await act(async () => {
      root.render(<ProjectRail />);
      await Promise.resolve();
    });
    await clickElement(sessionButton("Session 1"));

    expect(window.codeWave.setActiveRuntime).toHaveBeenCalledWith("runtime-1");
    expect(window.codeWave.restoreProjectSession).not.toHaveBeenCalled();
    expect(useChatStore.getState().runtimeState).toBe("retrying");
    expect(useChatStore.getState().appPhase).toBe("retrying");
  });

  it("focuses a running session via runtimeStatuses when sessionsById is missing the handle (regression: sessionIdToHandle reads sessionsById)", async () => {
    // runtimeStatuses 已将 session-1 标记为运行中，但 sessionsById
    // 尚未同步（缺少该 handle 或 currentSessionId 未设置），
    // 这是 sessionIdToHandle 只从 sessionsById 反查的典型缺口。
    const runningStatus = {
      handle: "runtime-1",
      runtimeState: "streaming" as const,
      appPhase: "streaming" as const,
      lifecycle: "streaming" as const,
      projectId: "project-a",
      sessionId: "session-1",
      sessionFile: null,
      sessionTitle: null,
      workspaceMode: "shared-write" as const,
      isolationMetadata: null,
      modelOverrides: { build: null, plan: null },
    };
    useChatStore.getState().setRuntimeStatuses([runningStatus]);
    vi.mocked(window.codeWave.listRuntimeStatuses).mockResolvedValue([runningStatus]);
    // 故意不 registerSession —— sessionsById 为空，sessionIdToHandle 查不到 handle。

    await act(async () => {
      root.render(<ProjectRail />);
    });
    await clickElement(sessionButton("Session 1"));

    // 修复前：sessionIdToHandle 查不到 handle → focusRunningSession 返回 false →
    // beginSessionRestore → restoreProjectSession。修复后必须只走 live focus。
    expect(window.codeWave.setActiveRuntime).toHaveBeenCalledWith("runtime-1");
    expect(window.codeWave.restoreProjectSession).not.toHaveBeenCalled();
    expect(window.codeWave.readSessionTranscriptEvents).not.toHaveBeenCalled();
    expect(useChatStore.getState().activeSessionHandle).toBe("runtime-1");
    expect(useChatStore.getState().currentSessionId).toBe("session-1");
    expect(useChatStore.getState().runtimeState).toBe("streaming");
    expect(useChatStore.getState().appPhase).toBe("streaming");
  });


  it("moves a finished background session into the stopped list and focuses it on click", async () => {
    const streamingStatus = {
      handle: "runtime-bg",
      runtimeState: "streaming" as const,
      appPhase: "streaming" as const,
      lifecycle: "streaming" as const,
      projectId: "project-a",
      sessionId: "session-1",
      sessionFile: "/tmp/project-a/session-1.jsonl",
      sessionTitle: "Background task",
      workspaceMode: "shared-write" as const,
      isolationMetadata: null,
      modelOverrides: { build: null, plan: null },
    };
    const readyStatus = { ...streamingStatus, runtimeState: "ready" as const, appPhase: "ready" as const, lifecycle: "ready" as const };
    useChatStore.getState().registerSession("runtime-bg", {
      projectId: "project-a",
      projectPath: "/tmp/project-a",
      currentSessionId: "session-1",
      runtimeState: "streaming",
      appPhase: "streaming",
    });
    useChatStore.setState({
      recentProjects: [
        { projectId: "project-a", projectPath: "/tmp/project-a", lastOpenedAt: "2026-07-02T12:00:00.000Z" },
      ],
      runtimeStatuses: { "runtime-bg": streamingStatus },
    });
    vi.mocked(window.codeWave.listRuntimeStatuses).mockResolvedValue([readyStatus]);

    await act(async () => {
      root.render(<ProjectRail />);
    });
    // Flush the initial poll so the diff sees streaming → ready.
    await act(async () => {
      await Promise.resolve();
    });

    const stopped = container.querySelector<HTMLButtonElement>(".recent-session.stopped.completed");
    expect(stopped).not.toBeNull();
    expect(stopped?.textContent).toContain("Completed: ");
    expect(stopped?.textContent).toContain("Background task");
    // A stopped session no longer shows a running spinner.
    expect(container.querySelector(".session-spinner")).toBeNull();

    await clickElement(stopped as HTMLButtonElement);

    expect(useAttentionSessionsStore.getState().bySessionId["session-1"]).toBeUndefined();
    expect(window.codeWave.setActiveRuntime).toHaveBeenCalledWith("runtime-bg");
    expect(useChatStore.getState().activeSessionHandle).toBe("runtime-bg");
    expect(container.querySelector(".recent-session.stopped")).toBeNull();
  });

  it("removes the attention entry when the session is opened from the history list", async () => {
    useChatStore.setState({
      recentProjects: [
        { projectId: "project-a", projectPath: "/tmp/project-a", lastOpenedAt: "2026-07-02T12:00:00.000Z" },
      ],
    });
    useAttentionSessionsStore.setState({
      bySessionId: {
        "session-1": {
          sessionId: "session-1",
          handle: "runtime-gone",
          projectId: "project-a",
          sessionFile: "/tmp/project-a/session-1.jsonl",
          title: "Session 1",
          kind: "failed",
          stoppedAt: 1000,
        },
      },
    });

    await act(async () => {
      root.render(<ProjectRail />);
    });
    expect(container.querySelector(".recent-session.stopped.failed")).not.toBeNull();

    await clickElement(sessionButton("Session 1"));

    expect(useAttentionSessionsStore.getState().bySessionId["session-1"]).toBeUndefined();
    expect(container.querySelector(".recent-session.stopped")).toBeNull();
  });

  it("still completes restore when transcript IPC fails", async () => {
    (window.codeWave.readSessionTranscriptEvents as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false,
      reason: "transcript-unavailable",
    });

    await act(async () => {
      root.render(<ProjectRail />);
    });

    const target = Array.from(container.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Session 1"),
    );
    await act(async () => {
      target?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(useChatStore.getState().appPhase).toBe("ready");
    expect(useChatStore.getState().restoringSessionFile).toBeNull();
  });

  it("reloads sessions after successful new session creation", async () => {
    await act(async () => {
      root.render(<ProjectRail />);
    });

    // Click the "New Chat" button
    const newChatBtn = Array.from(container.querySelectorAll("button")).find((button) =>
      button.textContent === "New Chat",
    );
    expect(newChatBtn).not.toBeNull();

    await act(async () => {
      newChatBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    // Verify startNewSession was called
    expect(window.codeWave.startNewSession).toHaveBeenCalled();
    // Successful new-session creation must leave the UI ready — the bootstrap
    // status:ready event is dropped by ChatPage's handle guard, so the caller
    // sets ready explicitly.
    expect(useChatStore.getState().runtimeState).toBe("ready");
    expect(useChatStore.getState().appPhase).toBe("ready");
    // Verify listProjectSessions was called (reloadSessions)
    expect(window.codeWave.listProjectSessions).toHaveBeenCalled();
  });

  it("shows workspace selection when a sibling session is running", async () => {
    const runningStatus = {
      handle: "runtime-main",
      runtimeState: "streaming" as const,
      appPhase: "streaming" as const,
      lifecycle: "streaming" as const,
      projectId: "project-a",
      sessionId: "session-main",
      sessionFile: null,
      sessionTitle: null,
      workspaceMode: "shared-write" as const,
      isolationMetadata: null,
      modelOverrides: { build: null, plan: null },
    };
    useChatStore.getState().registerSession("runtime-main", {
      projectId: "project-a",
      projectPath: "/tmp/project-a",
      currentSessionId: "session-main",
      runtimeState: "streaming",
      appPhase: "streaming",
    });
    useChatStore.getState().setRuntimeStatuses([runningStatus]);
    vi.mocked(window.codeWave.listRuntimeStatuses).mockResolvedValue([runningStatus]);

    await act(async () => {
      root.render(<ProjectRail />);
    });

    const newChatButton = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent === "New Chat",
    );
    expect(newChatButton).not.toBeNull();
    await clickElement(newChatButton as HTMLButtonElement);

    // Modal should appear
    const dialog = getDialog();
    expect(dialog.textContent).toContain("New Session");
    expect(dialog.textContent).toContain("Use Isolated Workspace");
    expect(dialog.textContent).toContain("Create Read-Only Session");
    
    const cancelBtn = dialogButton("Cancel");
    expect(document.activeElement).toBe(cancelBtn);

    // Cancel: modal closes, no IPC call
    await clickElement(cancelBtn);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(window.codeWave.startNewSessionWithMode).not.toHaveBeenCalled();

    // Escape: modal closes, no IPC call
    await clickElement(newChatButton as HTMLButtonElement);
    await pressKey(document.body, "Escape");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(window.codeWave.startNewSessionWithMode).not.toHaveBeenCalled();

    // Isolated write
    await clickElement(newChatButton as HTMLButtonElement);
    await clickElement(dialogButton("Use Isolated Workspace"));
    expect(window.codeWave.startNewSessionWithMode).toHaveBeenLastCalledWith({
      workspaceMode: "isolated-write",
    });

    // Read-only
    await clickElement(newChatButton as HTMLButtonElement);
    await clickElement(dialogButton("Create Read-Only Session"));
    expect(window.codeWave.startNewSessionWithMode).toHaveBeenLastCalledWith({
      workspaceMode: "read-only",
    });
  });

  it("does not show workspace selection when only another project has a running session", async () => {
    const otherProjectStatus = {
      handle: "runtime-other",
      runtimeState: "streaming" as const,
      appPhase: "streaming" as const,
      lifecycle: "streaming" as const,
      projectId: "project-b",
      sessionId: "session-other",
      sessionFile: null,
      sessionTitle: "Other Project Session",
      workspaceMode: "shared-write" as const,
      isolationMetadata: null,
      modelOverrides: { build: null, plan: null },
    };
    useChatStore.getState().registerSession("runtime-other", {
      projectId: "project-b",
      projectPath: "/tmp/project-b",
      currentSessionId: "session-other",
      runtimeState: "streaming",
      appPhase: "streaming",
    });
    useChatStore.getState().setRuntimeStatuses([otherProjectStatus]);
    vi.mocked(window.codeWave.listRuntimeStatuses).mockResolvedValue([otherProjectStatus]);
    const startNewSession = vi.mocked(window.codeWave.startNewSession);

    await act(async () => {
      root.render(<ProjectRail />);
    });

    const newChatButton = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent === "New Chat",
    );
    expect(newChatButton).not.toBeNull();
    await clickElement(newChatButton as HTMLButtonElement);

    // No workspace selection dialog should appear
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(startNewSession).toHaveBeenCalled();
  });

  it("opens the context menu on right-click without restoring the session", async () => {
    await act(async () => {
      root.render(<ProjectRail />);
    });
    await openContextMenu(sessionButton("Session 1"));

    const items = menuItems();
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toContain("Rename Session");
    expect(items[1].textContent).toContain("Inject into Current Session");
    expect(document.activeElement).toBe(items[0]);
    expect(window.codeWave.restoreProjectSession).not.toHaveBeenCalled();
  });

  it("clamps the context menu inside the viewport", async () => {
    await act(async () => {
      root.render(<ProjectRail />);
    });
    const trigger = sessionButton("Session 1");

    // jsdom reports a zero-sized rect, so the clamp resolves against the raw
    // viewport size minus the 8px gutter.
    await openContextMenu(trigger, { x: 2000, y: 2000 });
    expect(getMenu().style.left).toBe(`${window.innerWidth - 8}px`);
    expect(getMenu().style.top).toBe(`${window.innerHeight - 8}px`);

    await pressKey(getMenu(), "Escape");
    expect(document.querySelector('[role="menu"]')).toBeNull();

    await openContextMenu(trigger, { x: 0, y: 0 });
    expect(getMenu().style.left).toBe("8px");
    expect(getMenu().style.top).toBe("8px");
  });

  it("shows only the rename action for the current session", async () => {
    await act(async () => {
      root.render(<ProjectRail />);
    });
    await openContextMenu(sessionButton("Session 0"));

    const items = menuItems();
    expect(items).toHaveLength(1);
    expect(items[0].textContent).toContain("Rename Session");
  });

  it("shows only the rename action for an already injected session", async () => {
    useChatStore.getState().addInjectedSession({
      id: "injected-1",
      sessionFile: "/tmp/project-a/session-2.jsonl",
      sessionTitle: "Session 2",
      focus: null,
      summary: "summary",
      injectedAt: Date.now(),
      status: "injected",
    });
    await act(async () => {
      root.render(<ProjectRail />);
    });
    await openContextMenu(sessionButton("Session 2"));

    const items = menuItems();
    expect(items).toHaveLength(1);
    expect(items[0].textContent).toContain("Rename Session");
  });

  it("closes the menu on outside pointerdown and restores trigger focus", async () => {
    await act(async () => {
      root.render(<ProjectRail />);
    });
    const trigger = sessionButton("Session 1");
    await openContextMenu(trigger);
    expect(document.activeElement).not.toBe(trigger);

    await act(async () => {
      document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    });

    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("closes the menu on Escape and restores trigger focus", async () => {
    await act(async () => {
      root.render(<ProjectRail />);
    });
    const trigger = sessionButton("Session 1");
    await openContextMenu(trigger);

    await pressKey(getMenu(), "Escape");

    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("supports arrow-key navigation and keyboard activation", async () => {
    await act(async () => {
      root.render(<ProjectRail />);
    });
    await openContextMenu(sessionButton("Session 1"));

    const items = menuItems();
    expect(document.activeElement).toBe(items[0]);

    await pressKey(getMenu(), "ArrowDown");
    expect(document.activeElement).toBe(items[1]);
    await pressKey(getMenu(), "ArrowDown");
    expect(document.activeElement).toBe(items[0]);
    await pressKey(getMenu(), "ArrowUp");
    expect(document.activeElement).toBe(items[1]);

    // Enter activates the focused item (inject) and opens its dialog.
    await pressKey(getMenu(), "Enter");
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(getDialog().textContent).toContain('Inject a summary of "Session 1"');
  });

  it("prefills the rename dialog and requires a non-empty title", async () => {
    await act(async () => {
      root.render(<ProjectRail />);
    });
    const trigger = sessionButton("Session 1");
    await openContextMenu(trigger);
    await clickElement(menuItems()[0]);

    const input = getDialog().querySelector<HTMLInputElement>("input");
    expect(input).not.toBeNull();
    expect(input?.value).toBe("Session 1");
    expect(document.activeElement).toBe(input);
    expect(dialogButton("Save").disabled).toBe(false);

    await act(async () => {
      setControlValue(input as HTMLInputElement, "   ");
    });
    expect(dialogButton("Save").disabled).toBe(true);

    await act(async () => {
      setControlValue(input as HTMLInputElement, "Renamed Session");
    });
    expect(dialogButton("Save").disabled).toBe(false);

    await clickElement(dialogButton("Cancel"));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(window.codeWave.renameSession).not.toHaveBeenCalled();
  });

  it("renames a session with Enter and reloads the session list", async () => {
    await act(async () => {
      root.render(<ProjectRail />);
    });
    await openContextMenu(sessionButton("Session 1"));
    await clickElement(menuItems()[0]);

    const input = getDialog().querySelector<HTMLInputElement>("input");
    expect(input).not.toBeNull();
    await act(async () => {
      setControlValue(input as HTMLInputElement, "  Renamed Session  ");
    });
    await pressKey(input as HTMLInputElement, "Enter");

    expect(window.codeWave.renameSession).toHaveBeenCalledWith({
      sessionFile: "/tmp/project-a/session-1.jsonl",
      title: "Renamed Session",
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(window.codeWave.listProjectSessions).toHaveBeenCalled();
  });

  it("keeps the rename dialog open and shows the error when renaming fails", async () => {
    (window.codeWave.renameSession as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false,
      reason: "disk full",
    });
    await act(async () => {
      root.render(<ProjectRail />);
    });
    await openContextMenu(sessionButton("Session 1"));
    await clickElement(menuItems()[0]);

    const input = getDialog().querySelector<HTMLInputElement>("input");
    expect(input).not.toBeNull();
    await act(async () => {
      setControlValue(input as HTMLInputElement, "New Title");
    });
    await clickElement(dialogButton("Save"));

    expect(window.codeWave.renameSession).toHaveBeenCalledTimes(1);
    const dialog = getDialog();
    expect(dialog.querySelector('[role="alert"]')?.textContent).toBe("disk full");
    expect(dialog.querySelector<HTMLInputElement>("input")?.disabled).toBe(false);
    expect(dialogButton("Save").disabled).toBe(false);
    expect(window.codeWave.listProjectSessions).not.toHaveBeenCalled();
  });

  it("locks the rename dialog while the rename is pending", async () => {
    const pendingRename = deferred<{ ok: true }>();
    (window.codeWave.renameSession as ReturnType<typeof vi.fn>).mockImplementation(
      () => pendingRename.promise,
    );
    await act(async () => {
      root.render(<ProjectRail />);
    });
    await openContextMenu(sessionButton("Session 1"));
    await clickElement(menuItems()[0]);

    const input = getDialog().querySelector<HTMLInputElement>("input");
    expect(input).not.toBeNull();
    await act(async () => {
      setControlValue(input as HTMLInputElement, "New Title");
    });
    await clickElement(dialogButton("Save"));

    expect((input as HTMLInputElement).disabled).toBe(true);
    expect(dialogButton("Save").disabled).toBe(true);
    expect(dialogButton("Cancel").disabled).toBe(true);

    await pressKey(document.body, "Escape");
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();

    await act(async () => {
      pendingRename.resolve({ ok: true });
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("starts injection immediately, keeps the UI operable, and completes", async () => {
    const pendingInject = deferred<{ ok: true; summary: string; sessionTitle: string }>();
    (window.codeWave.injectSession as ReturnType<typeof vi.fn>).mockImplementation(
      () => pendingInject.promise,
    );
    await act(async () => {
      root.render(<ProjectRail />);
    });
    await openContextMenu(sessionButton("Session 1"));
    await clickElement(menuItems()[1]);

    const dialog = getDialog();
    expect(dialog.textContent).toContain('Inject a summary of "Session 1"');
    const textarea = dialog.querySelector<HTMLTextAreaElement>("textarea");
    expect(textarea).not.toBeNull();
    expect(document.activeElement).toBe(textarea);
    await act(async () => {
      setControlValue(textarea as HTMLTextAreaElement, "focus on auth");
    });
    await clickElement(dialogButton("Inject"));

    // The dialog closes immediately while the injection runs in the background.
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(window.codeWave.injectSession).toHaveBeenCalledTimes(1);
    expect(window.codeWave.injectSession).toHaveBeenCalledWith({
      sessionFile: "/tmp/project-a/session-1.jsonl",
      focus: "focus on auth",
      injectedAt: expect.any(Number),
    });
    const inflight = useChatStore.getState().environmentPanel.injectedSessions;
    expect(inflight).toHaveLength(1);
    expect(inflight[0]).toMatchObject({
      sessionFile: "/tmp/project-a/session-1.jsonl",
      sessionTitle: "Session 1",
      focus: "focus on auth",
      summary: "",
      status: "injecting",
    });

    // The UI stays operable while the summary is generated.
    await openContextMenu(sessionButton("Session 2"));
    expect(
      menuItems().some((item) => item.textContent?.includes("Inject into Current Session")),
    ).toBe(true);
    await pressKey(getMenu(), "Escape");

    await act(async () => {
      pendingInject.resolve({ ok: true, summary: "auth summary", sessionTitle: "Session 1" });
    });
    expect(useChatStore.getState().environmentPanel.injectedSessions[0]).toMatchObject({
      status: "injected",
      summary: "auth summary",
    });
  });

  it("injects with a null focus when the focus field is left empty", async () => {
    await act(async () => {
      root.render(<ProjectRail />);
    });
    await openContextMenu(sessionButton("Session 1"));
    await clickElement(menuItems()[1]);
    await clickElement(dialogButton("Inject"));

    expect(window.codeWave.injectSession).toHaveBeenCalledTimes(1);
    const request = (window.codeWave.injectSession as ReturnType<typeof vi.fn>).mock
      .calls[0][0];
    expect(request.focus).toBeNull();
    expect(useChatStore.getState().environmentPanel.injectedSessions[0]).toMatchObject({
      focus: null,
      status: "injected",
      summary: "injected summary",
    });
  });

  it("marks a failed injection as an error and allows retrying from the menu", async () => {
    (window.codeWave.injectSession as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      reason: "boom",
    });
    await act(async () => {
      root.render(<ProjectRail />);
    });
    await openContextMenu(sessionButton("Session 1"));
    await clickElement(menuItems()[1]);
    await clickElement(dialogButton("Inject"));

    expect(useChatStore.getState().environmentPanel.injectedSessions[0]).toMatchObject({
      status: "error",
      error: "boom",
    });

    // A failed session is not considered injected: the menu offers inject again.
    await openContextMenu(sessionButton("Session 1"));
    const retryItem = menuItems().find((item) =>
      item.textContent?.includes("Inject into Current Session"),
    );
    expect(retryItem).toBeDefined();
    await clickElement(retryItem as HTMLButtonElement);
    await clickElement(dialogButton("Inject"));

    expect(window.codeWave.injectSession).toHaveBeenCalledTimes(2);
    expect(useChatStore.getState().environmentPanel.injectedSessions).toHaveLength(1);
  });

  it("prevents duplicate injection while one is already in flight", async () => {
    const pendingInject = deferred<{ ok: true; summary: string; sessionTitle: string }>();
    (window.codeWave.injectSession as ReturnType<typeof vi.fn>).mockImplementation(
      () => pendingInject.promise,
    );
    await act(async () => {
      root.render(<ProjectRail />);
    });
    await openContextMenu(sessionButton("Session 1"));
    await clickElement(menuItems()[1]);
    await clickElement(dialogButton("Inject"));
    expect(window.codeWave.injectSession).toHaveBeenCalledTimes(1);

    // The menu no longer offers inject for the in-flight session.
    await openContextMenu(sessionButton("Session 1"));
    expect(menuItems()).toHaveLength(1);
    expect(menuItems()[0].textContent).toContain("Rename Session");
    await pressKey(getMenu(), "Escape");

    // Direct calls into the state machine are idempotent too.
    await act(async () => {
      await useChatStore.getState().startSessionInjection({
        sessionFile: "/tmp/project-a/session-1.jsonl",
        sessionTitle: "Session 1",
        focus: null,
      });
    });
    expect(window.codeWave.injectSession).toHaveBeenCalledTimes(1);

    await act(async () => {
      pendingInject.resolve({ ok: true, summary: "s", sessionTitle: "Session 1" });
    });
  });
});

describe("ProjectRail pending isolation records", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;

  const pendingRecord: PendingIsolationRecord = {
    taskId: "0123456789abcdef-0000-0000-0000-000000000000",
    description: null,
    branchName: "task/01234567",
    nestedPatchCount: 0,
    backend: "1",
    workspaceMode: "isolated-write" as const,
    createdAt: "2026-12-01T00:00:00.000Z",
    sessionTitle: "Refactor login flow",
  };

  function recentProjectsState() {
    useChatStore.setState({
      recentProjects: [
        { projectId: "project-a", projectPath: "/tmp/project-a", lastOpenedAt: "2026-12-01T00:00:00.000Z" },
        { projectId: "project-b", projectPath: "/tmp/project-b", lastOpenedAt: "2026-12-01T00:00:00.000Z" },
      ],
    });
  }

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);
    useUiPreferencesStore.setState({ locale: "en-US", view: "chat", lastProjectId: undefined });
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
      environmentPanel: createInitialEnvironmentPanelState(),
      runtimeStatuses: {},
      sessionsById: {},
      activeSessionHandle: null,
    });
    useAttentionSessionsStore.setState({ bySessionId: {} });
    Object.defineProperty(window, "codeWave", {
      configurable: true,
      value: {
        startNewSession: vi.fn().mockResolvedValue({ ok: true }),
        startNewSessionWithMode: vi.fn().mockResolvedValue({ ok: true }),
        restoreProjectSession: vi.fn().mockResolvedValue({ ok: true, sessionFile: "/tmp/project-a/session-1.jsonl" }),
        setActiveRuntime: vi.fn().mockResolvedValue({ ok: true }),
        listRuntimeStatuses: vi.fn().mockResolvedValue([]),
        listProjectSessions: vi.fn().mockResolvedValue({ ok: true, sessions: [] }),
        readSessionTranscript: vi.fn().mockResolvedValue({ ok: true, messages: [] }),
        readSessionTranscriptEvents: vi.fn().mockResolvedValue({ ok: true, events: [] }),
        renameSession: vi.fn().mockResolvedValue({ ok: true }),
        injectSession: vi.fn().mockResolvedValue({
          ok: true,
          summary: "injected summary",
          sessionTitle: "Session 1",
        }),
        listPendingIsolationRecords: vi.fn().mockResolvedValue({ ok: true, records: [] }),
        mergeIsolationRecords: vi.fn().mockResolvedValue({ ok: true, merged: [], state: "merged" as const }),
        getModelDirectory: vi.fn().mockResolvedValue({
          ok: true,
          providers: [],
          activeModelRef: null,
          routing: { assignments: {} },
          isConfigured: false,
        }),
      },
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  function projectBlock(projectPath: string): HTMLElement {
    const block = Array.from(container.querySelectorAll<HTMLElement>(".recent-project")).find(
      (element) => element.querySelector(".nav-item")?.textContent === projectPath.split("/").at(-1),
    );
    if (!block) throw new Error(`project block not found: ${projectPath}`);
    return block;
  }

  async function renderRail() {
    await act(async () => {
      root.render(<ProjectRail />);
    });
    // Flush async effects (pending-records + runtime poll) before asserting.
    await act(async () => {});
  }


  it("mounts pending merge rows per project using the session title", async () => {
    recentProjectsState();
    vi.mocked(window.codeWave.listPendingIsolationRecords).mockImplementation(async ({ projectPath }) =>
      projectPath === "/tmp/project-a" ? { ok: true, records: [pendingRecord] } : { ok: true, records: [] },
    );

    await renderRail();

    const block = projectBlock("/tmp/project-a");
    const sessions = block.querySelector(".recent-sessions");
    expect(sessions).not.toBeNull();
    const row = block.querySelector<HTMLElement>(".recent-session.pending");
    expect(row).not.toBeNull();
    expect(row?.textContent).toBe("Pending merge: Refactor login flow");
    expect(sessions?.querySelector(".recent-session-title")).not.toBeNull();
    expect(container.textContent).not.toContain("0123456789");
    expect(container.textContent).not.toContain("Pending Changes");
    expect(window.codeWave.listPendingIsolationRecords).toHaveBeenCalledTimes(2);
    expect(window.codeWave.listPendingIsolationRecords).toHaveBeenCalledWith({ projectPath: "/tmp/project-a" });
    expect(window.codeWave.listPendingIsolationRecords).toHaveBeenCalledWith({ projectPath: "/tmp/project-b" });
  });

  it("falls back to the untitled label when the record has no title", async () => {
    recentProjectsState();
    vi.mocked(window.codeWave.listPendingIsolationRecords).mockImplementation(async ({ projectPath }) =>
      projectPath === "/tmp/project-a"
        ? { ok: true, records: [{ ...pendingRecord, sessionTitle: null, description: null }] }
        : { ok: true, records: [] },
    );

    await renderRail();

    const row = projectBlock("/tmp/project-a").querySelector<HTMLElement>(".recent-session.pending");
    expect(row).not.toBeNull();
    expect(row?.textContent).toBe("Pending merge: Untitled session");
    expect(row?.textContent).not.toContain("0123456789");
  });

  it("renders a divider between stopped sessions and pending records but none without session rows", async () => {
    recentProjectsState();
    vi.mocked(window.codeWave.listPendingIsolationRecords).mockImplementation(async ({ projectPath }) =>
      projectPath === "/tmp/project-a" ? { ok: true, records: [pendingRecord] } : { ok: true, records: [] },
    );

    const streamingStatus = {
      handle: "runtime-stopped",
      runtimeState: "streaming" as const,
      appPhase: "streaming" as const,
      lifecycle: "streaming" as const,
      projectId: "project-a",
      sessionId: "session-stopped",
      sessionFile: "/tmp/project-a/session-stopped.jsonl",
      sessionTitle: "Stopped session",
      workspaceMode: "shared-write" as const,
      isolationMetadata: null,
      modelOverrides: { build: null, plan: null },
    };
    const readyStatus = {
      ...streamingStatus,
      runtimeState: "ready" as const,
      appPhase: "ready" as const,
      lifecycle: "ready" as const,
    };
    useChatStore.setState({
      runtimeStatuses: { "runtime-stopped": streamingStatus },
    });
    vi.mocked(window.codeWave.listRuntimeStatuses).mockResolvedValue([readyStatus]);

    await renderRail();

    const block = projectBlock("/tmp/project-a");
    expect(block.querySelector(".recent-session.stopped.completed")).not.toBeNull();
    expect(block.querySelectorAll(".session-divider")).toHaveLength(1);
    expect(block.querySelector(".recent-session.pending")).not.toBeNull();

    // Without any session rows the pending list renders with no divider.
    vi.mocked(window.codeWave.listRuntimeStatuses).mockResolvedValue([]);
    useChatStore.setState({ runtimeStatuses: {} });
    useAttentionSessionsStore.setState({ bySessionId: {} });
    await act(async () => {});
    expect(projectBlock("/tmp/project-a").querySelector(".recent-session.pending")).not.toBeNull();
    expect(container.querySelectorAll(".session-divider")).toHaveLength(0);
  });

  it("merges a project's records and clears the pending row on success", async () => {
    recentProjectsState();
    vi.mocked(window.codeWave.listPendingIsolationRecords).mockImplementation(async ({ projectPath }) =>
      projectPath === "/tmp/project-a" ? { ok: true, records: [pendingRecord] } : { ok: true, records: [] },
    );

    await renderRail();

    const block = projectBlock("/tmp/project-a");
    const mergeButton = block.querySelector<HTMLButtonElement>("button.recent-session.merge");
    expect(mergeButton?.textContent).toContain("Merge Changes");
    vi.mocked(window.codeWave.listPendingIsolationRecords).mockResolvedValue({ ok: true, records: [] });
    await act(async () => {
      mergeButton?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    await act(async () => {});

    expect(window.codeWave.mergeIsolationRecords).toHaveBeenCalledTimes(1);
    expect(window.codeWave.mergeIsolationRecords).toHaveBeenCalledWith({
      projectPath: "/tmp/project-a",
      taskIds: [pendingRecord.taskId],
    });
    expect(projectBlock("/tmp/project-a").querySelector(".recent-session.pending")).toBeNull();
  });

  it("shows the merge failure inline and keeps the pending row", async () => {
    recentProjectsState();
    vi.mocked(window.codeWave.listPendingIsolationRecords).mockImplementation(async ({ projectPath }) =>
      projectPath === "/tmp/project-a" ? { ok: true, records: [pendingRecord] } : { ok: true, records: [] },
    );
    vi.mocked(window.codeWave.mergeIsolationRecords).mockResolvedValue({
      ok: false,
      reason: "conflict",
      state: "conflict",
      detail: "merge conflict",
    });

    await renderRail();

    const block = projectBlock("/tmp/project-a");
    const mergeButton = block.querySelector<HTMLButtonElement>("button.recent-session.merge");
    await act(async () => {
      mergeButton?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    await act(async () => {});

    const error = block.querySelector(".session-error");
    expect(error?.textContent).toContain("merge conflict");
    expect(block.querySelector(".recent-session.pending")).not.toBeNull();
    expect(block.querySelector(".recent-session.pending")?.textContent).toBe("Pending merge: Refactor login flow");
  });
});
