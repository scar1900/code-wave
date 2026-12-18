import { describe, expect, it } from "vitest";
import {
  collapseRepeatedOperations,
  dedupeFileChangeItems,
  getFileChangeGroupStats,
  groupKey,
  groupTimelineForRender,
  getToolGroupCategories,
} from "./timeline-grouping";
import type {
  ContextReadTimelineItem,
  FileChangeTimelineItem,
  MessageTimelineItem,
  SkillStateTimelineItem,
  SubagentTimelineItem,
  ThinkingTimelineItem,
  TimelineItem,
  ToolCallTimelineItem,
} from "../conversation-timeline";
import type { RenderItem, ToolLikeItem } from "./timeline-grouping";

describe("groupTimelineForRender", () => {
  function userMessage(id: string): MessageTimelineItem {
    return { kind: "message", id, role: "user", text: "go", isStreaming: false };
  }

  function assistantMessage(id: string, isStreaming = false): MessageTimelineItem {
    return { kind: "message", id, role: "assistant", text: "done", isStreaming };
  }

  function toolCall(id: string, toolName = "bash"): ToolCallTimelineItem {
    return {
      kind: "tool-call",
      id,
      toolCallId: `call_${id}`,
      toolName,
      summary: id,
      isError: false,
    };
  }

  function thinkingItem(
    id: string,
    status: "streaming" | "final",
    contentIndex: number,
    text = "pondering",
  ): ThinkingTimelineItem {
    return { kind: "thinking", id, contentIndex, text, status };
  }

  function fileChange(
    id: string,
    filePath = "src/foo.ts",
    overrides: Partial<FileChangeTimelineItem> = {},
  ): FileChangeTimelineItem {
    return {
      kind: "file-change", id, toolCallId: "call",
      toolName: "edit", filePath, after: "", isError: false, completed: true, restored: false,
      operation: "modified",
      ...overrides,
    };
  }

  const block = (content: string) =>
    `<code-wave-changed-files>${content}</code-wave-changed-files>`;

  function subagentItem(
    id: string,
    result: string,
    overrides: Partial<SubagentTimelineItem> = {},
  ): SubagentTimelineItem {
    return {
      kind: "subagent",
      id,
      toolCallId: `call_${id}`,
      subagentName: "task",
      taskName: "DoWork",
      description: "work",
      status: "completed",
      preview: "",
      previewKind: "description",
      lastUpdatedAt: 0,
      result,
      timeline: [],
      ...overrides,
    };
  }

  it("returns an empty array for an empty timeline", () => {
    expect(groupTimelineForRender([])).toEqual([]);
  });

  it("keeps a single user message untouched", () => {
    const timeline: TimelineItem[] = [
      { kind: "message", id: "u1", role: "user", text: "hi", isStreaming: false },
    ];
    const result = groupTimelineForRender(timeline);
    expect(result).toEqual([{ kind: "message", item: timeline[0] }]);
  });

  it("groups consecutive tool-call and context-read items", () => {
    const timeline: TimelineItem[] = [
      {
        kind: "tool-call",
        id: "tc1",
        toolCallId: "x1",
        toolName: "bash",
        summary: "ls",
        isError: false,
      },
      {
        kind: "context-read",
        id: "cr1",
        toolCallId: "x2",
        toolName: "read",
        filePath: "/a.ts",
        lineRange: "全文",
        isError: false,
      },
    ];
    const result = groupTimelineForRender(timeline);
    expect(result).toHaveLength(1);
    expect(result[0]).toEqual({ kind: "tool-group", items: timeline });
  });

  it("groups consecutive file-changes into a single file-change-group", () => {
    const edit1: TimelineItem = {
      kind: "file-change",
      id: "fc1",
      toolCallId: "x1",
      toolName: "edit",
      operation: "modified",
      filePath: "/a.ts",
      after: "a",
      isError: false,
      completed: false,
      restored: false,
    };
    const edit2: TimelineItem = {
      kind: "file-change",
      id: "fc2",
      toolCallId: "x2",
      toolName: "edit",
      operation: "modified",
      filePath: "/b.ts",
      after: "b",
      isError: false,
      completed: false,
      restored: false,
    };
    const result = groupTimelineForRender([edit1, edit2]);
    expect(result).toHaveLength(1);
    expect(result[0]).toEqual({
      kind: "file-change-group",
      items: [edit1, edit2],
    });
  });

  it("merges mixed edit/write/delete file-changes into one group", () => {
    const edit: TimelineItem = {
      kind: "file-change",
      id: "fc1",
      toolCallId: "x1",
      toolName: "edit",
      operation: "modified",
      filePath: "/a.ts",
      after: "a",
      isError: false,
      completed: false,
      restored: false,
    };
    const write: TimelineItem = {
      kind: "file-change",
      id: "fc2",
      toolCallId: "x2",
      toolName: "write",
      operation: "added",
      filePath: "/new.ts",
      after: "export const x = 1;",
      isError: false,
      completed: false,
      restored: false,
    };
    const del: TimelineItem = {
      kind: "file-change",
      id: "fc3",
      toolCallId: "x3",
      toolName: "delete",
      operation: "deleted",
      filePath: "/old.ts",
      after: "",
      isError: false,
      completed: false,
      restored: false,
    };
    const result = groupTimelineForRender([edit, write, del]);
    expect(result).toHaveLength(1);
    expect(result[0]).toEqual({
      kind: "file-change-group",
      items: [edit, write, del],
    });
  });

  it("splits file-change groups around tool calls and messages", () => {
    const tool: TimelineItem = {
      kind: "tool-call",
      id: "tc1",
      toolCallId: "x1",
      toolName: "bash",
      summary: "ls",
      isError: false,
    };
    const edit1: TimelineItem = {
      kind: "file-change",
      id: "fc1",
      toolCallId: "x2",
      toolName: "edit",
      operation: "modified",
      filePath: "/a.ts",
      after: "a",
      isError: false,
      completed: false,
      restored: false,
    };
    const edit2: TimelineItem = {
      kind: "file-change",
      id: "fc2",
      toolCallId: "x3",
      toolName: "edit",
      operation: "modified",
      filePath: "/b.ts",
      after: "b",
      isError: false,
      completed: false,
      restored: false,
    };
    const tool2: TimelineItem = {
      kind: "context-read",
      id: "cr1",
      toolCallId: "x4",
      toolName: "grep",
      filePath: "/a.ts",
      lineRange: "全文",
      isError: false,
    };
    const result = groupTimelineForRender([tool, edit1, edit2, tool2]);
    expect(result.map((r) => r.kind)).toEqual([
      "tool-group",
      "file-change-group",
      "tool-group",
    ]);
    const fcGroup = result[1] as { kind: "file-change-group"; items: TimelineItem[] };
    expect(fcGroup.items).toHaveLength(2);
  });

  it("merges file-changes interleaved with tool calls into one group", () => {
    const timeline: TimelineItem[] = [
      fileChange("fc1", "/a.ts"),
      {
        kind: "context-read",
        id: "cr1",
        toolCallId: "x1",
        toolName: "grep",
        filePath: "/a.ts",
        lineRange: "全文",
        isError: false,
      },
      fileChange("fc2", "/b.ts"),
    ];
    const result = groupTimelineForRender(timeline);
    expect(result.map((r) => r.kind)).toEqual([
      "file-change-group",
      "tool-group",
    ]);
    const fcGroup = result[0] as { kind: "file-change-group"; items: TimelineItem[] };
    expect(fcGroup.items).toHaveLength(2);
    expect(fcGroup.items[0].id).toBe("fc1");
    expect(fcGroup.items[1].id).toBe("fc2");
  });

  it("preserves tool-call ordering when file changes span tools", () => {
    const timeline: TimelineItem[] = [
      {
        kind: "context-read",
        id: "cr1",
        toolCallId: "x1",
        toolName: "read",
        filePath: "/a.ts",
        lineRange: "全文",
        isError: false,
      },
      fileChange("fc1", "/a.ts"),
      {
        kind: "tool-call",
        id: "tc1",
        toolCallId: "x2",
        toolName: "bash",
        summary: "ls",
        isError: false,
      },
      fileChange("fc2", "/b.ts"),
    ];
    const result = groupTimelineForRender(timeline);
    expect(result.map((r) => r.kind)).toEqual([
      "tool-group",
      "file-change-group",
      "tool-group",
    ]);
    const fcGroup = result[1] as { kind: "file-change-group"; items: TimelineItem[] };
    expect(fcGroup.items).toHaveLength(2);
  });

  it("emits both a live file-change group and a turn summary for interleaved changes", () => {
    const timeline: TimelineItem[] = [
      userMessage("u1"),
      fileChange("fc1", "/a.ts"),
      {
        kind: "tool-call",
        id: "tc1",
        toolCallId: "x2",
        toolName: "bash",
        summary: "ls",
        isError: false,
      },
      fileChange("fc2", "/new.ts", { operation: "added", toolName: "write" }),
      assistantMessage("a1"),
    ];
    const result = groupTimelineForRender(timeline);
    expect(result.map((r) => r.kind)).toEqual([
      "message",
      "file-change-group",
      "tool-group",
      "message",
      "file-change-summary",
    ]);
    const fcGroup = result[1] as { kind: "file-change-group"; items: TimelineItem[] };
    expect(fcGroup.items).toHaveLength(2);
    const summary = result.find(
      (r) => r.kind === "file-change-summary",
    ) as Extract<RenderItem, { kind: "file-change-summary" }>;
    const summaryPaths = summary.groups
      .flatMap((g) => [...g.added, ...g.modified, ...g.deleted])
      .map((fc) => fc.filePath);
    expect(summaryPaths).toEqual(expect.arrayContaining(["/a.ts", "/new.ts"]));
  });

  it("keeps subagent items separate", () => {
    const tool: TimelineItem = {
      kind: "tool-call",
      id: "tc1",
      toolCallId: "x1",
      toolName: "bash",
      summary: "ls",
      isError: false,
    };
    const subagent: TimelineItem = {
      kind: "subagent",
      id: "sa1",
      toolCallId: "x2",
      subagentName: "explore",
      taskName: "scan",
      description: "scan repo",
      status: "completed",
      preview: "done",
      previewKind: "description",
      lastUpdatedAt: 0,
      timeline: [],
    };
    const result = groupTimelineForRender([tool, subagent, tool]);
    expect(result.map((r) => r.kind)).toEqual([
      "tool-group",
      "subagent",
      "tool-group",
    ]);
  });

  it("starts a new group after an assistant message", () => {
    const tool1: TimelineItem = {
      kind: "tool-call",
      id: "tc1",
      toolCallId: "x1",
      toolName: "bash",
      summary: "ls",
      isError: false,
    };
    const message: TimelineItem = {
      kind: "message",
      id: "a1",
      role: "assistant",
      text: "done",
      isStreaming: false,
    };
    const tool2: TimelineItem = {
      kind: "tool-call",
      id: "tc2",
      toolCallId: "x2",
      toolName: "read",
      summary: "read file",
      isError: false,
    };
    const result = groupTimelineForRender([tool1, message, tool2]);
    expect(result.map((r) => r.kind)).toEqual([
      "tool-group",
      "message",
      "tool-group",
    ]);
  });

  it("keeps skill-state items as standalone render items", () => {
    const item: SkillStateTimelineItem = {
      kind: "skill-state",
      id: "ss1",
      phase: "required",
      skillName: "prj-required",
    };
    const result = groupTimelineForRender([item]);
    expect(result).toEqual([{ kind: "skill-state", item }]);
  });

  it("splits tool groups around a skill-state item", () => {
    const tool1: TimelineItem = {
      kind: "tool-call",
      id: "tc1",
      toolCallId: "x1",
      toolName: "bash",
      summary: "ls",
      isError: false,
    };
    const skill: SkillStateTimelineItem = {
      kind: "skill-state",
      id: "ss1",
      phase: "loaded",
      skillName: "prj-required",
    };
    const tool2: TimelineItem = {
      kind: "tool-call",
      id: "tc2",
      toolCallId: "x2",
      toolName: "read",
      summary: "read file",
      isError: false,
    };
    const result = groupTimelineForRender([tool1, skill, tool2]);
    expect(result.map((r) => r.kind)).toEqual([
      "tool-group",
      "skill-state",
      "tool-group",
    ]);
  });

  it("flushes file-change groups around a skill-state item", () => {
    const edit1: TimelineItem = {
      kind: "file-change",
      id: "fc1",
      toolCallId: "x1",
      toolName: "edit",
      operation: "modified",
      filePath: "/a.ts",
      after: "a",
      isError: false,
      completed: false,
      restored: false,
    };
    const skill: SkillStateTimelineItem = {
      kind: "skill-state",
      id: "ss1",
      phase: "stale",
      skillName: "prj-required",
    };
    const edit2: TimelineItem = {
      kind: "file-change",
      id: "fc2",
      toolCallId: "x2",
      toolName: "edit",
      operation: "modified",
      filePath: "/b.ts",
      after: "b",
      isError: false,
      completed: false,
      restored: false,
    };
    const result = groupTimelineForRender([edit1, skill, edit2]);
    expect(result.map((r) => r.kind)).toEqual([
      "file-change-group",
      "skill-state",
      "file-change-group",
    ]);
  });

  it("emits a file-change summary at the end of a completed turn", () => {
    const timeline: TimelineItem[] = [
      userMessage("u1"),
      fileChange("fc1"),
      assistantMessage("a1"),
    ];
    const result = groupTimelineForRender(timeline);
    expect(result.map((r) => r.kind)).toEqual([
      "message",
      "file-change-group",
      "message",
      "file-change-summary",
    ]);
    const summary = result[3] as { kind: "file-change-summary"; keyId: string };
    expect(summary.keyId).toBe("fc1");
  });

  it("keeps each turn's summary when later turns arrive", () => {
    const timeline: TimelineItem[] = [
      userMessage("u1"),
      fileChange("fc1"),
      assistantMessage("a1"),
      userMessage("u2"),
      fileChange("fc2"),
      assistantMessage("a2"),
    ];
    const result = groupTimelineForRender(timeline);
    expect(result.map((r) => r.kind)).toEqual([
      "message",
      "file-change-group",
      "message",
      "file-change-summary",
      "message",
      "file-change-group",
      "message",
      "file-change-summary",
    ]);
    const summaries = result.filter(
      (r): r is Extract<RenderItem, { kind: "file-change-summary" }> =>
        r.kind === "file-change-summary",
    );
    expect(summaries.map((s) => s.keyId)).toEqual(["fc1", "fc2"]);
  });

  it("does not emit a summary while the assistant is still streaming", () => {
    const timeline: TimelineItem[] = [
      userMessage("u1"),
      fileChange("fc1"),
      assistantMessage("a1", true),
    ];
    const result = groupTimelineForRender(timeline);
    expect(result.map((r) => r.kind)).toEqual([
      "message",
      "file-change-group",
      "message",
    ]);
  });

  it("does not emit a summary when the turn never produced an assistant message", () => {
    const result = groupTimelineForRender([userMessage("u1"), fileChange("fc1")]);
    expect(result.map((r) => r.kind)).toEqual(["message", "file-change-group"]);
  });

  it("does not emit a summary for a turn without a user message", () => {
    const result = groupTimelineForRender([
      fileChange("fc1"),
      assistantMessage("a1"),
    ]);
    expect(result.map((r) => r.kind)).toEqual(["file-change-group", "message"]);
  });

  it("settles the current turn at a compression boundary", () => {
    const timeline: TimelineItem[] = [
      userMessage("u1"),
      fileChange("fc1"),
      assistantMessage("a1"),
      { kind: "compression-boundary", id: "cb1", status: "completed", createdAt: 0 },
    ];
    const result = groupTimelineForRender(timeline);
    expect(result.map((r) => r.kind)).toEqual([
      "message",
      "file-change-group",
      "message",
      "file-change-summary",
      "compression-boundary",
    ]);
  });

  it("omits the summary when no file change of the turn is eligible", () => {
    const timeline: TimelineItem[] = [
      userMessage("u1"),
      fileChange("fc1", "src/foo.ts", { completed: false }),
      assistantMessage("a1"),
    ];
    const result = groupTimelineForRender(timeline);
    expect(result.map((r) => r.kind)).toEqual([
      "message",
      "file-change-group",
      "message",
    ]);
  });

  it("includes subagent-reported file changes in the turn summary", () => {
    const timeline: TimelineItem[] = [
      userMessage("u1"),
      subagentItem("sa1", block("src/sub.ts")),
      assistantMessage("a1"),
    ];
    const result = groupTimelineForRender(timeline);
    expect(result.map((r) => r.kind)).toEqual([
      "message",
      "subagent",
      "message",
      "file-change-summary",
    ]);
    const summary = result[3] as Extract<RenderItem, { kind: "file-change-summary" }>;
    const flattened = summary.groups.flatMap((g) => [
      ...g.added,
      ...g.modified,
      ...g.deleted,
    ]);
    expect(flattened).toEqual([
      expect.objectContaining({ filePath: "src/sub.ts", operation: "modified" }),
    ]);
  });

  it("dedupes a subagent-reported path against a main-agent change, last occurrence wins", () => {
    const timeline: TimelineItem[] = [
      userMessage("u1"),
      fileChange("fc1", "src/shared.ts"),
      subagentItem("sa1", block("src/shared.ts")),
      assistantMessage("a1"),
    ];
    const result = groupTimelineForRender(timeline);
    const summaries = result.filter(
      (r): r is Extract<RenderItem, { kind: "file-change-summary" }> =>
        r.kind === "file-change-summary",
    );
    expect(summaries).toHaveLength(1);
    const flattened = summaries[0].groups.flatMap((g) => [
      ...g.added,
      ...g.modified,
      ...g.deleted,
    ]);
    expect(flattened).toHaveLength(1);
    expect(flattened[0]).toEqual(
      expect.objectContaining({
        filePath: "src/shared.ts",
        id: "subagent-report:sa1:0",
      }),
    );
    expect(summaries[0].keyId).toBe("fc1");
  });

  it("merges main-agent and subagent-reported paths into one summary", () => {
    const timeline: TimelineItem[] = [
      userMessage("u1"),
      fileChange("fc1", "src/main.ts"),
      subagentItem("sa1", block("src/sub.ts")),
      assistantMessage("a1"),
    ];
    const result = groupTimelineForRender(timeline);
    const summaries = result.filter(
      (r): r is Extract<RenderItem, { kind: "file-change-summary" }> =>
        r.kind === "file-change-summary",
    );
    expect(summaries).toHaveLength(1);
    const flattened = summaries[0].groups.flatMap((g) => [
      ...g.added,
      ...g.modified,
      ...g.deleted,
    ]);
    expect(flattened.map((fc) => fc.filePath)).toEqual(["src/main.ts", "src/sub.ts"]);
  });

  it("ignores subagents whose block is empty, invalid, or errored", () => {
    const timeline: TimelineItem[] = [
      userMessage("u1"),
      fileChange("fc1", "src/main.ts"),
      subagentItem("sa1", block("")),
      subagentItem("sa2", block("/abs/path.ts")),
      subagentItem("sa3", "no block here", { status: "error" }),
      assistantMessage("a1"),
    ];
    const result = groupTimelineForRender(timeline);
    const summaries = result.filter(
      (r): r is Extract<RenderItem, { kind: "file-change-summary" }> =>
        r.kind === "file-change-summary",
    );
    expect(summaries).toHaveLength(1);
    const flattened = summaries[0].groups.flatMap((g) => [
      ...g.added,
      ...g.modified,
      ...g.deleted,
    ]);
    expect(flattened.map((fc) => fc.filePath)).toEqual(["src/main.ts"]);
  });

  it("emits no summary when a subagent reports nothing and there are no main changes", () => {
    const result = groupTimelineForRender([
      userMessage("u1"),
      subagentItem("sa1", block("")),
      assistantMessage("a1"),
    ]);
    expect(result.map((r) => r.kind)).toEqual(["message", "subagent", "message"]);
  });

  it("does not emit a summary for a streaming turn even with subagent changes", () => {
    const result = groupTimelineForRender([
      userMessage("u1"),
      subagentItem("sa1", block("src/sub.ts")),
      assistantMessage("a1", true),
    ]);
    expect(result.map((r) => r.kind)).toEqual(["message", "subagent", "message"]);
  });

  it("collapses the turn's work and keeps the summary outside the turn-work item", () => {
    const turnEnd: TimelineItem = {
      kind: "turn-end",
      id: "turn-1",
      startedAt: 1000,
      endedAt: 5000,
      endReason: "completed",
    };
    const timeline: TimelineItem[] = [
      userMessage("u1"),
      fileChange("fc1"),
      assistantMessage("a1"),
      turnEnd,
    ];
    const result = groupTimelineForRender(timeline);
    expect(result.map((r) => r.kind)).toEqual([
      "message",
      "turn-work",
      "message",
    ]);
    const turnWork = result[1] as Extract<RenderItem, { kind: "turn-work" }>;
    expect(turnWork.keyId).toBe("turn-1");
    expect(turnWork.startedAt).toBe(1000);
    expect(turnWork.endedAt).toBe(5000);
    expect(turnWork.endReason).toBe("completed");
    expect(turnWork.items.map((r) => r.kind)).toEqual([
      "file-change-group",
      "file-change-summary",
    ]);
    const summary = result[2] as Extract<RenderItem, { kind: "message" }>;
    expect(summary.item.text).toBe("done");
  });

  it("emits a bare turn-end marker last for turns without file changes", () => {
    const result = groupTimelineForRender([
      userMessage("u1"),
      assistantMessage("a1"),
      {
        kind: "turn-end",
        id: "turn-1",
        startedAt: 1000,
        endedAt: 5000,
        endReason: "completed",
      },
    ]);
    const last = result[result.length - 1];
    expect(last.kind).toBe("turn-end");
  });

  it("keeps file changes together across hidden thinking", () => {
    const first = fileChange("fc1", "/a.ts");
    const second = fileChange("fc2", "/b.ts");
    expect(groupTimelineForRender([first, thinkingItem("th1", "final", 1), second])).toEqual([
      { kind: "file-change-group", items: [first, second] },
    ]);
  });

  it("keeps adjacent tools together when another edit updates an earlier file group", () => {
    const first = fileChange("fc1", "/a.ts");
    const second = fileChange("fc2", "/b.ts");
    const a = toolCall("tc1");
    const b = toolCall("tc2");
    expect(groupTimelineForRender([first, a, second, b])).toEqual([
      { kind: "file-change-group", items: [first, second] },
      { kind: "tool-group", items: [a, b] },
    ]);
  });

  it("keeps streaming thinking visible between tool groups", () => {
    const thinking = thinkingItem("th1", "streaming", 0);
    const first = toolCall("tc1");
    const second = toolCall("tc2");
    expect(groupTimelineForRender([first, thinking, second])).toEqual([
      { kind: "tool-group", items: [first] },
      { kind: "thinking", item: thinking },
      { kind: "tool-group", items: [second] },
    ]);
  });

  it("folds intermediate assistant messages and tool groups into the turn-work item", () => {
    const turnEnd: TimelineItem = {
      kind: "turn-end",
      id: "turn-1",
      startedAt: 1000,
      endedAt: 5000,
      endReason: "completed",
    };
    const timeline: TimelineItem[] = [
      userMessage("u1"),
      toolCall("tc1", "read"),
      { kind: "message", id: "a-mid", role: "assistant", text: "中间说明", isStreaming: false },
      toolCall("tc2", "bash"),
      { kind: "message", id: "a-final", role: "assistant", text: "最终总结", isStreaming: false },
      turnEnd,
    ];
    const result = groupTimelineForRender(timeline);
    expect(result.map((r) => r.kind)).toEqual(["message", "turn-work", "message"]);
    const turnWork = result[1] as Extract<RenderItem, { kind: "turn-work" }>;
    expect(turnWork.items.map((r) => r.kind)).toEqual([
      "tool-group",
      "message",
      "tool-group",
    ]);
    const intermediate = turnWork.items[1] as Extract<RenderItem, { kind: "message" }>;
    expect(intermediate.item.text).toBe("中间说明");
    const summary = result[2] as Extract<RenderItem, { kind: "message" }>;
    expect(summary.item.text).toBe("最终总结");
  });

  it("collapses an errored turn without an assistant summary", () => {
    const result = groupTimelineForRender([
      userMessage("u1"),
      toolCall("tc1", "bash"),
      {
        kind: "turn-end",
        id: "turn-1",
        startedAt: 1000,
        endedAt: 5000,
        endReason: "error",
      },
    ]);
    expect(result.map((r) => r.kind)).toEqual(["message", "turn-work"]);
    const turnWork = result[1] as Extract<RenderItem, { kind: "turn-work" }>;
    expect(turnWork.endReason).toBe("error");
    expect(turnWork.items.map((r) => r.kind)).toEqual(["tool-group"]);
  });
});

describe("dedupeFileChangeItems", () => {
  function makeFileChange(overrides: Partial<FileChangeTimelineItem> = {}): FileChangeTimelineItem {
    return {
      kind: "file-change", id: "fc-" + Math.random().toString(36).slice(2, 6), toolCallId: "call",
      toolName: "edit", filePath: "src/foo.ts", after: "", isError: false, completed: true, restored: false,
      operation: "modified",
      ...overrides,
    };
  }

  it("returns an empty array for no items", () => {
    expect(dedupeFileChangeItems([])).toEqual([]);
  });

  it("keeps the last occurrence per operation and file path", () => {
    const first = makeFileChange({ id: "fc1", filePath: "src/a.ts", after: "v1" });
    const second = makeFileChange({ id: "fc2", filePath: "src/a.ts", after: "v2" });
    const result = dedupeFileChangeItems([first, second]);
    expect(result).toEqual([second]);
  });

  it("keeps different operations on the same path separate", () => {
    const added = makeFileChange({ id: "fc1", filePath: "src/a.ts", operation: "added", toolName: "write", after: "export const x = 1;" });
    const modified = makeFileChange({ id: "fc2", filePath: "src/a.ts", operation: "modified", after: "v2" });
    const result = dedupeFileChangeItems([added, modified]);
    expect(result).toEqual([added, modified]);
  });

  it("preserves relative order of first occurrence", () => {
    const a1 = makeFileChange({ id: "fc1", filePath: "src/a.ts", after: "a1" });
    const b1 = makeFileChange({ id: "fc2", filePath: "src/b.ts", after: "b1" });
    const a2 = makeFileChange({ id: "fc3", filePath: "src/a.ts", after: "a2" });
    const result = dedupeFileChangeItems([a1, b1, a2]);
    expect(result.map((item) => item.id)).toEqual(["fc3", "fc2"]);
    expect(result[0]).toMatchObject({ filePath: "src/a.ts", after: "a2" });
    expect(result[1]).toMatchObject({ filePath: "src/b.ts" });
  });
});

describe("getFileChangeGroupStats", () => {
  function makeFileChange(overrides: Partial<FileChangeTimelineItem> = {}): FileChangeTimelineItem {
    return {
      kind: "file-change", id: "fc-" + Math.random().toString(36).slice(2, 6), toolCallId: "call",
      toolName: "edit", filePath: "src/foo.ts", after: "", isError: false, completed: true, restored: false,
      operation: "modified",
      ...overrides,
    };
  }

  it("counts added/modified/deleted over the deduped set", () => {
    const items = [
      makeFileChange({ filePath: "src/a.ts", operation: "modified", after: "v1" }),
      makeFileChange({ filePath: "src/a.ts", operation: "modified", after: "v2" }),
      makeFileChange({ filePath: "src/b.ts", operation: "modified", after: "v3" }),
      makeFileChange({ filePath: "src/new.ts", operation: "added", toolName: "write", after: "export const x = 1;" }),
      makeFileChange({ filePath: "src/old.ts", operation: "deleted", toolName: "delete", after: "" }),
    ];
    expect(getFileChangeGroupStats(items)).toEqual({
      added: 1,
      modified: 2,
      deleted: 1,
    });
  });

  it("returns all-zero counts for an empty set", () => {
    expect(getFileChangeGroupStats([])).toEqual({ added: 0, modified: 0, deleted: 0 });
  });

  it("dedupes repeated operations before counting", () => {
    const items = [
      makeFileChange({ filePath: "src/a.ts", operation: "deleted", toolName: "delete", after: "" }),
      makeFileChange({ filePath: "src/a.ts", operation: "modified", after: "v1" }),
      makeFileChange({ filePath: "src/a.ts", operation: "modified", after: "v2" }),
    ];
    expect(getFileChangeGroupStats(items)).toEqual({ added: 0, modified: 1, deleted: 1 });
  });
});

describe("getToolGroupCategories", () => {
  it("counts read, bash, and unknown tools", () => {
    const items: ToolLikeItem[] = [
      {
        kind: "context-read",
        id: "cr1",
        toolCallId: "x1",
        toolName: "read",
        filePath: "/a.ts",
        lineRange: "全文",
        isError: false,
      },
      {
        kind: "context-read",
        id: "cr2",
        toolCallId: "x2",
        toolName: "grep",
        filePath: "/b.ts",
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
        kind: "tool-call",
        id: "tc2",
        toolCallId: "x4",
        toolName: "custom",
        summary: "do thing",
        isError: false,
      },
    ];
    const result = getToolGroupCategories(items);
    expect(result).toEqual([
      { category: "read", count: 2 },
      { category: "bash", count: 1 },
      { category: "default", count: 1 },
    ]);
  });

  it("classifies mcp__* tools as mcp", () => {
    const items: ToolLikeItem[] = [
      {
        kind: "tool-call",
        id: "tc1",
        toolCallId: "x1",
        toolName: "mcp__fetch",
        summary: "fetch",
        isError: false,
      },
    ];
    expect(getToolGroupCategories(items)).toEqual([
      { category: "mcp", count: 1 },
    ]);
  });

  it("handles a single unknown tool without crashing", () => {
    const items: ToolLikeItem[] = [
      {
        kind: "tool-call",
        id: "tc1",
        toolCallId: "x1",
        toolName: "weird-tool",
        summary: "weird",
        isError: false,
      },
    ];
    expect(getToolGroupCategories(items)).toEqual([
      { category: "default", count: 1 },
    ]);
  });
});

describe("groupKey", () => {
  it("joins item ids with hyphens", () => {
    expect(
      groupKey([
        { id: "a" },
        { id: "b" },
      ] as Parameters<typeof groupKey>[0]),
    ).toBe("a-b");
  });
});

describe("collapseRepeatedOperations", () => {
  function makeFileChange(overrides: Partial<FileChangeTimelineItem> = {}): FileChangeTimelineItem {
    return {
      kind: "file-change", id: "fc-" + Math.random().toString(36).slice(2, 6), toolCallId: "call",
      toolName: "edit", filePath: "src/foo.ts", after: "", isError: false, completed: true, restored: false,
      operation: "modified",
      ...overrides,
    };
  }
  function makeContextRead(overrides: Partial<ContextReadTimelineItem> = {}): ContextReadTimelineItem {
    return { kind: "context-read", id: "cr-" + Math.random().toString(36).slice(2, 6), toolCallId: "call", toolName: "read", filePath: "src/bar.ts", lineRange: "1-10", isError: false, ...overrides };
  }
  function makeToolCall(overrides: Partial<ToolCallTimelineItem> = {}): ToolCallTimelineItem {
    return { kind: "tool-call", id: "tc-" + Math.random().toString(36).slice(2, 6), toolCallId: "call", toolName: "bash", summary: "cmd", isError: false, ...overrides };
  }
  function makeMessage(text = "hello"): MessageTimelineItem {
    return { kind: "message", id: "msg-" + Math.random().toString(36).slice(2, 6), role: "assistant", text, isStreaming: false };
  }

  it("merges 3 edits to same file and preserves message", () => {
    const items: TimelineItem[] = [
      makeFileChange({ toolName: "edit", filePath: "src/foo.ts" }),
      makeFileChange({ toolName: "edit", filePath: "src/foo.ts" }),
      makeFileChange({ toolName: "write", filePath: "src/foo.ts" }),
      makeMessage(),
    ];
    const result = collapseRepeatedOperations(items);
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
      kind: "file-change",
      changeCount: 3,
      filePath: "src/foo.ts",
      toolName: "write",
    });
    expect(result[1]).toMatchObject({
      kind: "message",
    });
  });

  it("merges 2 reads of same file", () => {
    const items: TimelineItem[] = [
      makeContextRead({ filePath: "src/bar.ts", lineRange: "1-50" }),
      makeContextRead({ filePath: "src/bar.ts", lineRange: "50-100" }),
    ];
    const result = collapseRepeatedOperations(items);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      kind: "context-read",
      readCount: 2,
      lineRange: "50-100",
    });
  });

  it("merges 4 bash calls", () => {
    const items: TimelineItem[] = [
      makeToolCall({ toolName: "bash", summary: "ls" }),
      makeToolCall({ toolName: "bash", summary: "pwd" }),
      makeToolCall({ toolName: "bash", summary: "cat" }),
      makeToolCall({ toolName: "bash", summary: "echo" }),
    ];
    const result = collapseRepeatedOperations(items);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      kind: "tool-call",
      callCount: 4,
    });
  });

  it("merges alternating file edits for 2 files", () => {
    const items: TimelineItem[] = [
      makeFileChange({ filePath: "src/a.ts", toolName: "edit" }),
      makeFileChange({ filePath: "src/b.ts", toolName: "edit" }),
      makeFileChange({ filePath: "src/a.ts", toolName: "edit" }),
      makeFileChange({ filePath: "src/b.ts", toolName: "write" }),
    ];
    const result = collapseRepeatedOperations(items);
    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
      kind: "file-change",
      filePath: "src/a.ts",
      changeCount: 2,
      toolName: "edit",
    });
    expect(result[1]).toMatchObject({
      kind: "file-change",
      filePath: "src/b.ts",
      changeCount: 2,
      toolName: "write",
    });
  });
});
