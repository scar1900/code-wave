// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FileChangeGroup } from "./FileChangeGroup";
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
    after: "content",
    isError: false,
    completed: true,
    restored: false,
    ...overrides,
  };
}

describe("FileChangeGroup", () => {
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

  it("is collapsed by default and toggles on header click", async () => {
    const items = [
      makeItem({ id: "fc1" }),
      makeItem({ id: "fc2", filePath: "src/b.ts" }),
    ];

    await act(async () => {
      root.render(<FileChangeGroup items={items} />);
    });

    const header = container.querySelector(".file-change-group-header");
    expect(header?.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector(".file-change-group-arrow")?.textContent).toBe("▶");
    expect(container.querySelector(".file-change-group-body")).toBeNull();
    expect(container.querySelectorAll(".file-change-row")).toHaveLength(0);

    await act(async () => {
      header!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container.querySelector(".file-change-group-arrow")?.textContent).toBe("▼");
    expect(container.querySelector(".file-change-group-body")).not.toBeNull();
    expect(container.querySelectorAll(".file-change-row")).toHaveLength(2);
  });

  it("shows A/M/D counts in the header title for mixed operations", async () => {
    const items = [
      makeItem({ id: "fc1", operation: "added", toolName: "write", filePath: "src/new.ts" }),
      makeItem({ id: "fc2", operation: "modified", toolName: "edit", filePath: "src/a.ts" }),
      makeItem({ id: "fc3", operation: "deleted", toolName: "delete", filePath: "src/old.ts" }),
    ];

    await act(async () => {
      root.render(<FileChangeGroup items={items} />);
    });

    expect(container.querySelector(".file-change-group-label")?.textContent).toBe(
      "已新增 1 个文件 · 已修改 1 个文件 · 已删除 1 个文件",
    );
  });

  it("omits zero-count operations from the header title", async () => {
    const items = [
      makeItem({ id: "fc1", operation: "added", toolName: "write", filePath: "src/new.ts" }),
      makeItem({ id: "fc2", operation: "added", toolName: "write", filePath: "src/new2.ts" }),
      makeItem({ id: "fc3", operation: "deleted", toolName: "delete", filePath: "src/old.ts" }),
    ];

    await act(async () => {
      root.render(<FileChangeGroup items={items} />);
    });

    expect(container.querySelector(".file-change-group-label")?.textContent).toBe(
      "已新增 2 个文件 · 已删除 1 个文件",
    );
  });

  it("expands and collapses with Enter and Space keys", async () => {
    const items = [makeItem()];

    await act(async () => {
      root.render(<FileChangeGroup items={items} />);
    });

    const header = container.querySelector<HTMLElement>(".file-change-group-header")!;

    await act(async () => {
      header.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(container.querySelector(".file-change-row")).not.toBeNull();

    await act(async () => {
      header.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
    });
    expect(container.querySelector(".file-change-row")).toBeNull();
  });

  it("renders deduped A/M/D rows without a .file-change-card wrapper when expanded", async () => {
    const items = [
      makeItem({ id: "fc1", operation: "added", toolName: "write", filePath: "src/new.ts" }),
      makeItem({ id: "fc1", operation: "added", toolName: "write", filePath: "src/new.ts" }),
      makeItem({ id: "fc2", operation: "modified", toolName: "edit", filePath: "src/a.ts" }),
      makeItem({ id: "fc3", operation: "deleted", toolName: "delete", filePath: "src/old.ts" }),
    ];

    await act(async () => {
      root.render(<FileChangeGroup items={items} />);
    });

    await act(async () => {
      container.querySelector<HTMLElement>(".file-change-group-header")?.click();
    });

    const rows = container.querySelectorAll(".file-change-row");
    expect(rows).toHaveLength(3);
    expect(container.querySelector(".file-change-card")).toBeNull();

    const letters = Array.from(rows).map(
      (row) => row.querySelector(".file-change-icon")?.textContent,
    );
    expect(letters).toEqual(["A", "M", "D"]);
  });

  it("forwards onActivate to expanded rows", async () => {
    const onActivate = vi.fn();
    const items = [makeItem({ id: "fc1", filePath: "src/a.ts" })];

    await act(async () => {
      root.render(<FileChangeGroup items={items} onActivate={onActivate} />);
    });

    await act(async () => {
      container.querySelector<HTMLElement>(".file-change-group-header")?.click();
    });

    const rowBtn = container.querySelector("button.file-change-row--clickable");
    expect(rowBtn).not.toBeNull();

    await act(async () => {
      rowBtn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onActivate).toHaveBeenCalledTimes(1);
    expect(onActivate).toHaveBeenCalledWith(items[0]);
  });
});
