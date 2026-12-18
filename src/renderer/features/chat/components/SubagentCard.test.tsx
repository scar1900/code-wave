// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SubagentCard } from "./SubagentCard";
import type { SubagentTimelineItem } from "../conversation-timeline";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

function makeSubagentItem(
  overrides: Partial<SubagentTimelineItem> = {},
): SubagentTimelineItem {
  return {
    kind: "subagent",
    id: "sa1",
    toolCallId: "call_1",
    subagentName: "CodeReader",
    taskName: "Read source files",
    description: "Reading project files",
    status: "completed",
    preview: "",
    previewKind: "text",
    lastUpdatedAt: Date.now(),
    result: "",
    timeline: [],
    ...overrides,
  };
}

describe("SubagentCard", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("renders running item with status badge, preview text but no preview block", async () => {
    const item = makeSubagentItem({
      status: "running",
      preview: "reading foo.ts",
      previewKind: "tool",
    });

    await act(async () => {
      root.render(<SubagentCard item={item} />);
    });

    expect(container.querySelector(".subagent-card-name")?.textContent).toBe("CodeReader");
    expect(container.querySelector(".subagent-card-task")?.textContent).toBe("Read source files");
    expect(container.querySelector(".subagent-card-spinner")).not.toBeNull();
    expect(container.querySelector('.subagent-status[data-status="running"]')?.textContent).toContain("运行中");
    expect(container.querySelector(".subagent-card-preview")).toBeNull();
  });

  it("completed item with result has no result block", async () => {
    const item = makeSubagentItem({
      status: "completed",
      result: "line1\nline2",
    });

    await act(async () => {
      root.render(<SubagentCard item={item} />);
    });

    expect(container.querySelector(".subagent-card-result")).toBeNull();
  });

  it("error item shows error status badge with an SVG icon", async () => {
    const item = makeSubagentItem({
      status: "error",
    });

    await act(async () => {
      root.render(<SubagentCard item={item} />);
    });

    const status = container.querySelector('.subagent-status[data-status="error"]');
    expect(status).not.toBeNull();
    expect(status?.querySelector("svg")).not.toBeNull();
    expect(status?.textContent).toContain("出错");
  });

  it("shows a chevron only when clickable (onActivate provided)", async () => {
    const item = makeSubagentItem({
      status: "completed",
    });

    await act(async () => {
      root.render(<SubagentCard item={item} />);
    });
    expect(container.querySelector(".subagent-card-chevron")).toBeNull();

    await act(async () => {
      root.render(<SubagentCard item={item} onActivate={() => {}} />);
    });
    expect(container.querySelector(".subagent-card-chevron")).not.toBeNull();
    expect(container.querySelector(".subagent-card-chevron")?.getAttribute("aria-hidden")).toBe("true");
  });
});
