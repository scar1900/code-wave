// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FileChangeRow } from "./FileChangeRow";
import type { FileChangeTimelineItem } from "../conversation-timeline";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

function makeItem(
  overrides: Partial<FileChangeTimelineItem> = {},
): FileChangeTimelineItem {
  return {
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
    ...overrides,
  };
}

describe("FileChangeRow", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;
  const writeText = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);
    Object.assign(navigator, {
      clipboard: { writeText },
    });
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
    writeText.mockReset();
  });

  it("renders a clickable button with the complete file path when activation is available", async () => {
    const onActivate = vi.fn();
    const filePath = "src/renderer/features/chat/components/very-long-file-change-row-regression-name.tsx";
    const item = makeItem({ filePath });

    await act(async () => {
      root.render(<FileChangeRow item={item} onActivate={onActivate} />);
    });

    const btn = container.querySelector("button.file-change-row--clickable");
    expect(btn).not.toBeNull();
    expect(btn?.getAttribute("type")).toBe("button");
    expect(btn?.hasAttribute("disabled")).toBe(false);
    expect(btn?.getAttribute("aria-disabled")).toBeNull();
    expect(btn?.classList.contains("file-change-row--clickable")).toBe(true);
    expect(btn?.querySelector(".file-change-path")?.textContent).toBe(filePath);
    expect(btn?.getAttribute("data-completed")).toBe("true");
    expect(btn?.getAttribute("data-error")).toBe("false");
    expect(btn?.getAttribute("data-operation")).toBe("modified");

    await act(async () => {
      btn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onActivate).toHaveBeenCalledTimes(1);
    expect(onActivate).toHaveBeenCalledWith(item);
  });

  it("renders a static row with the complete file path when not completed", async () => {
    const onActivate = vi.fn();
    const filePath = "src/renderer/features/chat/components/very-long-file-change-row-regression-name.tsx";
    const item = makeItem({ completed: false, filePath });

    await act(async () => {
      root.render(<FileChangeRow item={item} onActivate={onActivate} />);
    });

    expect(container.querySelector("button.file-change-row--clickable")).toBeNull();
    const row = container.querySelector("div.file-change-row");
    expect(row).not.toBeNull();
    expect(row?.classList.contains("file-change-row--clickable")).toBe(false);
    expect(row?.querySelector(".file-change-path")?.textContent).toBe(filePath);
  });

  it("renders as a div when errored", async () => {
    const onActivate = vi.fn();
    const item = makeItem({ isError: true });

    await act(async () => {
      root.render(<FileChangeRow item={item} onActivate={onActivate} />);
    });

    expect(container.querySelector("button.file-change-row--clickable")).toBeNull();
    expect(container.querySelector("div.file-change-row")).not.toBeNull();
  });

  it("renders as a div when onActivate is not provided", async () => {
    const item = makeItem();

    await act(async () => {
      root.render(<FileChangeRow item={item} />);
    });

    expect(container.querySelector("button.file-change-row--clickable")).toBeNull();
    expect(container.querySelector("div.file-change-row")).not.toBeNull();
  });

  it("shows '已应用' status when completed and not errored", async () => {
    const item = makeItem({ completed: true, isError: false });

    await act(async () => {
      root.render(<FileChangeRow item={item} />);
    });

    expect(container.querySelector(".file-change-status")?.textContent).toBe("已应用");
  });

  it("shows '失败' status when errored", async () => {
    const item = makeItem({ isError: true, errorDetail: "permission denied" });

    await act(async () => {
      root.render(<FileChangeRow item={item} />);
    });

    expect(container.querySelector(".file-change-status")?.textContent).toBe("失败");
  });

  it("shows '运行中' status when not completed and not errored", async () => {
    const item = makeItem({ completed: false, isError: false });

    await act(async () => {
      root.render(<FileChangeRow item={item} />);
    });

    expect(container.querySelector(".file-change-status")?.textContent).toBe("运行中");
  });

  it("shows 'A' letter and data-operation for added operations", async () => {
    const item = makeItem({ operation: "added", toolName: "write" });

    await act(async () => {
      root.render(<FileChangeRow item={item} />);
    });

    const icon = container.querySelector(".file-change-icon");
    expect(icon?.textContent).toBe("A");
    expect(icon?.classList.contains("file-change-icon--added")).toBe(true);
    expect(container.querySelector(".file-change-row")?.getAttribute("data-operation")).toBe(
      "added",
    );
  });

  it("shows 'M' letter and data-operation for modified operations", async () => {
    const item = makeItem({ operation: "modified", toolName: "edit" });

    await act(async () => {
      root.render(<FileChangeRow item={item} />);
    });

    const icon = container.querySelector(".file-change-icon");
    expect(icon?.textContent).toBe("M");
    expect(icon?.classList.contains("file-change-icon--modified")).toBe(true);
    expect(container.querySelector(".file-change-row")?.getAttribute("data-operation")).toBe(
      "modified",
    );
  });

  it("shows 'D' letter and data-operation for deleted operations", async () => {
    const item = makeItem({ operation: "deleted", toolName: "delete" });

    await act(async () => {
      root.render(<FileChangeRow item={item} />);
    });

    const icon = container.querySelector(".file-change-icon");
    expect(icon?.textContent).toBe("D");
    expect(icon?.classList.contains("file-change-icon--deleted")).toBe(true);
    expect(container.querySelector(".file-change-row")?.getAttribute("data-operation")).toBe(
      "deleted",
    );
  });

  it("placeholder path (edit) is not clickable even when completed", async () => {
    const onActivate = vi.fn();
    const item = makeItem({ completed: true, isError: false, filePath: "(edit)" });

    await act(async () => {
      root.render(<FileChangeRow item={item} onActivate={onActivate} />);
    });

    expect(container.querySelector("button.file-change-row--clickable")).toBeNull();
    const row = container.querySelector("div.file-change-row");
    expect(row).not.toBeNull();
    expect(row?.classList.contains("file-change-row--clickable")).toBe(false);
  });

  it("deleted row completed and not errored is a clickable button", async () => {
    const onActivate = vi.fn();
    const item = makeItem({
      operation: "deleted",
      toolName: "delete",
      completed: true,
      isError: false,
      filePath: "src/removed.ts",
    });

    await act(async () => {
      root.render(<FileChangeRow item={item} onActivate={onActivate} />);
    });

    const btn = container.querySelector("button.file-change-row--clickable");
    expect(btn).not.toBeNull();
    expect(btn?.getAttribute("data-operation")).toBe("deleted");

    await act(async () => {
      btn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onActivate).toHaveBeenCalledTimes(1);
    expect(onActivate).toHaveBeenCalledWith(item);
  });

  it("shows file path", async () => {
    const item = makeItem({ filePath: "src/bar.ts" });

    await act(async () => {
      root.render(<FileChangeRow item={item} />);
    });

    expect(container.querySelector(".file-change-path")?.textContent).toBe("src/bar.ts");
  });

  it("shows chevron when clickable", async () => {
    const item = makeItem();

    await act(async () => {
      root.render(<FileChangeRow item={item} onActivate={vi.fn()} />);
    });

    expect(container.querySelector(".file-change-chevron")).not.toBeNull();
  });

  it("does not show chevron when not clickable", async () => {
    const item = makeItem({ completed: false });

    await act(async () => {
      root.render(<FileChangeRow item={item} onActivate={vi.fn()} />);
    });
    expect(container.querySelector(".file-change-chevron")).toBeNull();
  });

  it("renders copy button and copies path on click", async () => {
    const filePath = "src/features/chat/components/FileChangeRow.tsx";
    const item = makeItem({ filePath });

    await act(async () => {
      root.render(<FileChangeRow item={item} />);
    });

    const copyBtn = container.querySelector<HTMLButtonElement>(".file-change-copy-btn");
    expect(copyBtn).not.toBeNull();

    await act(async () => {
      copyBtn!.click();
    });

    expect(writeText).toHaveBeenCalledWith(filePath);
  });

  it("copy click does not trigger onActivate", async () => {
    const onActivate = vi.fn();
    const item = makeItem({ completed: true, isError: false });

    await act(async () => {
      root.render(<FileChangeRow item={item} onActivate={onActivate} />);
    });

    const copyBtn = container.querySelector<HTMLButtonElement>(".file-change-copy-btn");
    expect(copyBtn).not.toBeNull();

    await act(async () => {
      copyBtn!.click();
    });

    expect(onActivate).not.toHaveBeenCalled();
  });
});
