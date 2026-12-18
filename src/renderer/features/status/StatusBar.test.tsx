// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StatusBar } from "./StatusBar";

// Mock useT
vi.mock("@renderer/i18n/useT", () => ({
  useT: () => (key: string) => key,
}));

// Mock chat store
const mockChatState = {
  currentAgentId: "default",
  currentSessionId: "abc123",
};
vi.mock("@renderer/features/chat/chat-store", () => ({
  useChatStore: (selector?: (s: typeof mockChatState) => unknown) => selector ? selector(mockChatState) : mockChatState,
}));

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

describe("StatusBar", () => {
  let root: ReactDOM.Root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    document.body.innerHTML = "";
  });

  it("renders leading area", () => {
    act(() => {
      root.render(<StatusBar leading={<span data-testid="leading">Test</span>} />);
    });

    expect(document.querySelector(".topbar-leading")).not.toBeNull();
    expect(document.querySelector(".status")).toBeNull();
    expect(document.querySelector(".model-pill")).toBeNull();
  });
});
