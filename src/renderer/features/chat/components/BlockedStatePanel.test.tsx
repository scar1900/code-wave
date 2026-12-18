// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";
import { useChatStore } from "../chat-store";
import { BlockedStatePanel } from "./BlockedStatePanel";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

describe("BlockedStatePanel", () => {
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
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("renders expandable runtime error details", async () => {
    useChatStore.setState({
      appPhase: "runtime-error",
      runtimeState: "error",
      lastError: "Sidecar process exited (code=1)\nstack line 1\nstack line 2",
      projectId: "project-a",
      projectPath: "/tmp/project-a",
      currentAgentId: "default",
      currentSessionId: "session-a",
      pendingApproval: null,
      recentProjects: [],
      restoreTargetSessionFile: null,
      activeModelLabel: null,
      modelDirectoryConfigured: true,
      suggestedPromptKeys: ["inspect", "nextStep", "reviewBranch"],
      timeline: [],
      messages: [],
      selectedThinkingLevel: "medium",
      sessionList: [],
      sessionListExpanded: false,
      sessionListLoading: false,
      sessionListError: null,
      restoringSessionFile: null,
      restoreSessionError: null,
      pendingRestoredSessionOpen: false,
    });

    await act(async () => {
      root.render(<BlockedStatePanel />);
    });

    const details = container.querySelector("details");
    expect(details).not.toBeNull();
    expect(details?.textContent).toContain("查看错误详情");
    expect(details?.textContent).toContain("Sidecar process exited (code=1)");
  });
});
