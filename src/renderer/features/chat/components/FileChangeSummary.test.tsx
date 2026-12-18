// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FileChangeSummary } from "./FileChangeSummary";
import type { FileChangeTimelineItem } from "../conversation-timeline";
import type { FileChangeCategory, FileChangeSummaryGroup } from "../file-change-summary";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

function makeItem(
  id: string,
  overrides: Partial<FileChangeTimelineItem> = {},
): FileChangeTimelineItem {
  return {
    kind: "file-change",
    id,
    toolCallId: `call_${id}`,
    toolName: "edit",
    operation: "modified",
    filePath: `src/${id}.ts`,
    after: "content",
    isError: false,
    completed: true,
    restored: false,
    ...overrides,
  };
}

function makeGroup(
  category: FileChangeCategory,
  added: FileChangeTimelineItem[] = [],
  modified: FileChangeTimelineItem[] = [],
  deleted: FileChangeTimelineItem[] = [],
): FileChangeSummaryGroup {
  return { category, added, modified, deleted };
}

describe("FileChangeSummary", () => {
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

  it("renders sections in document -> code -> other order", async () => {
    const groups = [
      makeGroup("document", [makeItem("doc-a", { operation: "added" })]),
      makeGroup("code", [makeItem("code-a", { operation: "added" })]),
      makeGroup("other", [makeItem("other-a", { operation: "added" })]),
    ];

    await act(async () => {
      root.render(<FileChangeSummary groups={groups} />);
    });

    const titles = [...container.querySelectorAll(".file-change-summary-section-title")].map(
      (el) => el.textContent,
    );
    expect(titles).toEqual(["文档", "代码文件", "其他"]);
  });

  it("renders added -> modified -> deleted blocks in order within each section", async () => {
    const groups = [
      makeGroup(
        "document",
        [makeItem("doc-add", { operation: "added" })],
        [makeItem("doc-mod", { operation: "modified" })],
        [makeItem("doc-del", { operation: "deleted", toolName: "delete" })],
      ),
      makeGroup(
        "code",
        [makeItem("code-add", { operation: "added" })],
        [makeItem("code-mod", { operation: "modified" })],
        [makeItem("code-del", { operation: "deleted", toolName: "delete" })],
      ),
      makeGroup(
        "other",
        [makeItem("other-add", { operation: "added" })],
        [makeItem("other-mod", { operation: "modified" })],
        [makeItem("other-del", { operation: "deleted", toolName: "delete" })],
      ),
    ];

    await act(async () => {
      root.render(<FileChangeSummary groups={groups} />);
    });

    const sections = container.querySelectorAll(".file-change-summary-section");
    expect(sections).toHaveLength(3);
    sections.forEach((section) => {
      const labels = [...section.querySelectorAll(".file-change-summary-block-label")].map(
        (el) => el.textContent,
      );
      expect(labels).toEqual(["新增文件", "编辑文件", "删除文件"]);
    });
  });

  it("skips empty operation blocks", async () => {
    const groups = [
      makeGroup(
        "document",
        [makeItem("doc-add", { operation: "added" })],
        [],
        [makeItem("doc-del", { operation: "deleted", toolName: "delete" })],
      ),
    ];

    await act(async () => {
      root.render(<FileChangeSummary groups={groups} />);
    });

    const labels = [...container.querySelectorAll(".file-change-summary-block-label")].map(
      (el) => el.textContent,
    );
    expect(labels).toEqual(["新增文件", "删除文件"]);
    expect(container.textContent).not.toContain("编辑文件");
  });

  it("renders one FileChangeCard per item with A/M/D operation letters", async () => {
    const groups = [
      makeGroup(
        "document",
        [makeItem("doc-add", { operation: "added", filePath: "docs/plan.md" })],
        [makeItem("doc-mod", { operation: "modified", filePath: "src/foo.ts" })],
        [makeItem("doc-del", { operation: "deleted", toolName: "delete", filePath: "old.ts" })],
      ),
    ];

    await act(async () => {
      root.render(<FileChangeSummary groups={groups} />);
    });

    const cards = container.querySelectorAll(".file-change-card");
    expect(cards).toHaveLength(3);
    const letters = [...container.querySelectorAll(".file-change-icon")].map(
      (el) => el.textContent,
    );
    expect(letters).toEqual(["A", "M", "D"]);
  });

  it("copies the file path on copy-button click without activating the card", async () => {
    const onActivate = vi.fn();
    const addedItem = makeItem("doc-add", { operation: "added", filePath: "docs/plan.md" });
    const modifiedItem = makeItem("doc-mod", { operation: "modified", filePath: "src/foo.ts" });
    const deletedItem = makeItem(
      "code-del",
      { operation: "deleted", toolName: "delete", filePath: "old.ts" },
    );
    const groups = [
      makeGroup("document", [addedItem], [modifiedItem]),
      makeGroup("code", [], [], [deletedItem]),
    ];

    await act(async () => {
      root.render(<FileChangeSummary groups={groups} onActivate={onActivate} />);
    });

    const copyBtns = container.querySelectorAll<HTMLButtonElement>(".file-change-copy-btn");
    expect(copyBtns).toHaveLength(3);

    for (const btn of copyBtns) {
      await act(async () => {
        btn.click();
      });
    }

    expect(writeText).toHaveBeenCalledTimes(3);
    expect(writeText).toHaveBeenCalledWith("docs/plan.md");
    expect(writeText).toHaveBeenCalledWith("src/foo.ts");
    expect(writeText).toHaveBeenCalledWith("old.ts");
    expect(onActivate).not.toHaveBeenCalled();
  });

  it("routes onActivate through every clickable row with the matching item", async () => {
    const addedItem = makeItem("doc-add", { operation: "added", filePath: "docs/plan.md" });
    const modifiedItem = makeItem("doc-mod", { operation: "modified", filePath: "src/foo.ts" });
    const deletedItem = makeItem(
      "doc-del",
      { operation: "deleted", toolName: "delete", filePath: "old.ts" },
    );
    const groups = [
      makeGroup("document", [addedItem], [modifiedItem], [deletedItem]),
    ];
    const onActivate = vi.fn();

    await act(async () => {
      root.render(<FileChangeSummary groups={groups} onActivate={onActivate} />);
    });

    const rows = container.querySelectorAll<HTMLElement>(".file-change-row");
    expect(rows).toHaveLength(3);
    rows.forEach((row) => expect(row.tagName).toBe("BUTTON"));

    await act(async () => {
      rows[0].click();
    });
    expect(onActivate).toHaveBeenCalledWith(addedItem);

    await act(async () => {
      rows[1].click();
    });
    expect(onActivate).toHaveBeenCalledWith(modifiedItem);

    await act(async () => {
      rows[2].click();
    });
    expect(onActivate).toHaveBeenCalledWith(deletedItem);

    expect(onActivate).toHaveBeenCalledTimes(3);
  });

  it("returns null for empty groups", async () => {
    await act(async () => {
      root.render(<FileChangeSummary groups={[]} />);
    });

    expect(container.querySelector(".file-change-summary")).toBeNull();
    expect(container.textContent).toBe("");
  });
});
