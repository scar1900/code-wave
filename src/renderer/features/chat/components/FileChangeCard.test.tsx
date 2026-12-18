// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FileChangeCard } from "./FileChangeCard";
import type { FileChangeTimelineItem } from "../conversation-timeline";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

describe("FileChangeCard", () => {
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

  it("renders file path for edit", async () => {
    const item: FileChangeTimelineItem = {
      kind: "file-change",
      id: "fc1",
      toolCallId: "call_1",
      toolName: "edit",
      operation: "modified",
      filePath: "src/foo.ts",
      before: "const x = 1;",
      after: "const x = 2;",
      isError: false,
      completed: true,
      restored: false,
    };

    await act(async () => {
      root.render(<FileChangeCard item={item} />);
    });

    expect(container.querySelector(".file-change-path")?.textContent).toBe("src/foo.ts");
    expect(container.querySelector("article.file-change-card")).not.toBeNull();
  });

  it("renders for write tool calls", async () => {
    const item: FileChangeTimelineItem = {
      kind: "file-change",
      id: "fc2",
      toolCallId: "call_2",
      toolName: "write",
      operation: "added",
      filePath: "src/new.ts",
      after: "export const y = 3;",
      isError: false,
      completed: true,
      restored: false,
    };

    await act(async () => {
      root.render(<FileChangeCard item={item} />);
    });

    expect(container.querySelector(".file-change-row")).not.toBeNull();
    expect(container.querySelector(".file-change-path")?.textContent).toBe("src/new.ts");
  });

  it("shows failure status when isError is true", async () => {
    const item: FileChangeTimelineItem = {
      kind: "file-change",
      id: "fc3",
      toolCallId: "call_3",
      toolName: "edit",
      operation: "modified",
      filePath: "src/foo.ts",
      before: "a",
      after: "b",
      isError: true,
      errorDetail: "permission denied",
      completed: false,
      restored: false,
    };

    await act(async () => {
      root.render(<FileChangeCard item={item} />);
    });

    expect(container.querySelector("[data-error='true']")).not.toBeNull();
  });

  it("passes onActivate to FileChangeRow", async () => {
    const onActivate = vi.fn();
    const item: FileChangeTimelineItem = {
      kind: "file-change",
      id: "fc4",
      toolCallId: "call_4",
      toolName: "edit",
      operation: "modified",
      filePath: "src/bar.ts",
      after: "content",
      isError: false,
      completed: true,
      restored: false,
    };

    await act(async () => {
      root.render(<FileChangeCard item={item} onActivate={onActivate} />);
    });

    const btn = container.querySelector("button");
    expect(btn).not.toBeNull();

    await act(async () => {
      btn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onActivate).toHaveBeenCalledWith(item);
  });
});
