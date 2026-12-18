// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useChatStore } from "../chat-store";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";
import { ToolApprovalSheet } from "./ToolApprovalSheet";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

describe("ToolApprovalSheet", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;
  let resolveApproval: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);

    useUiPreferencesStore.setState({
      locale: "zh-CN",
      view: "chat",
      lastProjectId: undefined,
      composerApprovalPolicy: "approval",
    });

    resolveApproval = vi.fn().mockResolvedValue({ ok: true });

    Object.defineProperty(window, "codeWave", {
      configurable: true,
      value: {
        resolveApproval,
        subscribeActiveHandleChanged: vi.fn(() => () => {}),
      },
    });
    useChatStore.setState({ activeSessionHandle: "test-handle" });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  it("renders nothing without pending approval", async () => {
    useChatStore.setState({ pendingApproval: null });
    await act(async () => {
      root.render(<ToolApprovalSheet />);
    });
    expect(container.querySelector(".composer-action-sheet")).toBeNull();
  });

  it("renders description region with title, toolName, commandClass, and four action buttons", async () => {
    useChatStore.setState({
      pendingApproval: {
        handle: "test-handle",
        generation: 0,
        requestId: "req-1",
        toolCallId: "call-1",
        toolName: "bash",
        title: "Run npm install",
        projectId: "project-a",
        agentId: "default",
        sessionId: "session-1",
        rawInput: { command: "npm install" },
        content: [],
        locations: [{ path: "/tmp/project", line: 12 }],
        commandClass: "write-shell",
        ruleKey: "bash:write-shell",
      },
      runtimeState: "awaiting-approval",
      appPhase: "awaiting-approval",
    });

    await act(async () => {
      root.render(<ToolApprovalSheet />);
    });

    const description = container.querySelector(".sheet-description");
    expect(description?.textContent).toContain("Run npm install");
    expect(description?.textContent).toContain("bash");
    expect(description?.textContent).toContain("shell");
    expect(description?.textContent).toContain("npm install");
    expect(description?.textContent).toContain("/tmp/project:12");

    const buttons = container.querySelectorAll(".sheet-actions .sheet-btn");
    expect(buttons.length).toBe(4);
  });

  it("invokes resolveApproval with allow_once and feedback when provided", async () => {
    useChatStore.setState({
      pendingApproval: {
        handle: "test-handle",
        generation: 0,
        requestId: "req-2",
        toolCallId: "call-2",
        toolName: "bash",
        title: "Run npm test",
        projectId: "project-a",
        agentId: "default",
        sessionId: "session-1",
        rawInput: { command: "npm test" },
        content: [],
        locations: [],
        commandClass: "write-shell",
        ruleKey: "bash:write-shell",
      },
      runtimeState: "awaiting-approval",
      appPhase: "awaiting-approval",
    });

    await act(async () => {
      root.render(<ToolApprovalSheet />);
    });

    const feedbackToggle = Array.from(
      container.querySelectorAll(".feedback-toggle"),
    )[0] as HTMLButtonElement;

    await act(async () => {
      feedbackToggle.click();
    });

    const textarea = container.querySelector(".feedback-input textarea") as HTMLTextAreaElement;

    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )?.set;
      setValue?.call(textarea, "仅在项目目录内执行");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
      textarea.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const allowOnceButton = Array.from(
      container.querySelectorAll(".sheet-actions .sheet-btn"),
    ).find((b) => b.textContent?.includes("允许一次")) as HTMLButtonElement;

    await act(async () => {
      allowOnceButton.click();
      await Promise.resolve();
    });

    expect(resolveApproval).toHaveBeenCalledWith(
      "test-handle",
      expect.objectContaining({
        requestId: "req-2",
        decision: "allow_once",
        feedback: "仅在项目目录内执行",
      }),
    );
  });
});
