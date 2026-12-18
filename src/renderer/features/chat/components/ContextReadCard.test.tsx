// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ContextReadCard } from "./ContextReadCard";
import type { ContextReadTimelineItem } from "../conversation-timeline";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

describe("ContextReadCard", () => {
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

  it("stays visible after completion instead of auto-hiding", async () => {
    const item: ContextReadTimelineItem = {
      kind: "context-read",
      id: "cr1",
      toolCallId: "x1",
      toolName: "read",
      filePath: "src/foo.ts",
      lineRange: "全文",
      completed: true,
      isError: false,
    };

    await act(async () => {
      root.render(<ContextReadCard item={item} />);
    });

    expect(container.querySelector(".context-read-card")).not.toBeNull();
  });

  it("renders the file-icon extension badge for the read file", async () => {
    const item: ContextReadTimelineItem = {
      kind: "context-read",
      id: "cr2",
      toolCallId: "x2",
      toolName: "read",
      filePath: "src/foo.ts",
      lineRange: "全文",
      completed: true,
      isError: false,
    };

    await act(async () => {
      root.render(<ContextReadCard item={item} />);
    });

    const icon = container.querySelector<HTMLElement>(".context-read-icon");
    expect(icon).not.toBeNull();
    expect(icon!.classList.contains("file-icon")).toBe(true);
    expect(icon!.classList.contains("file-icon-code")).toBe(true);
    expect(icon!.textContent).toBe("TS");
  });
});
