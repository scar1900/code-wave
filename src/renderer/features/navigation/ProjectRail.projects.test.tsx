// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RecentProjectRecord } from "@shared/contracts/ipc";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";
import { useChatStore } from "@renderer/features/chat/chat-store";
import { createInitialEnvironmentPanelState } from "@renderer/features/environment/environment-panel-state";
import { useAttentionSessionsStore } from "./attention-sessions-store";
import { ProjectRail } from "./ProjectRail";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const projectA: RecentProjectRecord = {
  projectId: "project-a",
  projectPath: "/tmp/project-a",
  lastOpenedAt: "2026-12-01T00:00:00.000Z",
};
const projectB: RecentProjectRecord = {
  projectId: "project-b",
  projectPath: "/tmp/project-b",
  lastOpenedAt: "2026-12-01T00:00:00.000Z",
};

describe("ProjectRail archived projects", () => {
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
      recentProjects: [projectA, projectB],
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
        getRecentProjects: vi.fn().mockResolvedValue([projectA, projectB]),
        getArchivedProjects: vi.fn().mockResolvedValue([]),
        archiveRecentProject: vi.fn().mockResolvedValue({ ok: true }),
        unarchiveRecentProject: vi.fn().mockResolvedValue({ ok: true }),
      },
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  function recentBlock(projectPath: string): HTMLDivElement {
    const block = Array.from(container.querySelectorAll<HTMLDivElement>(".recent-project")).find(
      (element) => element.querySelector(".nav-item")?.textContent === projectPath.split("/").at(-1),
    );
    if (!block) throw new Error(`recent project block not found: ${projectPath}`);
    return block;
  }

  function archivedToggle(): HTMLButtonElement {
    const toggle = container.querySelector<HTMLButtonElement>(".archived-projects-toggle");
    if (!toggle) throw new Error("archived projects toggle not found");
    return toggle;
  }

  function archivedRows(): HTMLButtonElement[] {
    const list = container.querySelector<HTMLElement>(".archived-projects-list");
    if (!list) throw new Error("archived projects list not found");
    return Array.from(list.querySelectorAll<HTMLButtonElement>("button"));
  }

  async function renderRail() {
    await act(async () => {
      root.render(<ProjectRail />);
    });
    // Flush async effects (archived list + pending-records + runtime poll) before asserting.
    await act(async () => {});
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

  async function clickElement(element: Element) {
    await act(async () => {
      element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
  }


  it("does not render the archived toggle when the archive is empty", async () => {
    await renderRail();

    expect(container.querySelector(".archived-projects-toggle")).toBeNull();
    expect(container.querySelector(".archived-projects-list")).toBeNull();
  });

  it("archives a recent project from the context menu and refreshes both lists", async () => {
    await renderRail();

    await openContextMenu(recentBlock("/tmp/project-b").querySelector(".nav-item") as HTMLButtonElement);

    const items = menuItems();
    expect(items).toHaveLength(1);
    expect(items[0].textContent).toContain("Archive");
    // The backend already reflects the archive when the post-action refresh runs.
    vi.mocked(window.codeWave.getRecentProjects).mockResolvedValue([projectA]);
    vi.mocked(window.codeWave.getArchivedProjects).mockResolvedValue([projectB]);
    await clickElement(items[0]);
    // Flush the refresh triggered by the archive call.
    await act(async () => {});

    expect(window.codeWave.archiveRecentProject).toHaveBeenCalledTimes(1);
    expect(window.codeWave.archiveRecentProject).toHaveBeenCalledWith("/tmp/project-b");
    // The successful archive unified-refreshes both lists.
    expect(window.codeWave.getRecentProjects).toHaveBeenCalled();
    expect(window.codeWave.getArchivedProjects).toHaveBeenCalled();
    expect(container.textContent).not.toContain("project-b");
    recentBlock("/tmp/project-a");
    expect(archivedToggle().textContent).toContain("(1)");
  });

  it("toggles the archived projects list open and closed", async () => {
    vi.mocked(window.codeWave.getArchivedProjects).mockResolvedValue([projectB]);
    await renderRail();

    expect(container.querySelector(".archived-projects-list")).toBeNull();
    await clickElement(archivedToggle());
    expect(archivedRows()).toHaveLength(1);
    expect(archivedRows()[0].textContent).toContain("project-b");

    await clickElement(archivedToggle());
    expect(container.querySelector(".archived-projects-list")).toBeNull();
  });

  it("unarchives via a left click confirmation dialog and restores the project", async () => {
    vi.mocked(window.codeWave.getArchivedProjects).mockResolvedValue([projectB]);
    await renderRail();
    await clickElement(archivedToggle());
    expect(archivedRows()).toHaveLength(1);

    await clickElement(archivedRows()[0]);
    const dialog = getDialog();
    expect(dialog.textContent).toContain('Unarchive the project "project-b"?');
    dialogButton("Cancel");

    // Before confirming, the backend reports project-b back in the recents.
    vi.mocked(window.codeWave.getRecentProjects).mockResolvedValue([projectA, projectB]);
    vi.mocked(window.codeWave.getArchivedProjects).mockResolvedValue([]);
    await clickElement(dialogButton("Unarchive"));
    // Flush the refresh triggered by the unarchive call.
    await act(async () => {});

    expect(window.codeWave.unarchiveRecentProject).toHaveBeenCalledTimes(1);
    expect(window.codeWave.unarchiveRecentProject).toHaveBeenCalledWith("/tmp/project-b");
    recentBlock("/tmp/project-b");
    expect(container.querySelector(".archived-projects-toggle")).toBeNull();
    expect(container.querySelector(".archived-projects-list")).toBeNull();
  });

  it("offers Unarchive in the archived row context menu opening the same dialog", async () => {
    vi.mocked(window.codeWave.getArchivedProjects).mockResolvedValue([projectB]);
    await renderRail();
    await clickElement(archivedToggle());

    await openContextMenu(archivedRows()[0]);

    const items = menuItems();
    expect(items).toHaveLength(1);
    expect(items[0].textContent).toContain("Unarchive");
    await clickElement(items[0]);

    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(getDialog().textContent).toContain('Unarchive the project "project-b"?');
    dialogButton("Unarchive");
  });
});
