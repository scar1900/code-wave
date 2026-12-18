// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConversationTimeline } from "./ConversationTimeline";
import type { TimelineItem } from "../conversation-timeline";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

describe("ConversationTimeline", () => {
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

  it("renders messages, grouped tool calls, and file change groups in order", async () => {
    const timeline: TimelineItem[] = [
      { kind: "message", id: "u1", role: "user", text: "go", isStreaming: false },
      {
        kind: "context-read",
        id: "c1",
        toolCallId: "x1",
        toolName: "read",
        filePath: "/a",
        lineRange: "全文",
        isError: false,
      },
      {
        kind: "tool-call",
        id: "tc1",
        toolCallId: "x3",
        toolName: "bash",
        summary: "ls",
        isError: false,
      },
      {
        kind: "file-change",
        id: "f1",
        toolCallId: "x2",
        toolName: "edit",
        operation: "modified",
        filePath: "/a",
        before: "a",
        after: "b",
        isError: false,
        completed: true,
        restored: false,
      },
      {
        kind: "file-change",
        id: "f2",
        toolCallId: "x4",
        toolName: "edit",
        operation: "modified",
        filePath: "/b",
        before: "c",
        after: "d",
        isError: false,
        completed: true,
        restored: false,
      },
      { kind: "message", id: "a1", role: "assistant", text: "done", isStreaming: false },
    ];

    await act(async () => {
      root.render(<ConversationTimeline timeline={timeline} />);
    });

    const topLevelClasses = Array.from(container.children).map(
      (node) => (node as HTMLElement).className,
    );
    expect(topLevelClasses).toEqual([
      "message user",
      "tool-call-group",
      "file-change-group",
      "message agent",
      "file-change-summary",
    ]);

    const group = container.querySelector(".tool-call-group");
    expect(group).not.toBeNull();
    expect(group?.querySelector(".tool-call-row")).toBeNull();

    const fcGroup = container.querySelector(".file-change-group");
    expect(fcGroup).not.toBeNull();
    // File-change groups are collapsed by default.
    expect(fcGroup?.querySelectorAll(".file-change-row")).toHaveLength(0);

    const fcHeader = container.querySelector(".file-change-group-header");
    expect(fcHeader).not.toBeNull();

    await act(async () => {
      fcHeader?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(fcGroup?.querySelectorAll(".file-change-row")).toHaveLength(2);

    const header = container.querySelector(".tool-call-group-header");
    expect(header).not.toBeNull();

    await act(async () => {
      header?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(group?.querySelectorAll(".context-read-card")).toHaveLength(1);
    expect(group?.querySelectorAll(".tool-call-row")).toHaveLength(1);
  });

  it("shows one collapsed group for reads and commands separated by finished thinking", async () => {
    const timeline: TimelineItem[] = [
      {
        kind: "context-read", id: "r1", toolCallId: "x1", toolName: "read",
        filePath: "/a.ts", lineRange: "全文", isError: false, completed: true,
      },
      { kind: "thinking", id: "th1", contentIndex: 0, text: "", status: "final" },
      {
        kind: "tool-call", id: "tc1", toolCallId: "x2", toolName: "bash",
        summary: "ls", isError: false, completed: false,
      },
    ];
    await act(async () => {
      root.render(<ConversationTimeline timeline={timeline} runtimeState="streaming" />);
    });

    const groups = container.querySelectorAll(".tool-call-group");
    expect(groups).toHaveLength(1);
    expect(groups[0].getAttribute("data-running")).toBe("true");
    const header = groups[0].querySelector(".tool-call-group-header");
    expect(header?.getAttribute("aria-expanded")).toBe("false");
    await act(async () => {
      header?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(groups[0].querySelector(".context-read-card")).not.toBeNull();
    expect(groups[0].querySelector(".tool-call-row")).not.toBeNull();
  });

  it("expands a tool-call group when the header is clicked", async () => {
    const timeline: TimelineItem[] = [
      {
        kind: "tool-call",
        id: "tc1",
        toolCallId: "x1",
        toolName: "bash",
        summary: "ls",
        isError: false,
      },
    ];

    await act(async () => {
      root.render(<ConversationTimeline timeline={timeline} />);
    });

    const group = container.querySelector(".tool-call-group");
    expect(group?.querySelector(".tool-call-row")).toBeNull();

    const header = container.querySelector(".tool-call-group-header");
    expect(header).not.toBeNull();

    await act(async () => {
      header?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(group?.querySelector(".tool-call-row")).not.toBeNull();
  });

  it("shows ThinkingIndicator when streaming and no assistant content after last user message", async () => {
    const timeline: TimelineItem[] = [
      {
        kind: "message",
        id: "user-1",
        role: "user",
        text: "hello",
        isStreaming: false,
      },
    ];

    await act(async () => {
      root.render(
        <ConversationTimeline timeline={timeline} runtimeState="streaming" />,
      );
    });

    const indicator = container.querySelector(".thinking-indicator");
    expect(indicator).not.toBeNull();
    expect(indicator?.querySelector(".pixel-status-label")?.textContent).toBe("思考中");
    expect(indicator?.querySelectorAll(".pixel-dots > span")).toHaveLength(3);
  });

  it("hides ThinkingIndicator when there is assistant content after last user message", async () => {
    const timeline: TimelineItem[] = [
      {
        kind: "message",
        id: "user-1",
        role: "user",
        text: "hello",
        isStreaming: false,
      },
      {
        kind: "message",
        id: "assistant-1",
        role: "assistant",
        text: "hi there",
        isStreaming: true,
      },
    ];

    await act(async () => {
      root.render(
        <ConversationTimeline timeline={timeline} runtimeState="streaming" />,
      );
    });

    const indicator = container.querySelector(".thinking-indicator");
    expect(indicator).toBeNull();
  });

  it("hides ThinkingIndicator when runtimeState is not streaming", async () => {
    const timeline: TimelineItem[] = [
      {
        kind: "message",
        id: "user-1",
        role: "user",
        text: "hello",
        isStreaming: false,
      },
    ];

    await act(async () => {
      root.render(
        <ConversationTimeline timeline={timeline} runtimeState="ready" />,
      );
    });

    const indicator = container.querySelector(".thinking-indicator");
    expect(indicator).toBeNull();
  });

  it("hides ThinkingIndicator when timeline is empty", async () => {
    const timeline: TimelineItem[] = [];

    await act(async () => {
      root.render(
        <ConversationTimeline timeline={timeline} runtimeState="streaming" />,
      );
    });

    const indicator = container.querySelector(".thinking-indicator");
    expect(indicator).toBeNull();
  });

  it("hides ThinkingIndicator when tool call exists after last user message", async () => {
    const timeline: TimelineItem[] = [
      {
        kind: "message",
        id: "user-1",
        role: "user",
        text: "hello",
        isStreaming: false,
      },
      {
        kind: "tool-call",
        id: "tool-1",
        toolCallId: "tc-1",
        toolName: "read",
        summary: "reading file",
        isError: false,
      },
    ];

    await act(async () => {
      root.render(
        <ConversationTimeline timeline={timeline} runtimeState="streaming" />,
      );
    });

    const indicator = container.querySelector(".thinking-indicator");
    expect(indicator).toBeNull();
  });

  it("re-renders assistant message when text-delta extends an existing item", async () => {
    const initialTimeline: TimelineItem[] = [
      { kind: "message", id: "u1", role: "user", text: "go", isStreaming: false },
      {
        kind: "message",
        id: "a1",
        role: "assistant",
        text: "Hello",
        isStreaming: true,
      },
    ];

    await act(async () => {
      root.render(<ConversationTimeline timeline={initialTimeline} />);
    });

    const assistantBubble = container.querySelector(".message.agent .message-body");
    expect(assistantBubble?.textContent).toContain("Hello");

    const extendedTimeline: TimelineItem[] = [
      { kind: "message", id: "u1", role: "user", text: "go", isStreaming: false },
      {
        kind: "message",
        id: "a1",
        role: "assistant",
        text: "Hello world",
        isStreaming: true,
      },
    ];

    await act(async () => {
      root.render(<ConversationTimeline timeline={extendedTimeline} />);
    });

    const updatedBubble = container.querySelector(".message.agent .message-body");
    expect(updatedBubble?.textContent).toContain("Hello world");
    expect(updatedBubble?.textContent).not.toContain("HelloHello");
  });

  it("re-renders assistant message when isStreaming flips to false", async () => {
    const streamingTimeline: TimelineItem[] = [
      { kind: "message", id: "u1", role: "user", text: "go", isStreaming: false },
      {
        kind: "message",
        id: "a1",
        role: "assistant",
        text: "final answer",
        isStreaming: true,
      },
    ];

    await act(async () => {
      root.render(<ConversationTimeline timeline={streamingTimeline} />);
    });

    const finalizedTimeline: TimelineItem[] = [
      { kind: "message", id: "u1", role: "user", text: "go", isStreaming: false },
      {
        kind: "message",
        id: "a1",
        role: "assistant",
        text: "final answer",
        isStreaming: false,
      },
    ];

    await act(async () => {
      root.render(<ConversationTimeline timeline={finalizedTimeline} />);
    });

    const assistantBubble = container.querySelector(".message.agent .message-body");
    expect(assistantBubble?.textContent).toContain("final answer");
  });

  it("calls onFileChangeActivate when a completed file-change row is clicked", async () => {
    const onFileChangeActivate = vi.fn();
    const timeline: TimelineItem[] = [
      {
        kind: "file-change",
        id: "f1",
        toolCallId: "x1",
        toolName: "edit",
        operation: "modified",
        filePath: "/a",
        before: "a",
        after: "b",
        isError: false,
        completed: true,
        restored: false,
      },
    ];

    await act(async () => {
      root.render(
        <ConversationTimeline
          timeline={timeline}
          onFileChangeActivate={onFileChangeActivate}
        />,
      );
    });

    const fcHeader = container.querySelector(".file-change-group-header");
    expect(fcHeader).not.toBeNull();

    await act(async () => {
      fcHeader?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const btn = container.querySelector("button.file-change-row--clickable");
    expect(btn).not.toBeNull();

    await act(async () => {
      btn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onFileChangeActivate).toHaveBeenCalledTimes(1);
    expect(onFileChangeActivate).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "file-change", filePath: "/a" }),
    );
  });

  it("renders mixed edit/write/delete file changes as one group with operation counts", async () => {
    const timeline: TimelineItem[] = [
      {
        kind: "file-change",
        id: "f1",
        toolCallId: "x1",
        toolName: "write",
        operation: "added",
        filePath: "/new.txt",
        after: "",
        isError: false,
        completed: true,
        restored: false,
      },
      {
        kind: "file-change",
        id: "f2",
        toolCallId: "x2",
        toolName: "edit",
        operation: "modified",
        filePath: "/a",
        before: "a",
        after: "b",
        isError: false,
        completed: true,
        restored: false,
      },
      {
        kind: "file-change",
        id: "f3",
        toolCallId: "x3",
        toolName: "delete",
        operation: "deleted",
        filePath: "/old.txt",
        after: "",
        isError: false,
        completed: true,
        restored: false,
      },
    ];

    await act(async () => {
      root.render(<ConversationTimeline timeline={timeline} />);
    });

    const groups = container.querySelectorAll(".file-change-group");
    expect(groups).toHaveLength(1);

    const header = groups[0].querySelector(".file-change-group-header");
    expect(header).not.toBeNull();
    expect(header?.textContent).toContain("已新增 1 个文件");
    expect(header?.textContent).toContain("已修改 1 个文件");
    expect(header?.textContent).toContain("已删除 1 个文件");
  });

  it("calls onFileChangeActivate when a completed deleted row is clicked", async () => {
    const onFileChangeActivate = vi.fn();
    const timeline: TimelineItem[] = [
      {
        kind: "file-change",
        id: "f1",
        toolCallId: "x1",
        toolName: "delete",
        operation: "deleted",
        filePath: "/old.txt",
        after: "",
        isError: false,
        completed: true,
        restored: false,
      },
    ];

    await act(async () => {
      root.render(
        <ConversationTimeline
          timeline={timeline}
          onFileChangeActivate={onFileChangeActivate}
        />,
      );
    });

    const fcHeader = container.querySelector(".file-change-group-header");
    expect(fcHeader).not.toBeNull();

    await act(async () => {
      fcHeader?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const btn = container.querySelector("button.file-change-row--clickable");
    expect(btn).not.toBeNull();

    await act(async () => {
      btn?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onFileChangeActivate).toHaveBeenCalledTimes(1);
    expect(onFileChangeActivate).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "file-change",
        filePath: "/old.txt",
        operation: "deleted",
      }),
    );
  });

  it("renders a skill-state loaded item", async () => {
    const timeline: TimelineItem[] = [
      { kind: "skill-state", id: "ss1", phase: "loaded", skillName: "prj-required" },
    ];

    await act(async () => {
      root.render(<ConversationTimeline timeline={timeline} />);
    });

    const item = container.querySelector(".skill-state-item");
    expect(item).not.toBeNull();
    expect(item?.getAttribute("data-phase")).toBe("loaded");
    expect(item?.textContent).toContain("prj-required");
  });

  it("keeps the file change summary after the next user message arrives", async () => {
    const fileChange: TimelineItem = {
      kind: "file-change",
      id: "f1",
      toolCallId: "x1",
      toolName: "edit",
      operation: "modified",
      filePath: "/a.ts",
      before: "a",
      after: "b",
      isError: false,
      completed: true,
      restored: false,
    };

    const firstTurn: TimelineItem[] = [
      { kind: "message", id: "u1", role: "user", text: "go", isStreaming: false },
      fileChange,
      { kind: "message", id: "a1", role: "assistant", text: "done", isStreaming: false },
    ];

    await act(async () => {
      root.render(<ConversationTimeline timeline={firstTurn} />);
    });

    const summaryBefore = container.querySelector(".file-change-summary");
    expect(summaryBefore).not.toBeNull();
    expect(summaryBefore?.textContent).toContain("/a.ts");

    const secondTurn: TimelineItem[] = [
      ...firstTurn,
      { kind: "message", id: "u2", role: "user", text: "again", isStreaming: false },
    ];

    await act(async () => {
      root.render(<ConversationTimeline timeline={secondTurn} />);
    });

    const summaries = container.querySelectorAll(".file-change-summary");
    expect(summaries).toHaveLength(1);
    expect(summaries[0].textContent).toContain("/a.ts");
    expect(summaries[0].textContent).not.toContain("(empty)");
  });

  it("does not show a summary while the current turn is still streaming", async () => {
    const timeline: TimelineItem[] = [
      { kind: "message", id: "u1", role: "user", text: "go", isStreaming: false },
      {
        kind: "file-change",
        id: "f1",
        toolCallId: "x1",
        toolName: "edit",
        operation: "modified",
        filePath: "/a.ts",
        before: "a",
        after: "b",
        isError: false,
        completed: true,
        restored: false,
      },
      { kind: "message", id: "a1", role: "assistant", text: "half", isStreaming: true },
    ];

    await act(async () => {
      root.render(<ConversationTimeline timeline={timeline} />);
    });

    expect(container.querySelector(".file-change-summary")).toBeNull();
  });

  it("renders a turn-end marker with reason attribute and summary text", async () => {
    const timeline: TimelineItem[] = [
      { kind: "message", id: "u1", role: "user", text: "go", isStreaming: false },
      { kind: "message", id: "a1", role: "assistant", text: "done", isStreaming: false },
      {
        kind: "turn-end",
        id: "turn-1",
        startedAt: 1000,
        endedAt: 62000,
        endReason: "completed",
      },
    ];

    await act(async () => {
      root.render(<ConversationTimeline timeline={timeline} />);
    });

    const marker = container.querySelector(".turn-end");
    expect(marker).not.toBeNull();
    expect(marker?.getAttribute("data-reason")).toBe("completed");
    // zh-CN 文案：已完成 · 用时 1 分 1 秒 · <time>
    expect(marker?.textContent).toContain("已完成");
    expect(marker?.textContent).toContain("1 分 1 秒");
  });

  it("hides the thinking final item", async () => {
    const timeline: TimelineItem[] = [
      { kind: "message", id: "u1", role: "user", text: "go", isStreaming: false },
      {
        kind: "thinking",
        id: "th1",
        contentIndex: 0,
        text: "",
        status: "final",
        startedAt: 1000,
        endedAt: 4500,
      },
    ];

    await act(async () => {
      root.render(<ConversationTimeline timeline={timeline} />);
    });

    // 「思考 · N 秒」cell 在思考结束后不再保留（final 思考项不产生渲染项）。
    expect(container.querySelector(".thinking-preview")).toBeNull();
  });

  it("renders an aborted turn-end with its own label", async () => {
    const timeline: TimelineItem[] = [
      { kind: "message", id: "u1", role: "user", text: "go", isStreaming: false },
      {
        kind: "turn-end",
        id: "turn-1",
        startedAt: 1000,
        endedAt: 2000,
        endReason: "aborted",
      },
    ];

    await act(async () => {
      root.render(<ConversationTimeline timeline={timeline} />);
    });

    const marker = container.querySelector(".turn-end");
    expect(marker).not.toBeNull();
    expect(marker?.getAttribute("data-reason")).toBe("aborted");
    expect(marker?.textContent).toContain("已手动停止");
  });

  it("collapses a turn's work into a collapsed bar with the summary outside it", async () => {
    const timeline: TimelineItem[] = [
      { kind: "message", id: "u1", role: "user", text: "go", isStreaming: false },
      {
        kind: "tool-call",
        id: "tc1",
        toolCallId: "x3",
        toolName: "bash",
        summary: "ls",
        isError: false,
      },
      { kind: "message", id: "a1", role: "assistant", text: "done", isStreaming: false },
      {
        kind: "turn-end",
        id: "turn-1",
        startedAt: 1000,
        endedAt: 62000,
        endReason: "completed",
      },
    ];

    await act(async () => {
      root.render(<ConversationTimeline timeline={timeline} />);
    });

    const bar = container.querySelector(".turn-work");
    expect(bar).not.toBeNull();
    expect(bar?.getAttribute("data-reason")).toBe("completed");
    expect(bar?.getAttribute("data-expanded")).toBe("false");
    // zh-CN 文案：已工作 · 用时 1 分 1 秒
    expect(bar?.textContent).toContain("已工作");
    expect(bar?.textContent).toContain("1 分 1 秒");
    // 收起态：region 内容不渲染。
    expect(container.querySelector(".tool-call-group")).toBeNull();
    // summary 气泡留在栏外可见；有栏的回合不再渲染底部收尾行。
    expect(container.querySelector(".message.agent")?.textContent).toContain("done");
    expect(container.querySelector(".turn-end")).toBeNull();
  });

  it("expands and collapses a turn-work bar when its header is clicked", async () => {
    const timeline: TimelineItem[] = [
      { kind: "message", id: "u1", role: "user", text: "go", isStreaming: false },
      {
        kind: "tool-call",
        id: "tc1",
        toolCallId: "x3",
        toolName: "bash",
        summary: "ls",
        isError: false,
      },
      { kind: "message", id: "a1", role: "assistant", text: "done", isStreaming: false },
      {
        kind: "turn-end",
        id: "turn-1",
        startedAt: 1000,
        endedAt: 62000,
        endReason: "completed",
      },
    ];

    await act(async () => {
      root.render(<ConversationTimeline timeline={timeline} />);
    });

    const header = container.querySelector(".turn-work-header");
    expect(header).not.toBeNull();
    expect(header?.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector(".tool-call-group")).toBeNull();

    await act(async () => {
      header?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container.querySelector(".turn-work")?.getAttribute("data-expanded")).toBe("true");
    expect(container.querySelector(".turn-work-body .tool-call-group")).not.toBeNull();

    await act(async () => {
      header?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(container.querySelector(".turn-work")?.getAttribute("data-expanded")).toBe("false");
    expect(container.querySelector(".tool-call-group")).toBeNull();
  });

  it("does not stamp a settled history, then stamps only the appended row", async () => {
    const history: TimelineItem[] = [
      { kind: "message", id: "u1", role: "user", text: "go", isStreaming: false },
      { kind: "message", id: "a1", role: "assistant", text: "done", isStreaming: false },
    ];

    await act(async () => {
      root.render(<ConversationTimeline timeline={history} runtimeState="ready" />);
    });

    expect(container.querySelector("[data-enter='true']")).toBeNull();

    await act(async () => {
      root.render(
        <ConversationTimeline
          timeline={[
            ...history,
            { kind: "message", id: "u2", role: "user", text: "again", isStreaming: false },
          ]}
          runtimeState="streaming"
        />,
      );
    });

    const entered = container.querySelectorAll("[data-enter='true']");
    expect(entered).toHaveLength(1);
    expect(entered[0]?.textContent).toContain("again");
  });

  it("stamps only the current turn when a live timeline first mounts", async () => {
    const timeline: TimelineItem[] = [
      { kind: "message", id: "u1", role: "user", text: "old", isStreaming: false },
      { kind: "message", id: "a1", role: "assistant", text: "old reply", isStreaming: false },
      { kind: "message", id: "u2", role: "user", text: "now", isStreaming: false },
      { kind: "message", id: "a2", role: "assistant", text: "streaming", isStreaming: true },
    ];

    await act(async () => {
      root.render(<ConversationTimeline timeline={timeline} runtimeState="streaming" />);
    });

    expect(container.querySelector(".message.agent[data-streaming='true']")?.textContent).toContain(
      "streaming",
    );
    const entered = Array.from(container.querySelectorAll("[data-enter='true']")).map(
      (node) => node.textContent,
    );
    expect(entered.some((text) => text?.includes("old reply"))).toBe(false);
    expect(entered.some((text) => text?.includes("now"))).toBe(true);
    expect(entered.some((text) => text?.includes("streaming"))).toBe(true);
  });

  it("does not stamp a settled session that fully replaces the timeline", async () => {
    await act(async () => {
      root.render(
        <ConversationTimeline
          timeline={[{ kind: "message", id: "u1", role: "user", text: "one", isStreaming: false }]}
          runtimeState="streaming"
        />,
      );
    });
    expect(container.querySelector("[data-enter='true']")).not.toBeNull();

    await act(async () => {
      root.render(
        <ConversationTimeline
          timeline={[
            { kind: "message", id: "other-u", role: "user", text: "other", isStreaming: false },
            { kind: "message", id: "other-a", role: "assistant", text: "quiet", isStreaming: false },
          ]}
          runtimeState="ready"
        />,
      );
    });

    expect(container.querySelector("[data-enter='true']")).toBeNull();
  });

  it("shows a cast gauge on a tool group and a file group that are still running", async () => {
    const timeline: TimelineItem[] = [
      { kind: "message", id: "u1", role: "user", text: "go", isStreaming: false },
      {
        kind: "tool-call",
        id: "tc1",
        toolCallId: "call-1",
        toolName: "bash",
        summary: "ls",
        isError: false,
        completed: false,
      },
      {
        kind: "file-change",
        id: "fc1",
        toolCallId: "call-2",
        toolName: "edit",
        operation: "modified",
        filePath: "src/a.ts",
        after: "",
        isError: false,
        completed: false,
        restored: false,
      },
    ];

    await act(async () => {
      root.render(<ConversationTimeline timeline={timeline} runtimeState="streaming" />);
    });

    expect(container.querySelector(".tool-call-group")?.getAttribute("data-running")).toBe("true");
    expect(container.querySelector(".tool-call-group .pixel-gauge")).not.toBeNull();
    expect(container.querySelector(".file-change-group")?.getAttribute("data-running")).toBe("true");
    expect(container.querySelector(".file-change-group .pixel-gauge")).not.toBeNull();
  });
});
