// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InjectedSession } from "@shared/contracts/ipc";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";
import { useChatStore } from "@renderer/features/chat/chat-store";
import { createInitialEnvironmentPanelState } from "./environment-panel-state";
import { EnvironmentPanel } from "./EnvironmentPanel";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

describe("EnvironmentPanel", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);
    useUiPreferencesStore.setState({
      locale: "en-US",
      view: "chat",
      lastProjectId: undefined,
    });
    useChatStore.setState({
      projectPath: "/tmp/project",
      environmentPanel: createInitialEnvironmentPanelState(),
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("renders only the branch section when there is no subagent or todo activity", async () => {
    useChatStore.getState().setGitBranchResult({
      ok: true,
      branchName: "main",
      isDetached: false,
      commitSha: null,
    });

    await act(async () => {
      root.render(<EnvironmentPanel />);
    });

    expect(container.textContent).toContain("Branch");
    expect(container.textContent).toContain("main");
    expect(container.textContent).not.toContain("Subagents");
    expect(container.textContent).not.toContain("Current plan");
  });

  it("shows subagent activity when the batch exists", async () => {
    useChatStore.getState().applyRuntimeEvent({
      type: "tool-start",
      toolName: "task",
      toolCallId: "task-1",
      args: { subagent_type: "executor", prompt: "Inspect layout" },
    });

    await act(async () => {
      root.render(<EnvironmentPanel />);
    });

    expect(container.textContent).toContain("Subagents");
    expect(container.textContent).toContain("Inspect layout");
  });

  it("shows an overflow affordance when the current todo round exceeds five rows", async () => {
    useChatStore.getState().applyRuntimeEvent({
      type: "tool-start",
      toolName: "todo",
      toolCallId: "todo-1",
      args: {
        op: "init",
        list: [
          { phase: "Steps", items: ["One", "Two", "Three", "Four", "Five", "Six"] },
        ],
      },
    });

    await act(async () => {
      root.render(<EnvironmentPanel />);
    });

    expect(container.textContent).toContain("1 more");
    const button = container.querySelector(".todo-more") as HTMLButtonElement;
    expect(button.getAttribute("aria-expanded")).toBe("false");
  });

  it("expands overflowed todo rows inside the panel scroll container", async () => {
    useChatStore.getState().applyRuntimeEvent({
      type: "tool-start",
      toolName: "todo",
      toolCallId: "todo-1",
      args: {
        op: "init",
        list: [
          { phase: "Steps", items: ["One", "Two", "Three", "Four", "Five", "Six"] },
        ],
      },
    });

    await act(async () => {
      root.render(<EnvironmentPanel />);
    });

    const button = container.querySelector(".todo-more") as HTMLButtonElement;
    await act(async () => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container.querySelector(".todo-list")).not.toBeNull();
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(container.textContent).toContain("Show less");
    expect(container.textContent).toContain("Six");
  });

  it("keeps the panel mounted when branch lookup fails", async () => {
    useChatStore.getState().setGitBranchResult({
      ok: false,
      reason: "branch-unavailable",
      detail: "git unavailable",
    });

    await act(async () => {
      root.render(<EnvironmentPanel />);
    });

    expect(container.textContent).toContain("Branch");
    expect(container.textContent).toContain("Unavailable");
  });
  it("renders runtime status indicator in the header", async () => {
    await act(async () => {
      root.render(<EnvironmentPanel />);
    });

    expect(document.querySelector(".runtime-status-indicator")).not.toBeNull();
    expect(document.querySelector(".rightbar-header")).not.toBeNull();
  });

});

describe("EnvironmentPanel injected sessions", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;
  const realRemoveInjectedSession = useChatStore.getState().removeInjectedSession;
  const realRetryInjectedSession = useChatStore.getState().retryInjectedSession;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);
    useUiPreferencesStore.setState({
      locale: "en-US",
      view: "chat",
      lastProjectId: undefined,
    });
    useChatStore.setState({
      projectPath: "/tmp/project",
      environmentPanel: createInitialEnvironmentPanelState(),
      removeInjectedSession: realRemoveInjectedSession,
      retryInjectedSession: realRetryInjectedSession,
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function makeSession(id: string, overrides: Partial<InjectedSession> = {}): InjectedSession {
    return {
      id,
      sessionFile: `/tmp/project/.code-wave/sessions/${id}.jsonl`,
      sessionTitle: `Session ${id}`,
      focus: null,
      summary: `Summary of session ${id}`,
      injectedAt: 1_752_800_000_000,
      status: "injected",
      ...overrides,
    };
  }

  function setSessions(sessions: InjectedSession[]): void {
    useChatStore.setState((state) => ({
      environmentPanel: { ...state.environmentPanel, injectedSessions: sessions },
    }));
  }

  async function renderPanel(): Promise<void> {
    await act(async () => {
      root.render(<EnvironmentPanel />);
    });
  }

  async function click(element: Element): Promise<void> {
    await act(async () => {
      element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  }

  it("does not render the injected section when there are no records", async () => {
    await renderPanel();

    expect(container.querySelector(".injected-list")).toBeNull();
    expect(container.textContent).not.toContain("Injected Sessions");
  });

  it("renders a single injected session without an overflow toggle", async () => {
    setSessions([makeSession("s1")]);
    await renderPanel();

    expect(container.textContent).toContain("Injected Sessions");
    expect(container.textContent).toContain("Session s1");
    expect(container.querySelectorAll(".injected-item")).toHaveLength(1);
    expect(container.querySelector(".injected-more")).toBeNull();
  });

  it("shows three sessions without collapsing", async () => {
    setSessions([makeSession("s1"), makeSession("s2"), makeSession("s3")]);
    await renderPanel();

    expect(container.querySelectorAll(".injected-item")).toHaveLength(3);
    expect(container.textContent).toContain("Session s3");
    expect(container.querySelector(".injected-more")).toBeNull();
  });

  it("collapses sessions beyond three behind the more toggle", async () => {
    setSessions([makeSession("s1"), makeSession("s2"), makeSession("s3"), makeSession("s4")]);
    await renderPanel();

    expect(container.querySelectorAll(".injected-item")).toHaveLength(3);
    expect(container.textContent).not.toContain("Session s4");
    const more = container.querySelector(".injected-more") as HTMLButtonElement;
    expect(more).not.toBeNull();
    expect(more.textContent).toContain("1 more · Expand");
    expect(more.getAttribute("aria-expanded")).toBe("false");
  });

  it("expands and collapses the overflow list", async () => {
    setSessions([makeSession("s1"), makeSession("s2"), makeSession("s3"), makeSession("s4")]);
    await renderPanel();

    const more = container.querySelector(".injected-more") as HTMLButtonElement;
    await click(more);

    expect(container.querySelectorAll(".injected-item")).toHaveLength(4);
    expect(container.textContent).toContain("Session s4");
    expect(more.textContent).toContain("Show less");
    expect(more.getAttribute("aria-expanded")).toBe("true");

    await click(more);

    expect(container.querySelectorAll(".injected-item")).toHaveLength(3);
    expect(container.textContent).not.toContain("Session s4");
  });

  it("auto-collapses when removals bring the list back to three", async () => {
    setSessions([makeSession("s1"), makeSession("s2"), makeSession("s3"), makeSession("s4")]);
    await renderPanel();

    await click(container.querySelector(".injected-more") as HTMLButtonElement);
    expect(container.querySelectorAll(".injected-item")).toHaveLength(4);

    await act(async () => {
      useChatStore.getState().removeInjectedSession("s4");
    });

    expect(container.querySelectorAll(".injected-item")).toHaveLength(3);
    expect(container.querySelector(".injected-more")).toBeNull();

    // A later overflow starts collapsed again: the flag was really reset.
    await act(async () => {
      setSessions([
        ...useChatStore.getState().environmentPanel.injectedSessions,
        makeSession("s5"),
      ]);
    });

    expect(container.querySelectorAll(".injected-item")).toHaveLength(3);
    expect(container.textContent).not.toContain("Session s5");
    const more = container.querySelector(".injected-more") as HTMLButtonElement;
    expect(more.getAttribute("aria-expanded")).toBe("false");
  });

  it("renders injecting, injected, and error states", async () => {
    setSessions([
      makeSession("s1", { status: "injecting", summary: "" }),
      makeSession("s2"),
      makeSession("s3", { status: "error", summary: "", error: "Runtime not initialized" }),
    ]);
    await renderPanel();

    const injecting = container.querySelector(
      '.injected-item[data-status="injecting"]',
    ) as HTMLElement;
    expect(injecting.querySelector(".spinner")).not.toBeNull();
    expect(injecting.textContent).toContain("Injecting…");
    expect(injecting.querySelector("button.toggle")).toBeNull();
    expect(injecting.querySelector(".injected-retry")).toBeNull();
    expect(injecting.querySelector("button.x")).not.toBeNull();

    const injected = container.querySelector(
      '.injected-item[data-status="injected"]',
    ) as HTMLElement;
    expect(injected.querySelector("button.toggle")).not.toBeNull();

    const error = container.querySelector(
      '.injected-item[data-status="error"]',
    ) as HTMLElement;
    expect(error.textContent).toContain("Injection failed");
    expect(error.querySelector(".injected-retry")).not.toBeNull();
    expect(error.querySelector("button.x")).not.toBeNull();
  });

  it("toggles the summary inline with synced aria state", async () => {
    setSessions([makeSession("s1")]);
    await renderPanel();

    const toggle = container.querySelector("button.toggle") as HTMLButtonElement;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector(".injected-summary")).toBeNull();

    await click(toggle);

    const summary = container.querySelector(".injected-summary") as HTMLElement;
    expect(summary).not.toBeNull();
    expect(summary.textContent).toContain("Summary of session s1");
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle.getAttribute("aria-controls")).toBe(summary.id);

    await click(toggle);

    expect(container.querySelector(".injected-summary")).toBeNull();
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
  });

  it("remove button removes only its own row without touching the open summary", async () => {
    setSessions([makeSession("s1"), makeSession("s2")]);
    await renderPanel();

    const firstToggle = container.querySelectorAll("button.toggle")[0] as HTMLButtonElement;
    await click(firstToggle);
    expect(container.querySelector(".injected-summary")).not.toBeNull();

    const secondRow = container.querySelectorAll(".injected-item")[1];
    await click(secondRow.querySelector("button.x") as HTMLButtonElement);

    expect(container.querySelectorAll(".injected-item")).toHaveLength(1);
    expect(container.textContent).not.toContain("Session s2");
    expect(container.textContent).toContain("Session s1");
    expect(container.textContent).toContain("Summary of session s1");
  });

  it("retries a failed injection through the store action", async () => {
    const retryMock = vi.fn().mockResolvedValue(undefined);
    useChatStore.setState({ retryInjectedSession: retryMock });
    setSessions([makeSession("s1", { status: "error", summary: "", error: "boom" })]);
    await renderPanel();

    await click(container.querySelector(".injected-retry") as HTMLButtonElement);

    expect(retryMock).toHaveBeenCalledTimes(1);
    expect(retryMock).toHaveBeenCalledWith("s1");
  });
});
