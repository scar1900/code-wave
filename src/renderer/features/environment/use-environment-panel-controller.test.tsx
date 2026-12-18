// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useChatStore } from "@renderer/features/chat/chat-store";
import { createInitialEnvironmentPanelState } from "./environment-panel-state";
import { useEnvironmentPanelController } from "./use-environment-panel-controller";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

function Harness() {
  useEnvironmentPanelController();
  return null;
}

describe("useEnvironmentPanelController", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;
  const getCurrentGitBranch = vi.fn();

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);

    Object.defineProperty(window, "codeWave", {
      configurable: true,
      value: {
        getCurrentGitBranch,
      },
    });

    useChatStore.setState({
      projectPath: "/tmp/project",
      runtimeState: "ready",
      currentSessionId: "session-1",
      environmentPanel: createInitialEnvironmentPanelState(),
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    getCurrentGitBranch.mockReset();
    vi.useRealTimers();
  });

  it("loads branch state when a project path is present", async () => {
    getCurrentGitBranch.mockResolvedValue({
      ok: true,
      branchName: "main",
      isDetached: false,
      commitSha: null,
    });

    await act(async () => {
      root.render(<Harness />);
    });

    expect(getCurrentGitBranch).toHaveBeenCalledWith({ projectPath: "/tmp/project" });
  });

  it("expires a completed batch after its cooldown deadline", async () => {
    getCurrentGitBranch.mockResolvedValue({
      ok: true,
      branchName: "main",
      isDetached: false,
      commitSha: null,
    });

    useChatStore.getState().applyRuntimeEvent({
      type: "tool-start",
      toolName: "task",
      toolCallId: "task-1",
      args: { subagent_type: "executor", description: "Inspect layout" },
    });
    useChatStore.getState().applyRuntimeEvent({
      type: "tool-end",
      toolName: "task",
      toolCallId: "task-1",
      isError: false,
    });

    await act(async () => {
      root.render(<Harness />);
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_001);
    });

    expect(useChatStore.getState().environmentPanel.subagents.batchStatus).toBe("hidden");
  });
});
