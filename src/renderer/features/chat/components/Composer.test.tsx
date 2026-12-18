// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";
import { useChatStore } from "@renderer/features/chat/chat-store";
import { Composer } from "./Composer";
import { createEmptySessionModelOverrides } from "@shared/types/provider";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

describe("Composer busy state", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;
  let resolveSendMessage: ((value: { ok: true } | { ok: false; reason: string }) => void) | null;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);
    resolveSendMessage = null;

    useUiPreferencesStore.setState({
      locale: "zh-CN",
      view: "chat",
      lastProjectId: undefined,
    });

    useChatStore.setState({
      projectId: "project-a",
      projectPath: "/tmp/project-a",
      currentAgentId: "default",
      currentSessionId: "session-a",
      activeSessionHandle: "test-handle",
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
      composerDraft: {
        segments: [{ kind: "text", id: "text-0", text: "" }],
        selection: { segmentId: "text-0", offset: 0 },
        attachments: [],
      },
      composerCatalog: {
        slashCommands: [],
        roleAgents: [],
        loading: false,
        error: null,
      },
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
        getModelDirectory: vi.fn().mockResolvedValue({
          ok: true,
          providers: [
            {
              id: "provider-a",
              type: "openai-compatible",
              label: "DeepSeek",
              baseUrl: "https://proxy.example/v1",
              hasStoredApiKey: true,
              models: [
                {
                  id: "model-a",
                  modelName: "deepseek-chat",
                  modelLabel: "Chat",
                  contextSize: 64000,
                  defaultThinkingLevel: "medium",
                },
              ],
            },
          ],
          activeModelRef: { providerId: "provider-a", modelId: "model-a" },
          routing: { assignments: {} },
          isConfigured: true,
        }),
        setActiveModelRef: vi.fn().mockResolvedValue({ ok: true, switchedRuntime: false }),
        setPlanModelRef: vi.fn().mockResolvedValue({ ok: true, switchedRuntime: false }),
        sendMessage: vi.fn().mockImplementation(
          () =>
            new Promise<{ ok: true } | { ok: false; reason: string }>((resolve) => {
              resolveSendMessage = resolve;
            }),
        ),
        abortCurrentTurn: vi.fn().mockResolvedValue({ ok: true }),
        setSessionMode: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: {
            primaryMode: "plan",
            goal: { enabled: false, objective: null },
            loop: { enabled: false, prompt: null, limitLabel: null },
            approvalPolicy: "approval",
            activePlanFilePath: null,
          },
        }),
        setSessionGoal: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: {
            primaryMode: "build",
            goal: { enabled: false, objective: null },
            loop: { enabled: false, prompt: null, limitLabel: null },
            approvalPolicy: "approval",
            activePlanFilePath: null,
          },
        }),
        setSessionLoop: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: {
            primaryMode: "build",
            goal: { enabled: false, objective: null },
            loop: { enabled: false, prompt: null, limitLabel: null },
            approvalPolicy: "approval",
            activePlanFilePath: null,
          },
        }),
        setApprovalPolicy: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: {
            primaryMode: "build",
            goal: { enabled: false, objective: null },
            loop: { enabled: false, prompt: null, limitLabel: null },
            approvalPolicy: "approval",
            activePlanFilePath: null,
          },
        }),
        subscribeActiveHandleChanged: vi.fn(() => () => {}),
      },
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  function paste(files: File[], types = ["Files"]) {
    const event = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", { value: { files, types } });
    container.querySelector("textarea")!.dispatchEvent(event);
    return event.defaultPrevented;
  }

  it("sends clipboard pixels without a disk path, leaving ordinary text alone", async () => {
    const sendMessage = vi.fn().mockResolvedValue({ ok: true });
    Object.assign(window.codeWave, { getPathForFile: () => "", getPastedFilePaths: () => [], sendMessage });
    await act(async () => { root.render(<Composer />); });
    expect(paste([], ["text/plain"])).toBe(false);
    await act(async () => {
      expect(paste([new File(["abc"], "image.png", { type: "image/png" })])).toBe(true);
      await vi.waitFor(() => expect(useChatStore.getState().composerDraft.attachments).toHaveLength(1));
    });
    await act(async () => {
      container.querySelector("textarea")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(sendMessage).toHaveBeenCalledWith("test-handle", expect.objectContaining({
      input: expect.not.stringContaining("Attachments:"),
      images: [{ type: "image", mimeType: "image/png", data: "YWJj" }],
    }));
  });

  it("blocks premature submission and finishes the pending paste in its original session", async () => {
    const previous = useChatStore.getState();
    useChatStore.setState({ activeSessionHandle: null, sessionsById: {}, sessionTransitionFromHandle: null });
    const status = {
      projectId: "project-a", sessionId: "session-a", appPhase: "ready", runtimeState: "ready",
      modelOverrides: createEmptySessionModelOverrides(),
    } as const;
    useChatStore.getState().setActiveSession("test-handle", status);
    let finish!: (value: unknown) => void;
    const statAttachments = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    Object.assign(window.codeWave, { statAttachments, getPathForFile: () => "", getPastedFilePaths: () => ["/tmp/folder"] });
    await act(async () => { root.render(<Composer />); });
    await act(async () => {
      expect(paste([])).toBe(true);
      container.querySelector("textarea")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(statAttachments).toHaveBeenCalledWith({ paths: ["/tmp/folder"] });
    expect(window.codeWave.sendMessage).not.toHaveBeenCalled();
    expect(container.querySelector<HTMLButtonElement>(".composer-send-stop")!.disabled).toBe(true);
    await act(async () => { useChatStore.getState().setActiveSession("another-handle", { ...status, sessionId: "session-b" }); });
    await act(async () => {
      finish({ ok: true, stats: [{ path: "/tmp/folder", basename: "folder", category: "folder", sizeBytes: 0 }] });
    });
    expect(useChatStore.getState().composerDraft.attachments).toHaveLength(0);
    await act(async () => { useChatStore.getState().setActiveSession("test-handle"); });
    expect(useChatStore.getState().composerDraft.attachments[0]?.path).toBe("/tmp/folder");
    await act(async () => { useChatStore.setState(previous, true); });
  });

  it("marks the chat as streaming immediately after submit while the request is still pending", async () => {
    await act(async () => {
      root.render(<Composer />);
    });

    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;

    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )?.set;
      setValue?.call(textarea, "hello");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
      textarea.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const sendButton = container.querySelector(".composer-send-stop") as HTMLButtonElement;
    expect(sendButton.disabled).toBe(false);

    await act(async () => {
      sendButton.click();
    });

    expect(useChatStore.getState().appPhase).toBe("streaming");
    expect(useChatStore.getState().runtimeState).toBe("streaming");

    const queueButton = container.querySelector(".composer-send-queue") as HTMLButtonElement;
    expect(queueButton).not.toBeNull();

    await act(async () => {
      resolveSendMessage?.({ ok: true });
    });
  });

  it("opens an in-app goal sheet when the Goal control is clicked", async () => {
    await act(async () => {
      root.render(<Composer />);
    });

    const goalButton = container.querySelector(
      "[data-control='goal']",
    ) as HTMLButtonElement;

    await act(async () => {
      goalButton.click();
    });

    const actionSheet = document.body.querySelector(".modal-stage");
    const textarea = document.body.querySelector(
      ".goal-textarea",
    ) as HTMLTextAreaElement | null;

    expect(actionSheet).not.toBeNull();
    expect(textarea).not.toBeNull();
  });

  it("closes the context usage popup when clicking outside of it", async () => {
    useChatStore.setState({
      contextUsage: { usedTokens: 49600, totalTokens: 1000000, compressing: false },
    });

    await act(async () => {
      root.render(<Composer />);
    });

    const contextButton = container.querySelector(
      ".composer-context-button",
    ) as HTMLButtonElement | null;

    expect(contextButton).not.toBeNull();

    await act(async () => {
      contextButton?.click();
    });

    expect(container.querySelector(".context-usage-overlay")).not.toBeNull();

    await act(async () => {
      document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });

    expect(container.querySelector(".context-usage-overlay")).toBeNull();
  });

  it("shows controls by default in ready state without streaming attribute", async () => {
    await act(async () => {
      root.render(<Composer />);
    });

    const composerInner = container.querySelector(".composer-inner") as HTMLElement;
    expect(composerInner.getAttribute("data-streaming")).toBeNull();

    // Mode/permission pills, attach button, and send button all present
    expect(container.querySelector(".mode-pills")).not.toBeNull();
    expect(container.querySelector(".composer-send-stop")).not.toBeNull();
    expect(container.querySelector("[data-control='build']")).not.toBeNull();
  });

  it("hides controls with streaming attribute during generation but keeps DOM mounted", async () => {
    await act(async () => {
      root.render(<Composer />);
    });

    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;

    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )?.set;
      setValue?.call(textarea, "hello");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
      textarea.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const sendButton = container.querySelector(".composer-send-stop") as HTMLButtonElement;
    await act(async () => {
      sendButton.click();
    });

    // Streaming state active
    const composerInner = container.querySelector(".composer-inner") as HTMLElement;
    expect(composerInner.getAttribute("data-streaming")).toBe("true");

    // DOM stays mounted so send/stop logic still works - CSS controls visibility
    expect(container.querySelector(".mode-pills")).not.toBeNull();
    expect(container.querySelector(".composer-actions")).not.toBeNull();
    expect(container.querySelector(".composer-send-stop")).not.toBeNull();

    // Focusing the input area keeps controls mounted (CSS reveals via :focus-within)
    await act(async () => {
      textarea.focus();
    });
    expect(container.querySelector(".mode-pills")).not.toBeNull();
    expect(container.querySelector(".composer-actions")).not.toBeNull();

    await act(async () => {
      resolveSendMessage?.({ ok: true });
    });
  });

  it("restores controls to always-visible after streaming ends", async () => {
    useChatStore.setState({
      runtimeState: "streaming",
      appPhase: "streaming",
    });

    await act(async () => {
      root.render(<Composer />);
    });

    let composerInner = container.querySelector(".composer-inner") as HTMLElement;
    expect(composerInner.getAttribute("data-streaming")).toBe("true");

    await act(async () => {
      useChatStore.setState({ runtimeState: "ready", appPhase: "ready" });
    });

    composerInner = container.querySelector(".composer-inner") as HTMLElement;
    expect(composerInner.getAttribute("data-streaming")).toBeNull();
    expect(container.querySelector(".mode-pills")).not.toBeNull();
    expect(container.querySelector(".composer-actions")).not.toBeNull();
  });

  it("enqueues instead of sending when the runtime is already streaming", async () => {
    const sendMessage = vi.fn().mockResolvedValue({ ok: true });
    Object.defineProperty(window, "codeWave", {
      configurable: true,
      value: {
        ...window.codeWave,
        sendMessage,
      },
    });

    useChatStore.setState({
      runtimeState: "streaming",
      appPhase: "streaming",
      composerDraft: {
        segments: [{ kind: "text", id: "text-0", text: "keep going" }],
        selection: { segmentId: "text-0", offset: "keep going".length },
        attachments: [],
      },
      queuedMessages: [],
    });

    await act(async () => {
      root.render(<Composer />);
    });

    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;

    await act(async () => {
      textarea.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
      await Promise.resolve();
    });

    expect(sendMessage).not.toHaveBeenCalled();
    expect(useChatStore.getState().queuedMessages).toHaveLength(1);
    expect(useChatStore.getState().queuedMessages[0].text).toBe("keep going");
  });
});

describe("Plan mode model switching", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;

  function buildPlanDirectory() {
    return {
      ok: true as const,
      providers: [
        {
          id: "provider-a",
          type: "openai-compatible" as const,
          label: "DeepSeek",
          baseUrl: "https://proxy.example/v1",
          hasStoredApiKey: true,
          models: [
            {
              id: "model-a",
              modelName: "deepseek-chat",
              modelLabel: "Chat",
              contextSize: 64000,
              defaultThinkingLevel: "medium" as const,
            },
          ],
        },
        {
          id: "provider-b",
          type: "openai-compatible" as const,
          label: "DeepSeek",
          baseUrl: "https://proxy.example/v1",
          hasStoredApiKey: true,
          models: [
            {
              id: "model-plan",
              modelName: "deepseek-reasoner",
              modelLabel: "Reasoner",
              contextSize: 64000,
              defaultThinkingLevel: "high" as const,
            },
          ],
        },
      ],
      activeModelRef: { providerId: "provider-a", modelId: "model-a" },
      routing: {
        assignments: {
          plan: { providerId: "provider-b", modelId: "model-plan" },
        },
      },
      isConfigured: true,
    };
  }

  function buildNoPlanDirectory() {
    return {
      ok: true as const,
      providers: [
        {
          id: "provider-a",
          type: "openai-compatible" as const,
          label: "DeepSeek",
          baseUrl: "https://proxy.example/v1",
          hasStoredApiKey: true,
          models: [
            {
              id: "model-a",
              modelName: "deepseek-chat",
              modelLabel: "Chat",
              contextSize: 64000,
              defaultThinkingLevel: "medium" as const,
            },
          ],
        },
      ],
      activeModelRef: { providerId: "provider-a", modelId: "model-a" },
      routing: { assignments: {} },
      isConfigured: true,
    };
  }

  function getModelLabel(): string | null {
    const trigger = container.querySelector(
      ".cascading-model-picker .composer-select-trigger",
    ) as HTMLButtonElement | null;
    const label = trigger?.querySelector(".composer-select-trigger-label");
    const text = label?.textContent ?? null;
    // The cascading picker trigger shows "Provider / Model"; the model
    // selector label is the last segment.
    return text?.split(" / ").pop() ?? null;
  }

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

    useChatStore.setState({
      projectId: "project-a",
      projectPath: "/tmp/project-a",
      currentAgentId: "default",
      currentSessionId: "session-a",
      activeSessionHandle: "test-handle",
      runtimeState: "ready",
      appPhase: "ready",
      lastError: null,
      pendingApproval: null,
      recentProjects: [],
      restoreTargetSessionFile: null,
      activeModelLabel: "provider/model",
      modelDirectoryConfigured: true,
      suggestedPromptKeys: [],
      messages: [],
      timeline: [],
      selectedThinkingLevel: "medium",
      composerDraft: {
        segments: [{ kind: "text", id: "text-0", text: "" }],
        selection: { segmentId: "text-0", offset: 0 },
        attachments: [],
      },
      composerCatalog: {
        slashCommands: [],
        roleAgents: [],
        loading: false,
        error: null,
      },
      sessionControls: {
        primaryMode: "build",
        goal: { enabled: false, objective: null },
        loop: { enabled: false, prompt: null, limitLabel: null },
        approvalPolicy: "approval",
        activePlanFilePath: null,
      },
      queuedMessages: [],
    });
  });

  afterEach(() => {
    root.unmount();
    container.remove();
    vi.restoreAllMocks();
  });

  it("switches model selector to plan route model when entering plan mode", async () => {
    const getModelDirectory = vi.fn().mockResolvedValue(buildPlanDirectory());
    Object.defineProperty(window, "codeWave", {
      configurable: true,
      value: {
        getModelDirectory,
        setActiveModelRef: vi.fn().mockResolvedValue({ ok: true, switchedRuntime: false }),
        setPlanModelRef: vi.fn().mockResolvedValue({ ok: true, switchedRuntime: false }),
        sendMessage: vi.fn().mockResolvedValue({ ok: true }),
        abortCurrentTurn: vi.fn().mockResolvedValue({ ok: true }),
        setSessionMode: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: {
            primaryMode: "plan",
            goal: { enabled: false, objective: null },
            loop: { enabled: false, prompt: null, limitLabel: null },
            approvalPolicy: "approval",
            activePlanFilePath: null,
          },
        }),
        setSessionGoal: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: {
            primaryMode: "build",
            goal: { enabled: false, objective: null },
            loop: { enabled: false, prompt: null, limitLabel: null },
            approvalPolicy: "approval",
            activePlanFilePath: null,
          },
        }),
        setSessionLoop: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: {
            primaryMode: "build",
            goal: { enabled: false, objective: null },
            loop: { enabled: false, prompt: null, limitLabel: null },
            approvalPolicy: "approval",
            activePlanFilePath: null,
          },
        }),
        setApprovalPolicy: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: {
            primaryMode: "build",
            goal: { enabled: false, objective: null },
            loop: { enabled: false, prompt: null, limitLabel: null },
            approvalPolicy: "approval",
            activePlanFilePath: null,
          },
        }),
        subscribeActiveHandleChanged: vi.fn(() => () => {}),
      },
    });

    await act(async () => {
      root.render(<Composer />);
    });

    // Initially show build model
    expect(getModelLabel()).toBe("Chat");

    // Click Plan button
    const planButton = container.querySelector(
      "[data-control='plan']",
    ) as HTMLButtonElement;
    await act(async () => {
      planButton.click();
      await Promise.resolve();
    });

    // Model should switch to plan route model
    expect(getModelLabel()).toBe("Reasoner");
  });

  it("restores build model when switching back from plan mode", async () => {
    const getModelDirectory = vi.fn().mockResolvedValue(buildPlanDirectory());
    const planSessionControls = {
      primaryMode: "plan" as const,
      goal: { enabled: false as const, objective: null },
      loop: { enabled: false as const, prompt: null, limitLabel: null },
      approvalPolicy: "approval" as const,
      activePlanFilePath: null,
    };
    const buildSessionControls = {
      primaryMode: "build" as const,
      goal: { enabled: false as const, objective: null },
      loop: { enabled: false as const, prompt: null, limitLabel: null },
      approvalPolicy: "approval" as const,
      activePlanFilePath: null,
    };

    const setSessionMode = vi.fn().mockImplementation(
      async (_handle: string, input: { primaryMode: string }) => ({
        ok: true,
        sessionControls:
          input.primaryMode === "plan" ? planSessionControls : buildSessionControls,
      }),
    );

    Object.defineProperty(window, "codeWave", {
      configurable: true,
      value: {
        getModelDirectory,
        setActiveModelRef: vi.fn().mockResolvedValue({ ok: true, switchedRuntime: false }),
        setPlanModelRef: vi.fn().mockResolvedValue({ ok: true, switchedRuntime: false }),
        sendMessage: vi.fn().mockResolvedValue({ ok: true }),
        abortCurrentTurn: vi.fn().mockResolvedValue({ ok: true }),
        setSessionMode,
        setSessionGoal: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: buildSessionControls,
        }),
        setSessionLoop: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: buildSessionControls,
        }),
        setApprovalPolicy: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: buildSessionControls,
        }),
        subscribeActiveHandleChanged: vi.fn(() => () => {}),
      },
    });

    await act(async () => {
      root.render(<Composer />);
    });

    expect(getModelLabel()).toBe("Chat");

    // Switch to plan
    const planButton = container.querySelector(
      "[data-control='plan']",
    ) as HTMLButtonElement;
    await act(async () => {
      planButton.click();
      await Promise.resolve();
    });
    expect(getModelLabel()).toBe("Reasoner");

    // Switch back to build
    const buildButton = container.querySelector(
      "[data-control='build']",
    ) as HTMLButtonElement;
    await act(async () => {
      buildButton.click();
      await Promise.resolve();
    });
    expect(getModelLabel()).toBe("Chat");
  });

  it("does not change model when plan route is not configured", async () => {
    const getModelDirectory = vi.fn().mockResolvedValue(buildNoPlanDirectory());
    Object.defineProperty(window, "codeWave", {
      configurable: true,
      value: {
        getModelDirectory,
        setActiveModelRef: vi.fn().mockResolvedValue({ ok: true, switchedRuntime: false }),
        setPlanModelRef: vi.fn().mockResolvedValue({ ok: true, switchedRuntime: false }),
        sendMessage: vi.fn().mockResolvedValue({ ok: true }),
        abortCurrentTurn: vi.fn().mockResolvedValue({ ok: true }),
        setSessionMode: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: {
            primaryMode: "plan",
            goal: { enabled: false, objective: null },
            loop: { enabled: false, prompt: null, limitLabel: null },
            approvalPolicy: "approval",
            activePlanFilePath: null,
          },
        }),
        setSessionGoal: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: {
            primaryMode: "build",
            goal: { enabled: false, objective: null },
            loop: { enabled: false, prompt: null, limitLabel: null },
            approvalPolicy: "approval",
            activePlanFilePath: null,
          },
        }),
        setSessionLoop: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: {
            primaryMode: "build",
            goal: { enabled: false, objective: null },
            loop: { enabled: false, prompt: null, limitLabel: null },
            approvalPolicy: "approval",
            activePlanFilePath: null,
          },
        }),
        setApprovalPolicy: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: {
            primaryMode: "build",
            goal: { enabled: false, objective: null },
            loop: { enabled: false, prompt: null, limitLabel: null },
            approvalPolicy: "approval",
            activePlanFilePath: null,
          },
        }),
        subscribeActiveHandleChanged: vi.fn(() => () => {}),
      },
    });

    await act(async () => {
      root.render(<Composer />);
    });

    expect(getModelLabel()).toBe("Chat");

    const planButton = container.querySelector(
      "[data-control='plan']",
    ) as HTMLButtonElement;
    await act(async () => {
      planButton.click();
      await Promise.resolve();
    });

    // Model should stay the same since plan route is not configured
    expect(getModelLabel()).toBe("Chat");
  });

  it("restores build model after manual model change in plan mode", async () => {
    const getModelDirectory = vi.fn().mockResolvedValue(buildPlanDirectory());
    const planSessionControls = {
      primaryMode: "plan" as const,
      goal: { enabled: false as const, objective: null },
      loop: { enabled: false as const, prompt: null, limitLabel: null },
      approvalPolicy: "approval" as const,
      activePlanFilePath: null,
    };
    const buildSessionControls = {
      primaryMode: "build" as const,
      goal: { enabled: false as const, objective: null },
      loop: { enabled: false as const, prompt: null, limitLabel: null },
      approvalPolicy: "approval" as const,
      activePlanFilePath: null,
    };

    const setSessionMode = vi.fn().mockImplementation(
      async (_handle: string, input: { primaryMode: string }) => ({
        ok: true,
        sessionControls:
          input.primaryMode === "plan" ? planSessionControls : buildSessionControls,
      }),
    );
    const setPlanModelRef = vi.fn().mockResolvedValue({ ok: true, switchedRuntime: false });

    Object.defineProperty(window, "codeWave", {
      configurable: true,
      value: {
        getModelDirectory,
        setActiveModelRef: vi.fn().mockResolvedValue({ ok: true, switchedRuntime: false }),
        setPlanModelRef,
        sendMessage: vi.fn().mockResolvedValue({ ok: true }),
        abortCurrentTurn: vi.fn().mockResolvedValue({ ok: true }),
        setSessionMode,
        setSessionGoal: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: buildSessionControls,
        }),
        setSessionLoop: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: buildSessionControls,
        }),
        setApprovalPolicy: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: buildSessionControls,
        }),
        subscribeActiveHandleChanged: vi.fn(() => () => {}),
      },
    });

    await act(async () => {
      root.render(<Composer />);
    });

    expect(getModelLabel()).toBe("Chat");

    // Switch to plan
    const planButton = container.querySelector(
      "[data-control='plan']",
    ) as HTMLButtonElement;
    await act(async () => {
      planButton.click();
      await Promise.resolve();
    });
    expect(getModelLabel()).toBe("Reasoner");

    // In plan mode, manually switch back to the Chat model (provider-a).
    // The cascading picker has a single trigger: open it, hover the provider
    // in the left panel, then pick the model in the right panel.
    const pickerTrigger = container.querySelector(
      ".cascading-model-picker .composer-select-trigger",
    ) as HTMLButtonElement;
    await act(async () => {
      pickerTrigger.click();
      await Promise.resolve();
    });

    const providerOption = container.querySelector(
      '.cascading-model-picker-providers [data-value="provider-a"]',
    ) as HTMLButtonElement | null;
    expect(providerOption).not.toBeNull();
    await act(async () => {
      providerOption!.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      await Promise.resolve();
    });

    // The provider switch updates the model panel options; pick Chat.
    const chatOption = container.querySelector(
      '.cascading-model-picker-models [data-value="provider-a:model-a"]',
    ) as HTMLButtonElement | null;
    expect(chatOption).not.toBeNull();
    await act(async () => {
      chatOption!.click();
      await Promise.resolve();
    });

    expect(getModelLabel()).toBe("Chat");
    expect(setPlanModelRef).toHaveBeenCalledWith("test-handle", {
      planModelRef: { providerId: "provider-a", modelId: "model-a" },
    });

    // Now switch back to build
    const buildButton = container.querySelector(
      "[data-control='build']",
    ) as HTMLButtonElement;
    await act(async () => {
      buildButton.click();
      await Promise.resolve();
    });

    // Should restore the original build model (DeepSeek/Chat), not the plan-changed one
    expect(getModelLabel()).toBe("Chat");
  });

  it("keeps plan route model on window focus while in plan mode", async () => {
    const getModelDirectory = vi.fn().mockResolvedValue(buildPlanDirectory());
    Object.defineProperty(window, "codeWave", {
      configurable: true,
      value: {
        getModelDirectory,
        setActiveModelRef: vi.fn().mockResolvedValue({ ok: true, switchedRuntime: false }),
        setPlanModelRef: vi.fn().mockResolvedValue({ ok: true, switchedRuntime: false }),
        sendMessage: vi.fn().mockResolvedValue({ ok: true }),
        abortCurrentTurn: vi.fn().mockResolvedValue({ ok: true }),
        setSessionMode: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: {
            primaryMode: "plan",
            goal: { enabled: false, objective: null },
            loop: { enabled: false, prompt: null, limitLabel: null },
            approvalPolicy: "approval",
            activePlanFilePath: null,
          },
        }),
        setSessionGoal: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: {
            primaryMode: "build",
            goal: { enabled: false, objective: null },
            loop: { enabled: false, prompt: null, limitLabel: null },
            approvalPolicy: "approval",
            activePlanFilePath: null,
          },
        }),
        setSessionLoop: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: {
            primaryMode: "build",
            goal: { enabled: false, objective: null },
            loop: { enabled: false, prompt: null, limitLabel: null },
            approvalPolicy: "approval",
            activePlanFilePath: null,
          },
        }),
        setApprovalPolicy: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: {
            primaryMode: "build",
            goal: { enabled: false, objective: null },
            loop: { enabled: false, prompt: null, limitLabel: null },
            approvalPolicy: "approval",
            activePlanFilePath: null,
          },
        }),
        subscribeActiveHandleChanged: vi.fn(() => () => {}),
      },
    });

    await act(async () => {
      root.render(<Composer />);
    });

    // Switch to plan
    const planButton = container.querySelector(
      "[data-control='plan']",
    ) as HTMLButtonElement;
    await act(async () => {
      planButton.click();
      await Promise.resolve();
    });
    expect(getModelLabel()).toBe("Reasoner");

    // Simulate window focus
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });

    // Model should still be plan route model, not default
    expect(getModelLabel()).toBe("Reasoner");
  });

  it("applies the model's default thinking level when switching modes", async () => {
    const getModelDirectory = vi.fn().mockResolvedValue({
      ok: true as const,
      providers: [
        {
          id: "provider-a",
          type: "openai-compatible" as const,
          label: "DeepSeek",
          baseUrl: "https://proxy.example/v1",
          hasStoredApiKey: true,
          models: [
            {
              id: "model-a",
              modelName: "deepseek-chat",
              modelLabel: "Chat",
              contextSize: 64000,
              defaultThinkingLevel: "low" as const,
            },
          ],
        },
        {
          id: "provider-b",
          type: "openai-compatible" as const,
          label: "DeepSeek",
          baseUrl: "https://proxy.example/v1",
          hasStoredApiKey: true,
          models: [
            {
              id: "model-plan",
              modelName: "deepseek-reasoner",
              modelLabel: "Reasoner",
              contextSize: 64000,
              defaultThinkingLevel: "high" as const,
            },
          ],
        },
      ],
      activeModelRef: { providerId: "provider-a", modelId: "model-a" },
      routing: {
        assignments: {
          plan: { providerId: "provider-b", modelId: "model-plan" },
        },
      },
      isConfigured: true,
    });
    const planSessionControls = {
      primaryMode: "plan" as const,
      goal: { enabled: false as const, objective: null },
      loop: { enabled: false as const, prompt: null, limitLabel: null },
      approvalPolicy: "approval" as const,
      activePlanFilePath: null,
    };
    const buildSessionControls = {
      primaryMode: "build" as const,
      goal: { enabled: false as const, objective: null },
      loop: { enabled: false as const, prompt: null, limitLabel: null },
      approvalPolicy: "approval" as const,
      activePlanFilePath: null,
    };

    const setSessionMode = vi.fn().mockImplementation(
      async (_handle: string, input: { primaryMode: string }) => ({
        ok: true,
        sessionControls:
          input.primaryMode === "plan" ? planSessionControls : buildSessionControls,
      }),
    );

    Object.defineProperty(window, "codeWave", {
      configurable: true,
      value: {
        getModelDirectory,
        setActiveModelRef: vi.fn().mockResolvedValue({ ok: true, switchedRuntime: false }),
        setPlanModelRef: vi.fn().mockResolvedValue({ ok: true, switchedRuntime: false }),
        sendMessage: vi.fn().mockResolvedValue({ ok: true }),
        abortCurrentTurn: vi.fn().mockResolvedValue({ ok: true }),
        setSessionMode,
        setSessionGoal: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: buildSessionControls,
        }),
        setSessionLoop: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: buildSessionControls,
        }),
        setApprovalPolicy: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: buildSessionControls,
        }),
        subscribeActiveHandleChanged: vi.fn(() => () => {}),
      },
    });

    // Stale build-mode thinking level, as at app start.
    useChatStore.setState({ selectedThinkingLevel: "low" });

    await act(async () => {
      root.render(<Composer />);
    });
    expect(useChatStore.getState().selectedThinkingLevel).toBe("low");

    // Entering plan mode applies the plan route model's default thinking level.
    const planButton = container.querySelector(
      "[data-control='plan']",
    ) as HTMLButtonElement;
    await act(async () => {
      planButton.click();
      await Promise.resolve();
    });
    expect(useChatStore.getState().selectedThinkingLevel).toBe("high");

    // Returning to build mode restores the build model's thinking level.
    const buildButton = container.querySelector(
      "[data-control='build']",
    ) as HTMLButtonElement;
    await act(async () => {
      buildButton.click();
      await Promise.resolve();
    });
    expect(useChatStore.getState().selectedThinkingLevel).toBe("low");
  });
});

describe("Composer image generation toggle", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;
  let generateImage: ReturnType<typeof vi.fn>;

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

    useChatStore.setState({
      projectId: "project-a",
      projectPath: "/tmp/project-a",
      currentAgentId: "default",
      currentSessionId: "session-a",
      activeSessionHandle: "test-handle",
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
      imageGenerationEnabled: false,
      composerDraft: {
        segments: [{ kind: "text", id: "text-0", text: "" }],
        selection: { segmentId: "text-0", offset: 0 },
        attachments: [],
      },
      composerCatalog: {
        slashCommands: [],
        roleAgents: [],
        loading: false,
        error: null,
      },
      sessionControls: {
        primaryMode: "build",
        goal: { enabled: false, objective: null },
        loop: { enabled: false, prompt: null, limitLabel: null },
        approvalPolicy: "approval",
        activePlanFilePath: null,
      },
    });

    generateImage = vi.fn().mockResolvedValue({
      ok: true,
      images: [{ b64: "abc123", mimeType: "image/png", cachedPath: "/tmp/img.png" }],
    });

    Object.defineProperty(window, "codeWave", {
      configurable: true,
      value: {
        getModelDirectory: vi.fn().mockResolvedValue({
          ok: true,
          providers: [
            {
              id: "provider-a",
              type: "openai-compatible",
              label: "DeepSeek",
              baseUrl: "https://proxy.example/v1",
              hasStoredApiKey: true,
              models: [
                {
                  id: "model-a",
                  modelName: "deepseek-chat",
                  modelLabel: "Chat",
                  contextSize: 64000,
                  defaultThinkingLevel: "medium",
                },
              ],
            },
          ],
          activeModelRef: { providerId: "provider-a", modelId: "model-a" },
          routing: { assignments: {} },
          isConfigured: true,
        }),
        setActiveModelRef: vi.fn().mockResolvedValue({ ok: true, switchedRuntime: false }),
        setPlanModelRef: vi.fn().mockResolvedValue({ ok: true, switchedRuntime: false }),
        generateImage,
        setSessionMode: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: {
            primaryMode: "plan",
            goal: { enabled: false, objective: null },
            loop: { enabled: false, prompt: null, limitLabel: null },
            approvalPolicy: "approval",
            activePlanFilePath: null,
          },
        }),
        setSessionGoal: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: {
            primaryMode: "build",
            goal: { enabled: false, objective: null },
            loop: { enabled: false, prompt: null, limitLabel: null },
            approvalPolicy: "approval",
            activePlanFilePath: null,
          },
        }),
        setSessionLoop: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: {
            primaryMode: "build",
            goal: { enabled: false, objective: null },
            loop: { enabled: false, prompt: null, limitLabel: null },
            approvalPolicy: "approval",
            activePlanFilePath: null,
          },
        }),
        setApprovalPolicy: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: {
            primaryMode: "build",
            goal: { enabled: false, objective: null },
            loop: { enabled: false, prompt: null, limitLabel: null },
            approvalPolicy: "approval",
            activePlanFilePath: null,
          },
        }),
        subscribeActiveHandleChanged: vi.fn(() => () => {}),
        saveImageAsset: vi.fn().mockResolvedValue({ ok: true, savedPath: "/tmp/saved.png" }),
      },
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it("renders the image toggle checkbox in Build mode", async () => {
    await act(async () => {
      root.render(<Composer />);
    });

    const toggle = container.querySelector("[data-control='image']") as HTMLInputElement;
    expect(toggle).not.toBeNull();
    expect(toggle.disabled).toBe(false);
  });

  it("disables the image toggle checkbox in Plan mode", async () => {
    useChatStore.setState({
      sessionControls: {
        primaryMode: "plan",
        goal: { enabled: false, objective: null },
        loop: { enabled: false, prompt: null, limitLabel: null },
        approvalPolicy: "approval",
        activePlanFilePath: null,
      },
    });

    await act(async () => {
      root.render(<Composer />);
    });

    const toggle = container.querySelector("[data-control='image']") as HTMLInputElement;
    expect(toggle).not.toBeNull();
    expect(toggle.disabled).toBe(true);
  });

  it("calls generateImage instead of sendMessage when image toggle is active", async () => {
    useChatStore.setState({ imageGenerationEnabled: true });

    await act(async () => {
      root.render(<Composer />);
    });

    const toggle = container.querySelector("[data-control='image']") as HTMLInputElement;
    expect(toggle.checked).toBe(true);

    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;

    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )?.set;
      setValue?.call(textarea, "a crimson wave at sunset");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
      textarea.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const sendButton = container.querySelector(".composer-send-stop") as HTMLButtonElement;

    await act(async () => {
      sendButton.click();
    });

    expect(generateImage).toHaveBeenCalledWith({
      prompt: "a crimson wave at sunset",
      providerId: "provider-a",
      model: "deepseek-chat",
    });
  });

  it("references the last session image when the composer has no manual image", async () => {
    useChatStore.setState({
      imageGenerationEnabled: true,
      imageAutoReferenceEnabled: true,
      timeline: [
        {
          kind: "image",
          id: "img-prev",
          role: "assistant",
          b64: "prev",
          mimeType: "image/png",
          cachedPath: "/tmp/prev.png",
          isStreaming: false,
        },
      ],
      composerDraft: {
        segments: [{ kind: "text", id: "text-0", text: "a crimson wave at sunset" }],
        selection: { segmentId: "text-0", offset: 0 },
        attachments: [],
      },
    });

    await act(async () => {
      root.render(<Composer />);
    });

    const sendButton = container.querySelector(".composer-send-stop") as HTMLButtonElement;

    await act(async () => {
      sendButton.click();
    });

    expect(generateImage).toHaveBeenCalledTimes(1);
    const call = generateImage.mock.calls[0][0];
    expect(call.prompt).toBe("a crimson wave at sunset");
    expect(call.referenceImages).toEqual([
      { type: "image", data: "prev", mimeType: "image/png" },
    ]);
  });

  it("prefers the manual composer image over the last session image", async () => {
    useChatStore.setState({
      imageGenerationEnabled: true,
      imageAutoReferenceEnabled: true,
      timeline: [
        {
          kind: "image",
          id: "img-prev",
          role: "assistant",
          b64: "prev",
          mimeType: "image/png",
          cachedPath: "/tmp/prev.png",
          isStreaming: false,
        },
      ],
      composerDraft: {
        segments: [{ kind: "text", id: "text-0", text: "edit this" }],
        selection: { segmentId: "text-0", offset: 0 },
        attachments: [
          {
            id: "att-manual",
            path: "/tmp/manual.png",
            basename: "manual.png",
            category: "image-inline",
            mime: "image/png",
            sizeBytes: 100,
            imageData: "MANUAL",
          },
        ],
      },
    });

    await act(async () => {
      root.render(<Composer />);
    });

    const sendButton = container.querySelector(".composer-send-stop") as HTMLButtonElement;

    await act(async () => {
      sendButton.click();
    });

    expect(generateImage).toHaveBeenCalledTimes(1);
    const call = generateImage.mock.calls[0][0];
    expect(call.referenceImages).toEqual([
      { type: "image", data: "MANUAL", mimeType: "image/png" },
    ]);
  });

  it("omits reference images when auto-reference is disabled", async () => {
    useChatStore.setState({
      imageGenerationEnabled: true,
      imageAutoReferenceEnabled: false,
      timeline: [
        {
          kind: "image",
          id: "img-prev",
          role: "assistant",
          b64: "prev",
          mimeType: "image/png",
          cachedPath: "/tmp/prev.png",
          isStreaming: false,
        },
      ],
      composerDraft: {
        segments: [{ kind: "text", id: "text-0", text: "a crimson wave at sunset" }],
        selection: { segmentId: "text-0", offset: 0 },
        attachments: [],
      },
    });

    await act(async () => {
      root.render(<Composer />);
    });

    const sendButton = container.querySelector(".composer-send-stop") as HTMLButtonElement;

    await act(async () => {
      sendButton.click();
    });

    expect(generateImage).toHaveBeenCalledTimes(1);
    expect(generateImage.mock.calls[0][0].referenceImages).toBeUndefined();
  });
});

describe("Composer model picker", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;

  function buildMultiProviderDirectory() {
    return {
      ok: true as const,
      providers: [
        {
          id: "provider-a",
          type: "openai-compatible" as const,
          label: "DeepSeek",
          baseUrl: "https://proxy.example/v1",
          hasStoredApiKey: true,
          models: [
            {
              id: "model-a1",
              modelName: "deepseek-v3",
              modelLabel: "V3",
              contextSize: "200000",
              defaultThinkingLevel: "medium" as const,
            },
          ],
        },
        {
          id: "provider-b",
          type: "openai-compatible" as const,
          label: "OpenAI",
          baseUrl: "https://api.openai.com/v1",
          hasStoredApiKey: true,
          models: [
            {
              id: "model-b1",
              modelName: "gpt-4o",
              modelLabel: "GPT-4o",
              contextSize: "128000",
              defaultThinkingLevel: "high" as const,
            },
          ],
        },
      ],
      activeModelRef: { providerId: "provider-a", modelId: "model-a1" },
      routing: { assignments: { plan: null } },
      isConfigured: true,
      mainAgentOrchestrator: false,
      maxParallelSubagents: 3,
    };
  }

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

    useChatStore.setState({
      projectId: "project-a",
      projectPath: "/tmp/project-a",
      currentAgentId: "default",
      currentSessionId: "session-a",
      activeSessionHandle: "test-handle",
      runtimeState: "ready",
      appPhase: "ready",
      lastError: null,
      pendingApproval: null,
      recentProjects: [],
      restoreTargetSessionFile: null,
      activeModelLabel: "provider/model",
      modelDirectoryConfigured: true,
      suggestedPromptKeys: [],
      messages: [],
      timeline: [],
      selectedThinkingLevel: "medium",
      composerDraft: {
        segments: [{ kind: "text", id: "text-0", text: "" }],
        selection: { segmentId: "text-0", offset: 0 },
        attachments: [],
      },
      composerCatalog: {
        slashCommands: [],
        roleAgents: [],
        loading: false,
        error: null,
      },
      sessionControls: {
        primaryMode: "build",
        goal: { enabled: false, objective: null },
        loop: { enabled: false, prompt: null, limitLabel: null },
        approvalPolicy: "approval",
        activePlanFilePath: null,
      },
      queuedMessages: [],
    });

    Object.defineProperty(window, "codeWave", {
      configurable: true,
      value: {
        getModelDirectory: vi.fn().mockResolvedValue(buildMultiProviderDirectory()),
        setActiveModelRef: vi.fn().mockResolvedValue({ ok: true, switchedRuntime: false }),
        setPlanModelRef: vi.fn().mockResolvedValue({ ok: true, switchedRuntime: false }),
        sendMessage: vi.fn().mockResolvedValue({ ok: true }),
        abortCurrentTurn: vi.fn().mockResolvedValue({ ok: true }),
        setSessionMode: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: {
            primaryMode: "plan",
            goal: { enabled: false, objective: null },
            loop: { enabled: false, prompt: null, limitLabel: null },
            approvalPolicy: "approval",
            activePlanFilePath: null,
          },
        }),
        setSessionGoal: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: {
            primaryMode: "build",
            goal: { enabled: false, objective: null },
            loop: { enabled: false, prompt: null, limitLabel: null },
            approvalPolicy: "approval",
            activePlanFilePath: null,
          },
        }),
        setSessionLoop: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: {
            primaryMode: "build",
            goal: { enabled: false, objective: null },
            loop: { enabled: false, prompt: null, limitLabel: null },
            approvalPolicy: "approval",
            activePlanFilePath: null,
          },
        }),
        setApprovalPolicy: vi.fn().mockResolvedValue({
          ok: true,
          sessionControls: {
            primaryMode: "build",
            goal: { enabled: false, objective: null },
            loop: { enabled: false, prompt: null, limitLabel: null },
            approvalPolicy: "approval",
            activePlanFilePath: null,
          },
        }),
        subscribeActiveHandleChanged: vi.fn(() => () => {}),
      },
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it("renders provider and model selectors", async () => {
    await act(async () => {
      root.render(<Composer />);
    });

    expect(container.querySelector(".cascading-model-picker")).not.toBeNull();
    expect(
      container.querySelector(".cascading-model-picker .composer-select-trigger"),
    ).not.toBeNull();
  });

  it("provider selector includes add-provider action", async () => {
    await act(async () => {
      root.render(<Composer />);
    });

    const providerTrigger = container.querySelector(
      ".cascading-model-picker .composer-select-trigger",
    ) as HTMLButtonElement;
    expect(providerTrigger).not.toBeNull();

    await act(async () => {
      providerTrigger.click();
    });

    const menu = container.querySelector(".cascading-model-picker-panel");
    expect(menu).not.toBeNull();

    const addProviderOption = container.querySelector(
      '.cascading-model-picker-providers [data-value="__add-provider__"]',
    ) as HTMLButtonElement | null;
    expect(addProviderOption).not.toBeNull();
    expect(addProviderOption?.textContent).toContain("添加供应商");
    expect(addProviderOption?.querySelector("svg")).not.toBeNull();
    expect(
      container.querySelector(".cascading-model-picker-separator"),
    ).not.toBeNull();
  });

  it("does not show active state on add-provider action", async () => {
    await act(async () => {
      root.render(<Composer />);
    });

    const providerTrigger = container.querySelector(
      ".cascading-model-picker .composer-select-trigger",
    ) as HTMLButtonElement;

    await act(async () => {
      providerTrigger.click();
    });

    const addProviderOption = container.querySelector(
      '.cascading-model-picker-providers [data-value="__add-provider__"]',
    ) as HTMLButtonElement | null;
    expect(addProviderOption).not.toBeNull();
    expect(addProviderOption?.classList.contains("is-active")).toBe(false);
    expect(addProviderOption?.getAttribute("aria-selected")).toBeNull();
  });
});
