// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";
import { useChatStore } from "@renderer/features/chat/chat-store";
import { QueuedInputArea } from "./QueuedInputArea";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

describe("QueuedInputArea send now", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;
  let sendMessage: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);
    sendMessage = vi.fn().mockResolvedValue({ ok: true });

    useUiPreferencesStore.setState({
      locale: "zh-CN",
      view: "chat",
      lastProjectId: undefined,
    });

    useChatStore.setState({
      runtimeState: "streaming",
      appPhase: "streaming",
      activeSessionHandle: "handle-a",
      queuedMessages: [{ id: "queued-1", text: "keep going", createdAt: 1 }],
    });

    Object.defineProperty(window, "codeWave", {
      configurable: true,
      value: {
        ...window.codeWave,
        sendMessage,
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

  it("sends the queued message immediately and dequeues it on success", async () => {
    const images = [{ type: "image" as const, data: "YWJj", mimeType: "image/png" }];
    useChatStore.getState().clearQueuedMessages();
    useChatStore.getState().enqueueMessage("keep going", images);
    await act(async () => {
      root.render(<QueuedInputArea />);
    });

    const button = container.querySelector(".queue-send-now") as HTMLButtonElement;
    expect(button.disabled).toBe(false);

    await act(async () => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith(
      "handle-a",
      expect.objectContaining({
        input: "keep going",
        images,
        streamingBehavior: "steer",
      }),
    );

    const state = useChatStore.getState();
    expect(state.queuedMessages).toHaveLength(0);
    const last = state.timeline[state.timeline.length - 1];
    expect(last).toMatchObject({ kind: "message", role: "user", text: "keep going" });
  });

  it("keeps the queued message and shows the failure reason when sending fails", async () => {
    sendMessage.mockResolvedValue({ ok: false, reason: "boom" });

    await act(async () => {
      root.render(<QueuedInputArea />);
    });

    const button = container.querySelector(".queue-send-now") as HTMLButtonElement;

    await act(async () => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(useChatStore.getState().queuedMessages).toHaveLength(1);

    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("boom");
  });

  it("disables the send-now button for blank queued text", async () => {
    useChatStore.setState({
      queuedMessages: [{ id: "queued-1", text: "   ", createdAt: 1 }],
    });

    await act(async () => {
      root.render(<QueuedInputArea />);
    });

    const button = container.querySelector(".queue-send-now") as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });
});
