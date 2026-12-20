// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useChatStore } from "../chat-store";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";
import { useInspectorStore } from "@renderer/features/inspector/inspector-store";
import { PlanApprovalSheet } from "./PlanApprovalSheet";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

describe("PlanApprovalSheet", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;
  let sendMessage: ReturnType<typeof vi.fn>;
  let setSessionMode: ReturnType<typeof vi.fn>;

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

    useChatStore.setState({
      planAwaitingApproval: true,
      activeSessionHandle: "test-handle",
      runtimeState: "ready",
      appPhase: "ready",
      sessionControls: {
        primaryMode: "plan",
        goal: { enabled: false, objective: null },
        loop: { enabled: false, prompt: null, limitLabel: null },
        approvalPolicy: "approval",
        activePlanFilePath: null,
      },
    });

    sendMessage = vi.fn().mockResolvedValue({ ok: true });
    setSessionMode = vi.fn().mockResolvedValue({
      ok: true,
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
        sendMessage,
        setSessionMode,
        readProjectTextFile: vi.fn().mockResolvedValue({ ok: true, content: "# Plan" }),
        subscribeActiveHandleChanged: vi.fn(() => () => {}),
      },
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  it("renders nothing when planAwaitingApproval is false", async () => {
    useChatStore.setState({ planAwaitingApproval: false });
    await act(async () => {
      root.render(<PlanApprovalSheet />);
    });
    expect(container.querySelector(".composer-action-sheet")).toBeNull();
  });

  it("renders three action buttons when awaiting approval", async () => {
    await act(async () => {
      root.render(<PlanApprovalSheet />);
    });
    const buttons = container.querySelectorAll(".sheet-actions .sheet-btn");
    expect(buttons.length).toBe(3);
  });

  it("sends approved message and switches to build mode on approve click", async () => {
    await act(async () => {
      root.render(<PlanApprovalSheet />);
    });

    const approveButton = Array.from(
      container.querySelectorAll(".sheet-actions .sheet-btn"),
    ).find((b) => b.textContent?.includes("批准")) as HTMLButtonElement;

    await act(async () => {
      approveButton.click();
      await Promise.resolve();
    });

    expect(setSessionMode).toHaveBeenCalledWith("test-handle", { primaryMode: "build" });
    expect(sendMessage).toHaveBeenCalledWith(
      "test-handle",
      expect.objectContaining({ input: expect.stringContaining("[plan-approved]") }),
    );
    expect(useChatStore.getState().planAwaitingApproval).toBe(false);
  });

  it("queues approval feedback as a follow-up when the runtime is still streaming", async () => {
    useChatStore.setState({
      runtimeState: "streaming",
      appPhase: "streaming",
    });

    await act(async () => {
      root.render(<PlanApprovalSheet />);
    });

    const approveButton = Array.from(
      container.querySelectorAll(".sheet-actions .sheet-btn"),
    ).find((b) => b.textContent?.includes("批准")) as HTMLButtonElement;

    await act(async () => {
      approveButton.click();
      await Promise.resolve();
    });

    expect(sendMessage).toHaveBeenCalledWith(
      "test-handle",
      expect.objectContaining({
        input: expect.stringContaining("[plan-approved]"),
        streamingBehavior: "followUp",
      }),
    );
  });

  it("sends localized English approve and reject prompts in the en-US locale", async () => {
    useUiPreferencesStore.setState({ locale: "en-US" });

    await act(async () => {
      root.render(<PlanApprovalSheet />);
    });

    const approveButton = Array.from(
      container.querySelectorAll(".sheet-actions .sheet-btn"),
    ).find((b) => b.textContent?.includes("Approve")) as HTMLButtonElement;

    await act(async () => {
      approveButton.click();
      await Promise.resolve();
    });

    expect(sendMessage).toHaveBeenCalledWith(
      "test-handle",
      expect.objectContaining({
        input: expect.stringContaining("[plan-approved] Proceed with the plan above."),
      }),
    );
    const approveInput = sendMessage.mock.calls.at(-1)?.[1] as { input: string };
    expect(approveInput.input).not.toMatch(/[一-龥]/);

    sendMessage.mockClear();
    await act(async () => {
      useChatStore.setState({ planAwaitingApproval: true });
      root.render(<PlanApprovalSheet />);
    });

    const rejectButton = Array.from(
      container.querySelectorAll(".sheet-actions .sheet-btn"),
    ).find((b) => b.textContent?.includes("Reject")) as HTMLButtonElement;

    await act(async () => {
      rejectButton.click();
      await Promise.resolve();
    });

    expect(sendMessage).toHaveBeenCalledWith(
      "test-handle",
      expect.objectContaining({
        input: expect.stringContaining("[plan-rejected] The plan is not viable. Please re-plan."),
      }),
    );
    const rejectInput = sendMessage.mock.calls.at(-1)?.[1] as { input: string };
    expect(rejectInput.input).not.toMatch(/[一-龥]/);
  });

  it("sends Chinese approve prompt in the zh-CN locale", async () => {
    await act(async () => {
      root.render(<PlanApprovalSheet />);
    });

    const approveButton = Array.from(
      container.querySelectorAll(".sheet-actions .sheet-btn"),
    ).find((b) => b.textContent?.includes("批准")) as HTMLButtonElement;

    await act(async () => {
      approveButton.click();
      await Promise.resolve();
    });

    expect(sendMessage).toHaveBeenCalledWith(
      "test-handle",
      expect.objectContaining({
        input: expect.stringContaining("[plan-approved] 请按上述计划执行。"),
      }),
    );
  });

  it("displays the resolved full plan path when activePlanFilePath is a local:// reference", async () => {
    useChatStore.setState({
      projectPath: "/repo",
      sessionControls: {
        primaryMode: "plan",
        goal: { enabled: false, objective: null },
        loop: { enabled: false, prompt: null, limitLabel: null },
        approvalPolicy: "approval",
        activePlanFilePath: "local://PLAN.md",
      },
    });

    await act(async () => {
      root.render(<PlanApprovalSheet />);
    });

    const pathLink = container.querySelector(".plan-path-link");
    expect(pathLink).not.toBeNull();
    expect(pathLink?.textContent).toBe("/repo/.plans/local/PLAN.md");
  });

  it("opens the plan file preview in the right inspector when path is clicked", async () => {
    useChatStore.setState({
      projectPath: "/repo",
      sessionControls: {
        primaryMode: "plan",
        goal: { enabled: false, objective: null },
        loop: { enabled: false, prompt: null, limitLabel: null },
        approvalPolicy: "approval",
        activePlanFilePath: "local://PLAN.md",
      },
    });

    const openFilePreview = vi
      .spyOn(useInspectorStore.getState(), "openFilePreview")
      .mockImplementation(() => {});

    await act(async () => {
      root.render(<PlanApprovalSheet />);
    });

    const pathLink = container.querySelector(".plan-path-link") as HTMLButtonElement;
    expect(pathLink).not.toBeNull();

    await act(async () => {
      pathLink.click();
    });

    expect(openFilePreview).toHaveBeenCalledWith({
      projectPath: "/repo",
      filePath: "/repo/.plans/local/PLAN.md",
    });
  });
});
