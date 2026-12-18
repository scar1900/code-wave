import { describe, expect, it } from "vitest";
import { reduceTimeline, createInitialTimeline, deriveMessages } from "./runtime-event-reducer";
import type { RuntimeEvent } from "@shared/contracts/ipc";
import type { CompressionBoundaryTimelineItem, FileChangeTimelineItem, TimelineItem } from "./conversation-timeline";

describe("reduceTimeline", () => {
  it("text-delta creates a new streaming assistant message when timeline is empty", () => {
    const state = reduceTimeline(createInitialTimeline(), { type: "text-delta", delta: "hi" });
    expect(state).toHaveLength(1);
    expect(state[0]).toMatchObject({
      kind: "message",
      role: "assistant",
      text: "hi",
      isStreaming: true,
    });
  });

  it("text-delta appends to trailing streaming assistant message", () => {
    let state = reduceTimeline(createInitialTimeline(), { type: "text-delta", delta: "hi" });
    state = reduceTimeline(state, { type: "text-delta", delta: " world" });
    expect(state).toHaveLength(1);
    expect(state[0]).toMatchObject({ kind: "message", text: "hi world" });
  });

  it("text-delta finalizes previous assistant message before creating a new one when interrupted by user message via external mutation", () => {
    const state = reduceTimeline(createInitialTimeline(), { type: "text-delta", delta: "first" });
    const withUser: typeof state = [
      ...state,
      { kind: "message", id: "u1", role: "user", text: "q", isStreaming: false },
    ];
    const next = reduceTimeline(withUser, { type: "text-delta", delta: "second" });
    expect(next).toHaveLength(3);
    expect(next[0]).toMatchObject({ kind: "message", isStreaming: false, text: "first" });
    expect(next[2]).toMatchObject({ kind: "message", isStreaming: true, text: "second" });
  });

  it("thinking lifecycle: start appends, delta fills, end finalizes in place", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "thinking-start",
      contentIndex: 0,
    }, { now: 1000 });
    state = reduceTimeline(state, { type: "thinking-delta", contentIndex: 0, delta: "abc" }, { now: 1500 });

    // 流式阶段必须能看到思考正文——回归拦截点（thinking-delta 分支被删时此处失败）。
    expect(state).toHaveLength(1);
    expect(state[0]).toMatchObject({
      kind: "thinking",
      status: "streaming",
      text: "abc",
      startedAt: 1000,
    });

    state = reduceTimeline(state, { type: "thinking-end", contentIndex: 0 }, { now: 2500 });

    expect(state).toHaveLength(1);
    expect(state[0]).toMatchObject({
      kind: "thinking",
      contentIndex: 0,
      status: "final",
      startedAt: 1000,
      endedAt: 2500,
      text: "",
    });
  });

  it("accumulates multiple thinking deltas in order", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "thinking-start",
      contentIndex: 0,
    }, { now: 1000 });
    state = reduceTimeline(state, { type: "thinking-delta", contentIndex: 0, delta: "ab" }, { now: 1100 });
    state = reduceTimeline(state, { type: "thinking-delta", contentIndex: 0, delta: "c" }, { now: 1200 });

    expect(state[0]).toMatchObject({ kind: "thinking", status: "streaming", text: "abc" });

    state = reduceTimeline(state, { type: "thinking-end", contentIndex: 0 }, { now: 2000 });
    expect(state[0]).toMatchObject({ kind: "thinking", status: "final", text: "" });
  });

  it("thinking-start then thinking-end with fixed now records duration window", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "thinking-start",
      contentIndex: 0,
    }, { now: 1000 });
    state = reduceTimeline(state, { type: "thinking-end", contentIndex: 0 }, { now: 2500 });

    expect(state[0]).toMatchObject({
      kind: "thinking",
      status: "final",
      startedAt: 1000,
      endedAt: 2500,
      text: "",
    });
  });

  it("inserts a late thinking block before higher contentIndex assistant text within the current turn", () => {
    const state = reduceTimeline(
      [
        { kind: "message", id: "u1", role: "user", text: "question", isStreaming: false },
        { kind: "message", id: "a1", role: "assistant", text: "answer", isStreaming: true, contentIndex: 1 },
      ],
      { type: "thinking-start", contentIndex: 0 },
    );

    expect(state.map((item) => item.kind)).toEqual(["message", "thinking", "message"]);
    expect(state[1]).toMatchObject({ kind: "thinking", contentIndex: 0 });
    expect(state[2]).toMatchObject({ kind: "message", contentIndex: 1 });
  });

  it("tool-start for read produces context-read item", () => {
    const state = reduceTimeline(createInitialTimeline(), {
      type: "tool-start",
      toolName: "read",
      toolCallId: "call_1",
      args: { filePath: "/tmp/x.ts", offset: 1, limit: 10 },
      intent: "look",
    });
    expect(state).toHaveLength(1);
    expect(state[0]).toMatchObject({
      kind: "context-read",
      toolName: "read",
      filePath: "/tmp/x.ts",
      lineRange: "1-10",
    });
  });

  it("inserts tool items by contentIndex so later assistant markdown stays below them", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "text-delta",
      delta: "Plan:\n",
      contentIndex: 0,
    });
    state = reduceTimeline(state, {
      type: "text-delta",
      delta: "Final answer",
      contentIndex: 2,
    });
    state = reduceTimeline(state, {
      type: "tool-start",
      toolName: "read",
      toolCallId: "call_mid",
      args: { filePath: "/tmp/a.ts" },
      contentIndex: 1,
    });

    expect(state.map((item) => item.kind)).toEqual(["message", "context-read", "message"]);
    expect(state[0]).toMatchObject({ kind: "message", contentIndex: 0 });
    expect(state[1]).toMatchObject({ kind: "context-read", toolCallId: "call_mid" });
    expect(state[2]).toMatchObject({ kind: "message", contentIndex: 2 });
  });

  it("splits assistant text into a separate bubble when contentIndex resets after a tool", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "text-delta",
      delta: "Inspecting files\n",
      contentIndex: 0,
    });
    state = reduceTimeline(state, {
      type: "tool-start",
      toolName: "read",
      toolCallId: "call_turn_break",
      args: { filePath: "/tmp/a.ts" },
      contentIndex: 1,
    });
    state = reduceTimeline(state, {
      type: "text-delta",
      delta: "Found the issue",
      contentIndex: 0,
    });

    expect(state.map((item) => item.kind)).toEqual(["message", "context-read", "message"]);
    expect(state[0]).toMatchObject({
      kind: "message",
      text: "Inspecting files\n",
      isStreaming: false,
    });
    expect(state[2]).toMatchObject({
      kind: "message",
      text: "Found the issue",
      isStreaming: true,
      contentIndex: 0,
    });
  });

  it("splits assistant text into a separate bubble when tools complete and contentIndex resets", () => {
    // Scenario: text starts, tools execute, then more text with same contentIndex
    let state = reduceTimeline(createInitialTimeline(), {
      type: "text-delta",
      delta: "Summary: ",
      contentIndex: 0,
    });
    state = reduceTimeline(state, {
      type: "tool-start",
      toolName: "read",
      toolCallId: "call_mid",
      args: { filePath: "/tmp/a.ts" },
      contentIndex: 1,
    });
    state = reduceTimeline(state, {
      type: "tool-end",
      toolName: "read",
      toolCallId: "call_mid",
      isError: false,
    });
    state = reduceTimeline(state, {
      type: "text-delta",
      delta: "done",
      contentIndex: 0,
    });

    // contentIndex reset after a tool → new bubble after the tool, not merged
    expect(state.map((item) => item.kind)).toEqual(["message", "context-read", "message"]);
    expect(state[0]).toMatchObject({
      kind: "message",
      text: "Summary: ",
      isStreaming: false,
    });
    expect(state[2]).toMatchObject({
      kind: "message",
      text: "done",
      isStreaming: true,
    });
  });

  it("ignores a standalone period after tool activity instead of creating an assistant bubble", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "tool-start",
      toolName: "read",
      toolCallId: "call_period",
      args: { filePath: "/tmp/a.ts" },
      contentIndex: 1,
    });
    state = reduceTimeline(state, {
      type: "tool-end",
      toolName: "read",
      toolCallId: "call_period",
      isError: false,
    });
    state = reduceTimeline(state, {
      type: "text-delta",
      delta: ".",
      contentIndex: 0,
    });

    expect(state.map((item) => item.kind)).toEqual(["context-read"]);
  });

  it("keeps a period that extends an existing streaming assistant message", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "text-delta",
      delta: "Done",
      contentIndex: 0,
    });
    state = reduceTimeline(state, {
      type: "text-delta",
      delta: ".",
      contentIndex: 0,
    });

    expect(state).toHaveLength(1);
    expect(state[0]).toMatchObject({ kind: "message", text: "Done." });
  });

  it("creates new message after tools when no prior message with contentIndex 0 exists", () => {
    // Scenario: tools execute first, then text arrives
    let state = reduceTimeline(createInitialTimeline(), {
      type: "tool-start",
      toolName: "read",
      toolCallId: "call_first",
      args: { filePath: "/tmp/a.ts" },
      contentIndex: 1,
    });
    state = reduceTimeline(state, {
      type: "tool-end",
      toolName: "read",
      toolCallId: "call_first",
      isError: false,
    });
    state = reduceTimeline(state, {
      type: "text-delta",
      delta: "After tools",
      contentIndex: 0,
    });

    // Should have 2 items: tool + message, with message AFTER the tool
    expect(state.map((item) => item.kind)).toEqual(["context-read", "message"]);
    expect(state[1]).toMatchObject({
      kind: "message",
      text: "After tools",
      isStreaming: true,
    });
  });

  it("splits todo-style text fragments into separate bubbles across repeated tool updates", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "text-delta",
      delta: "验证",
      contentIndex: 0,
    });
    state = reduceTimeline(state, {
      type: "tool-start",
      toolName: "update_plan",
      toolCallId: "todo_1",
      args: { plan: [{ status: "in_progress", step: "验证" }] },
      contentIndex: 1,
    });
    state = reduceTimeline(state, {
      type: "tool-end",
      toolName: "update_plan",
      toolCallId: "todo_1",
      isError: false,
    });
    state = reduceTimeline(state, {
      type: "text-delta",
      delta: "通过",
      contentIndex: 0,
    });
    state = reduceTimeline(state, {
      type: "tool-start",
      toolName: "update_plan",
      toolCallId: "todo_2",
      args: { plan: [{ status: "completed", step: "验证" }] },
      contentIndex: 1,
    });
    state = reduceTimeline(state, {
      type: "tool-end",
      toolName: "update_plan",
      toolCallId: "todo_2",
      isError: false,
    });
    state = reduceTimeline(state, {
      type: "text-delta",
      delta: ": 文件",
      contentIndex: 0,
    });

    // contentIndex resets across each tool → three separate assistant bubbles,
    // interleaved with the two update_plan tool items.
    const assistantTexts = state
      .filter((item) => item.kind === "message" && item.role === "assistant")
      .map((item) => (item as { text: string }).text);
    expect(assistantTexts).toEqual(["验证", "通过", ": 文件"]);
    expect(state.map((item) => item.kind)).toEqual([
      "message", "tool-call", "message", "tool-call", "message",
    ]);
  });

  it("renders each agent-loop reply as a separate bubble when contentIndex resets across turns", () => {
    let state = reduceTimeline(createInitialTimeline(), { type: "user-message", text: "go" });
    state = reduceTimeline(state, { type: "text-delta", delta: "先分析", contentIndex: 0 });
    state = reduceTimeline(state, {
      type: "tool-start",
      toolName: "read",
      toolCallId: "c1",
      args: { filePath: "/a" },
      contentIndex: 1,
    });
    state = reduceTimeline(state, { type: "tool-end", toolName: "read", toolCallId: "c1", isError: false });
    state = reduceTimeline(state, { type: "text-delta", delta: "再看", contentIndex: 0 });
    state = reduceTimeline(state, {
      type: "tool-start",
      toolName: "read",
      toolCallId: "c2",
      args: { filePath: "/b" },
      contentIndex: 1,
    });
    state = reduceTimeline(state, { type: "tool-end", toolName: "read", toolCallId: "c2", isError: false });
    state = reduceTimeline(state, { type: "text-delta", delta: "总结", contentIndex: 0 });

    // One user message; agent replies across three LLM turns (contentIndex resets each turn)
    // → three separate assistant bubbles, tools interleaved between them.
    const assistantTexts = state
      .filter((i) => i.kind === "message" && i.role === "assistant")
      .map((i) => (i as { text: string }).text);
    expect(assistantTexts).toEqual(["先分析", "再看", "总结"]);
    expect(state.map((i) => i.kind)).toEqual([
      "message", "message", "context-read", "message", "context-read", "message",
    ]);
  });

  it("appends a round-2 file-change at the end when contentIndex resets across agent rounds", () => {
    let state = reduceTimeline(createInitialTimeline(), { type: "user-message", text: "go" });
    state = reduceTimeline(state, { type: "text-delta", delta: "先读", contentIndex: 0 });
    state = reduceTimeline(state, {
      type: "tool-start",
      toolName: "read",
      toolCallId: "c1",
      args: { filePath: "/tmp/a.ts" },
      contentIndex: 1,
    });
    state = reduceTimeline(state, {
      type: "tool-start",
      toolName: "edit",
      toolCallId: "c2",
      args: { filePath: "/tmp/a.ts" },
      contentIndex: 2,
    });
    state = reduceTimeline(state, { type: "text-delta", delta: "再改", contentIndex: 0 });
    state = reduceTimeline(state, {
      type: "tool-start",
      toolName: "edit",
      toolCallId: "c3",
      args: { filePath: "/tmp/b.ts" },
      contentIndex: 1,
    });

    // The round-2 edit (c3) lands after the round-2 bubble — never folded back
    // next to the round-1 edit (c2), which would bury it in the earliest collapse group.
    expect(state.map((item) => item.kind)).toEqual([
      "message", "message", "context-read", "file-change", "message", "file-change",
    ]);
    expect(state[4]).toMatchObject({ kind: "message", text: "再改" });
    expect(state[5]).toMatchObject({ kind: "file-change", toolCallId: "c3", filePath: "/tmp/b.ts" });
  });

  it("appends a round-2 tool-call at the end when contentIndex resets across agent rounds", () => {
    let state = reduceTimeline(createInitialTimeline(), { type: "text-delta", delta: "先跑", contentIndex: 0 });
    state = reduceTimeline(state, {
      type: "tool-start",
      toolName: "bash",
      toolCallId: "c1",
      args: { command: "ls" },
      contentIndex: 1,
    });
    state = reduceTimeline(state, {
      type: "tool-start",
      toolName: "read",
      toolCallId: "c2",
      args: { filePath: "/tmp/a.ts" },
      contentIndex: 2,
    });
    state = reduceTimeline(state, { type: "text-delta", delta: "再跑", contentIndex: 0 });
    state = reduceTimeline(state, {
      type: "tool-start",
      toolName: "bash",
      toolCallId: "c3",
      args: { command: "pwd" },
      contentIndex: 1,
    });

    expect(state.map((item) => item.kind)).toEqual([
      "message", "tool-call", "context-read", "message", "tool-call",
    ]);
    expect(state[4]).toMatchObject({ kind: "tool-call", toolCallId: "c3" });
  });

  it("appends a round-2 thinking block at the end when contentIndex resets across agent rounds", () => {
    let state = reduceTimeline(createInitialTimeline(), { type: "text-delta", delta: "先想", contentIndex: 0 });
    state = reduceTimeline(state, {
      type: "tool-start",
      toolName: "read",
      toolCallId: "c1",
      args: { filePath: "/tmp/a.ts" },
      contentIndex: 1,
    });
    state = reduceTimeline(state, { type: "thinking-start", contentIndex: 0 });

    // Round-2 thinking must sit after the round-1 tool activity, not be
    // inserted above it while round-1's higher-ci items are still present.
    expect(state.map((item) => item.kind)).toEqual(["message", "context-read", "thinking"]);
    expect(state[2]).toMatchObject({ kind: "thinking", contentIndex: 0 });
  });

  it("upserts an existing tool item when later events provide final classified arguments", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "tool-start",
      toolName: "read",
      toolCallId: "call_upgrade",
      args: {},
      contentIndex: 1,
    });

    expect(state[0]).toMatchObject({
      kind: "tool-call",
      toolCallId: "call_upgrade",
      toolName: "read",
    });

    state = reduceTimeline(state, {
      type: "tool-start",
      toolName: "read",
      toolCallId: "call_upgrade",
      args: { filePath: "/tmp/final.ts", offset: 4, limit: 8 },
      contentIndex: 1,
    });

    expect(state).toHaveLength(1);
    expect(state[0]).toMatchObject({
      kind: "context-read",
      toolCallId: "call_upgrade",
      toolName: "read",
      filePath: "/tmp/final.ts",
      lineRange: "4-11",
    });
  });

  it("keeps an existing tool row in place when execution-start replays the same toolCallId", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "text-delta",
      delta: "Inspecting files\n",
      contentIndex: 0,
    });
    state = reduceTimeline(state, {
      type: "tool-start",
      toolName: "read",
      toolCallId: "call_replay",
      args: { filePath: "/tmp/a.ts" },
      contentIndex: 1,
    });
    state = reduceTimeline(state, {
      type: "text-delta",
      delta: "Found the issue",
      contentIndex: 0,
    });

    state = reduceTimeline(state, {
      type: "tool-start",
      toolName: "read",
      toolCallId: "call_replay",
      args: { filePath: "/tmp/a.ts", offset: 10, limit: 5 },
    });

    // contentIndex reset → "Found the issue" is its own bubble after the tool
    expect(state.map((item) => item.kind)).toEqual(["message", "context-read", "message"]);
    expect(state[0]).toMatchObject({
      kind: "message",
      text: "Inspecting files\n",
      isStreaming: false,
    });
    expect(state[1]).toMatchObject({
      kind: "context-read",
      toolCallId: "call_replay",
      lineRange: "10-14",
    });
    expect(state[2]).toMatchObject({
      kind: "message",
      text: "Found the issue",
      isStreaming: true,
    });
  });

  it("tool-start for read path produces context-read item", () => {
    const state = reduceTimeline(createInitialTimeline(), {
      type: "tool-start",
      toolName: "read",
      toolCallId: "call_path",
      args: { path: "skill://superpowers:systematic-debugging/SKILL.md" },
    });
    expect(state).toHaveLength(1);
    expect(state[0]).toMatchObject({
      kind: "context-read",
      toolName: "read",
      filePath: "skill://superpowers:systematic-debugging/SKILL.md",
      lineRange: "全文",
    });
  });

  it("tool-end merges isError and errorDetail into existing tool item", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "tool-start",
      toolName: "bash",
      toolCallId: "call_x",
      args: { command: "false" },
    });
    state = reduceTimeline(state, {
      type: "tool-end",
      toolName: "bash",
      toolCallId: "call_x",
      isError: true,
      result: "exit 1",
    });
    expect(state).toHaveLength(1);
    expect(state[0]).toMatchObject({ kind: "tool-call", isError: true, errorDetail: "exit 1" });
  });

  it("tool-end merges isError into existing context-read item", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "tool-start",
      toolName: "read",
      toolCallId: "call_read",
      args: { filePath: "/tmp/x.ts", offset: 1, limit: 10 },
    });
    state = reduceTimeline(state, {
      type: "tool-end",
      toolName: "read",
      toolCallId: "call_read",
      isError: true,
      result: "ENOENT",
    });
    expect(state).toHaveLength(1);
    expect(state[0]).toMatchObject({ kind: "context-read", isError: true, errorDetail: "ENOENT" });
  });

  it("tool-end extracts result.details into file-change item", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "tool-start",
      toolName: "edit",
      toolCallId: "call_edit",
      args: { path: "/tmp/x.ts", edits: [{ old_text: "a", new_text: "b" }] },
    });
    state = reduceTimeline(state, {
      type: "tool-end",
      toolName: "edit",
      toolCallId: "call_edit",
      isError: false,
      result: {
        content: [{ type: "text", text: "ok" }],
        details: {
          diff: "@@ -1 +1 @@\n-a\n+b",
          oldText: "a\n",
          newText: "b\n",
          path: "/tmp/x.ts",
        },
      },
    });
    expect(state).toHaveLength(1);
    expect(state[0]).toMatchObject({
      kind: "file-change",
      before: "a\n",
      after: "b\n",
      diff: "@@ -1 +1 @@\n-a\n+b",
      filePath: "/tmp/x.ts",
      isError: false,
    });
  });

  it("duplicate tool-start with same toolCallId does not append a second item", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "tool-start",
      toolName: "read",
      toolCallId: "dup",
      args: { filePath: "/tmp/x" },
      contentIndex: 1,
    });
    state = reduceTimeline(state, {
      type: "tool-start",
      toolName: "read",
      toolCallId: "dup",
      args: { filePath: "/tmp/x" },
      contentIndex: 1,
    });
    expect(state).toHaveLength(1);
  });

  it("user-message appends a user MessageTimelineItem that seeds the next turn", () => {
    let state = reduceTimeline(createInitialTimeline(), { type: "user-message", text: "hello?" });
    state = reduceTimeline(state, { type: "text-delta", delta: "hi" });

    expect(state).toHaveLength(2);
    expect(state[0]).toMatchObject({ kind: "message", role: "user", text: "hello?" });
    expect(state[1]).toMatchObject({ kind: "message", role: "assistant", text: "hi", isStreaming: true });

    const messages = deriveMessages(state);
    expect(messages).toContainEqual({ id: (state[0] as { id: string }).id, role: "user", text: "hello?" });
  });

  it("user-message finalizes prior streaming assistant before appending", () => {
    let state = reduceTimeline(createInitialTimeline(), { type: "text-delta", delta: "x" });
    expect(state[0]).toMatchObject({ isStreaming: true });

    state = reduceTimeline(state, { type: "user-message", text: "next?" });

    expect(state).toHaveLength(2);
    expect(state[0]).toMatchObject({ kind: "message", role: "assistant", isStreaming: false });
    expect(state[1]).toMatchObject({ kind: "message", role: "user", text: "next?" });
  });

  it("assistant message records its creation time", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "user-message",
      text: "hello?",
    }, { now: 1000 });
    state = reduceTimeline(state, { type: "text-delta", delta: "hi" }, { now: 1500 });

    expect(state[1]).toMatchObject({
      kind: "message",
      role: "assistant",
      createdAt: 1500,
    });
  });

  it("turn duration starts at the turn's opening user message when a steer lands mid-turn", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "user-message",
      text: "go",
    }, { now: 1000 });
    state = reduceTimeline(state, { type: "text-delta", delta: "hi" }, { now: 1500 });
    state = reduceTimeline(state, {
      type: "user-message",
      text: "focus on X instead",
    }, { now: 4000 });
    state = reduceTimeline(state, {
      type: "status",
      runtimeState: "ready",
      turnEnd: { reason: "completed", final: true },
    }, { now: 9000 });

    const last = state[state.length - 1];
    expect(last).toMatchObject({
      kind: "turn-end",
      startedAt: 1000,
      endedAt: 9000,
    });
  });

  it("image-generated appends an image item after the user message", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "user-message",
      text: "a crimson wave at sunset",
    });
    state = reduceTimeline(state, {
      type: "image-generated",
      b64: "BASE64_IMG",
      mimeType: "image/png",
      cachedPath: "/tmp/generated.png",
    });

    expect(state).toHaveLength(2);
    expect(state[0]).toMatchObject({ kind: "message", role: "user" });
    expect(state[1]).toMatchObject({
      kind: "image",
      role: "assistant",
      b64: "BASE64_IMG",
      mimeType: "image/png",
      cachedPath: "/tmp/generated.png",
      isStreaming: false,
    });
  });

  it("status events for non-streaming states mark all streaming messages as final", () => {
    let state = reduceTimeline(createInitialTimeline(), { type: "text-delta", delta: "x" });
    state = reduceTimeline(state, { type: "status", runtimeState: "ready" });
    expect(state[0]).toMatchObject({ kind: "message", isStreaming: false });
  });

  it("status:error marks all streaming messages as final", () => {
    let state = reduceTimeline(createInitialTimeline(), { type: "text-delta", delta: "x" });
    state = reduceTimeline(state, { type: "status", runtimeState: "error" });
    expect(state[0]).toMatchObject({ kind: "message", isStreaming: false });
  });

  it("status:streaming does not finalize streaming messages", () => {
    let state = reduceTimeline(createInitialTimeline(), { type: "text-delta", delta: "x" });
    state = reduceTimeline(state, { type: "status", runtimeState: "streaming" });
    expect(state[0]).toMatchObject({ kind: "message", isStreaming: true });
  });

  it("session-opened clears timeline when not restoring", () => {
    let state = reduceTimeline(createInitialTimeline(), { type: "text-delta", delta: "x" });
    state = reduceTimeline(
      state,
      { type: "session-opened", sessionId: "new", modelOverrides: { build: null, plan: null } },
      { isRestoring: false },
    );
    expect(state).toEqual([]);
  });

  it("session-opened keeps timeline when restoring", () => {
    let state = reduceTimeline(createInitialTimeline(), { type: "text-delta", delta: "x" });
    state = reduceTimeline(
      state,
      { type: "session-opened", sessionId: "old", modelOverrides: { build: null, plan: null } },
      { isRestoring: true },
    );
    expect(state).toHaveLength(1);
  });

  it("session-opened keeps timeline when same session re-announces via currentSessionId", () => {
    let state = reduceTimeline(createInitialTimeline(), { type: "text-delta", delta: "x" });
    state = reduceTimeline(
      state,
      { type: "session-opened", sessionId: "same", modelOverrides: { build: null, plan: null } },
      { currentSessionId: "same", isRestoring: false },
    );
    expect(state).toHaveLength(1);
  });

  it("session-opened clears timeline when session changes via currentSessionId", () => {
    let state = reduceTimeline(createInitialTimeline(), { type: "text-delta", delta: "x" });
    state = reduceTimeline(
      state,
      { type: "session-opened", sessionId: "different", modelOverrides: { build: null, plan: null } },
      { currentSessionId: "old", isRestoring: false },
    );
    expect(state).toEqual([]);
  });

  it("session-opened with null currentSessionId clears timeline (first session)", () => {
    let state = reduceTimeline(createInitialTimeline(), { type: "text-delta", delta: "x" });
    state = reduceTimeline(
      state,
      { type: "session-opened", sessionId: "first", modelOverrides: { build: null, plan: null } },
      { currentSessionId: null, isRestoring: false },
    );
    expect(state).toEqual([]);
  });

  it("status:retrying finalizes streaming content like non-streaming status", () => {
    let state = reduceTimeline(createInitialTimeline(), { type: "text-delta", delta: "partial" });
    expect(state[0]).toMatchObject({ isStreaming: true });
    state = reduceTimeline(state, { type: "status", runtimeState: "retrying", retryAttempt: 1, retryMaxAttempts: 5 });
    expect(state[0]).toMatchObject({ isStreaming: false, text: "partial" });
  });

  it("tool-end for unknown toolCallId is a no-op", () => {
    const state = reduceTimeline(createInitialTimeline(), {
      type: "tool-end",
      toolName: "read",
      toolCallId: "missing",
      isError: false,
    });
    expect(state).toEqual([]);
  });

  it("hydrates edit file-change from tool-end result details", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "tool-start",
      toolName: "edit",
      toolCallId: "call_edit",
      args: { path: "/tmp/a.ts", edits: [{ op: "update" }] },
    });
    expect(state[0]).toMatchObject({ kind: "file-change", before: undefined, after: "" });

    state = reduceTimeline(state, {
      type: "tool-end",
      toolName: "edit",
      toolCallId: "call_edit",
      isError: false,
      result: {
        details: { oldText: "old", newText: "new", diff: "@@ -1 +1 @@\n-old\n+new", path: "/tmp/final.ts" },
      },
    });

    expect(state[0]).toMatchObject({
      kind: "file-change",
      filePath: "/tmp/final.ts",
      before: "old",
      after: "new",
      diff: "@@ -1 +1 @@\n-old\n+new",
    });
  });

  it("hydrates write file-change resolvedPath from tool-end result details", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "tool-start",
      toolName: "write",
      toolCallId: "call_write",
      args: { path: "/tmp/new.ts", content: "x" },
    });

    state = reduceTimeline(state, {
      type: "tool-end",
      toolName: "write",
      toolCallId: "call_write",
      isError: false,
      result: { details: { resolvedPath: "/tmp/resolved/new.ts" } },
    });

    expect(state[0]).toMatchObject({
      kind: "file-change",
      filePath: "/tmp/resolved/new.ts",
    });
  });

  it("file-change item has completed: false on tool-start", () => {
    const state = reduceTimeline(createInitialTimeline(), {
      type: "tool-start",
      toolName: "edit",
      toolCallId: "call_edit",
      args: { path: "/tmp/x.ts", edits: [{ old_text: "a", new_text: "b" }] },
    });

    expect(state).toHaveLength(1);
    expect(state[0]).toMatchObject({
      kind: "file-change",
      completed: false,
      restored: false,
    });
  });

  it("file-change item gets completed: true on tool-end", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "tool-start",
      toolName: "edit",
      toolCallId: "call_edit",
      args: { path: "/tmp/x.ts", edits: [{ old_text: "a", new_text: "b" }] },
    });

    state = reduceTimeline(state, {
      type: "tool-end",
      toolName: "edit",
      toolCallId: "call_edit",
      isError: false,
      result: { details: { oldText: "a", newText: "b", diff: "-a\n+b", path: "/tmp/x.ts" } },
    });

    expect(state).toHaveLength(1);
    expect(state[0]).toMatchObject({
      kind: "file-change",
      completed: true,
    });
  });

  it("file-change item has restored: true when built with isRestoring option", () => {
    const state = reduceTimeline(
      createInitialTimeline(),
      {
        type: "tool-start",
        toolName: "edit",
        toolCallId: "call_edit",
        args: { path: "/tmp/x.ts", edits: [{ old_text: "a", new_text: "b" }] },
      },
      { isRestoring: true },
    );

    expect(state).toHaveLength(1);
    expect(state[0]).toMatchObject({
      kind: "file-change",
      completed: false,
      restored: true,
    });
  });

  it("edit tool-start infers operation modified", () => {
    const state = reduceTimeline(createInitialTimeline(), {
      type: "tool-start",
      toolName: "edit",
      toolCallId: "call_edit",
      args: { path: "/tmp/x.ts", edits: [{ old_text: "a", new_text: "b" }] },
    });
    expect(state[0]).toMatchObject({
      kind: "file-change",
      operation: "modified",
      completed: false,
    });
  });

  it("write tool-start infers operation added", () => {
    const state = reduceTimeline(createInitialTimeline(), {
      type: "tool-start",
      toolName: "write",
      toolCallId: "call_write",
      args: { path: "/tmp/new.ts", content: "x" },
    });
    expect(state[0]).toMatchObject({
      kind: "file-change",
      operation: "added",
      completed: false,
    });
  });

  it("edit patch op delete tool-start infers operation deleted", () => {
    const state = reduceTimeline(createInitialTimeline(), {
      type: "tool-start",
      toolName: "edit",
      toolCallId: "call_edit",
      args: { path: "/tmp/x.ts", edits: [{ op: "delete" }] },
    });
    expect(state[0]).toMatchObject({ kind: "file-change", operation: "deleted" });
  });

  it("delete tool tool-start produces deleted file-change row", () => {
    const state = reduceTimeline(createInitialTimeline(), {
      type: "tool-start",
      toolName: "delete",
      toolCallId: "call_delete",
      args: { path: "/tmp/x.ts" },
    });
    expect(state[0]).toMatchObject({
      kind: "file-change",
      toolName: "delete",
      operation: "deleted",
      filePath: "/tmp/x.ts",
      after: "",
      completed: false,
    });
  });

  it("tool-end result details.op create overrides inferred operation", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "tool-start",
      toolName: "edit",
      toolCallId: "call_edit",
      args: { path: "/tmp/x.ts", edits: [{ old_text: "a", new_text: "b" }] },
    });
    expect(state[0]).toMatchObject({ operation: "modified" });

    state = reduceTimeline(state, {
      type: "tool-end",
      toolName: "edit",
      toolCallId: "call_edit",
      isError: false,
      result: {
        details: { op: "create", path: "/tmp/new.ts", oldText: "a", newText: "b" },
      },
    });
    expect(state[0]).toMatchObject({ kind: "file-change", operation: "added" });
  });

  it("tool-end result details.op delete overrides inferred operation", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "tool-start",
      toolName: "edit",
      toolCallId: "call_edit",
      args: { path: "/tmp/x.ts", edits: [{ old_text: "a", new_text: "b" }] },
    });
    state = reduceTimeline(state, {
      type: "tool-end",
      toolName: "edit",
      toolCallId: "call_edit",
      isError: false,
      result: { details: { op: "delete" } },
    });
    expect(state[0]).toMatchObject({ kind: "file-change", operation: "deleted" });
  });

  it("expands perFileResults into one file-change row per entry in place", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "text-delta",
      delta: "editing files\n",
    });
    state = reduceTimeline(state, {
      type: "tool-start",
      toolName: "edit",
      toolCallId: "call_multi",
      args: { path: "/tmp/x.ts", edits: [{ old_text: "a", new_text: "b" }] },
    });
    const originalId = state[1].id;

    state = reduceTimeline(state, {
      type: "tool-end",
      toolName: "edit",
      toolCallId: "call_multi",
      isError: false,
      result: {
        details: {
          perFileResults: [
            { path: "/tmp/a.ts", oldText: "a1", newText: "b1", diff: "-a1\n+b1", op: "create" },
            { path: "/tmp/b.ts", oldText: "a2", newText: "b2", diff: "-a2\n+b2", op: "delete" },
            { path: "/tmp/c.ts", oldText: "a3", newText: "b3", diff: "-a3\n+b3", op: "update" },
          ],
        },
      },
    });

    expect(state).toHaveLength(4);
    expect(state[0]).toMatchObject({ kind: "message" });
    const rows = state.slice(1) as FileChangeTimelineItem[];
    expect(rows.every((row) => row.toolCallId === "call_multi" && row.completed)).toBe(true);
    expect(new Set(rows.map((row) => row.id)).size).toBe(3);
    expect(rows[0].id).toBe(originalId);
    expect(rows.map((row) => row.operation)).toEqual(["added", "deleted", "modified"]);
    expect(rows.map((row) => row.filePath)).toEqual(["/tmp/a.ts", "/tmp/b.ts", "/tmp/c.ts"]);
    expect(rows[0]).toMatchObject({ before: "a1", after: "b1", diff: "-a1\n+b1", completed: true });
    expect(rows[1]).toMatchObject({ before: "a2", after: "b2", diff: "-a2\n+b2", completed: true });
    expect(rows[2]).toMatchObject({ before: "a3", after: "b3", diff: "-a3\n+b3", completed: true });
  });

  it("later tool-end without perFileResults does not re-expand", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "tool-start",
      toolName: "edit",
      toolCallId: "call_multi",
      args: { path: "/tmp/x.ts", edits: [{ old_text: "a", new_text: "b" }] },
    });
    state = reduceTimeline(state, {
      type: "tool-end",
      toolName: "edit",
      toolCallId: "call_multi",
      isError: false,
      result: {
        details: {
          perFileResults: [
            { path: "/tmp/a.ts", oldText: "a1", newText: "b1", diff: "-a1\n+b1", op: "create" },
            { path: "/tmp/b.ts", oldText: "a2", newText: "b2", diff: "-a2\n+b2", op: "delete" },
            { path: "/tmp/c.ts", oldText: "a3", newText: "b3", diff: "-a3\n+b3", op: "update" },
          ],
        },
      },
    });
    const snapshot = state.map((row) => {
      const fc = row as FileChangeTimelineItem;
      return { id: fc.id, filePath: fc.filePath, operation: fc.operation, before: fc.before, after: fc.after, diff: fc.diff };
    });
    expect(state).toHaveLength(3);

    state = reduceTimeline(state, {
      type: "tool-end",
      toolName: "edit",
      toolCallId: "call_multi",
      isError: true,
      result: "unexpected failure",
    });

    expect(state).toHaveLength(3);
    state.forEach((row, index) => {
      const fc = row as FileChangeTimelineItem;
      expect(fc.kind).toBe("file-change");
      expect(fc.id).toBe(snapshot[index].id);
      expect(fc.filePath).toBe(snapshot[index].filePath);
      expect(fc.operation).toBe(snapshot[index].operation);
      expect(fc.before).toBe(snapshot[index].before);
      expect(fc.after).toBe(snapshot[index].after);
      expect(fc.diff).toBe(snapshot[index].diff);
      expect(fc.completed).toBe(true);
      expect(fc.isError).toBe(true);
    });
  });

  it("error tool-end keeps the file-change row with failed state", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "tool-start",
      toolName: "edit",
      toolCallId: "call_edit",
      args: { path: "/tmp/x.ts", edits: [{ old_text: "a", new_text: "b" }] },
    });
    state = reduceTimeline(state, {
      type: "tool-end",
      toolName: "edit",
      toolCallId: "call_edit",
      isError: true,
      result: "boom",
    });
    expect(state).toHaveLength(1);
    expect(state[0]).toMatchObject({
      kind: "file-change",
      isError: true,
      completed: true,
      errorDetail: "boom",
    });
  });

  it("file-change row stays incomplete without tool-end", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "tool-start",
      toolName: "edit",
      toolCallId: "call_edit",
      args: { path: "/tmp/x.ts", edits: [{ old_text: "a", new_text: "b" }] },
    });
    state = reduceTimeline(state, {
      type: "tool-start",
      toolName: "read",
      toolCallId: "call_read",
      args: { filePath: "/tmp/y.ts" },
    });
    expect(state[0]).toMatchObject({ kind: "file-change", completed: false, isError: false });
  });

  it("status ready appends a turn-end item spanning user message to end", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "user-message",
      text: "go",
    }, { now: 1000 });
    state = reduceTimeline(state, {
      type: "text-delta",
      delta: "hi",
    }, { now: 2000 });
    state = reduceTimeline(state, { type: "status", runtimeState: "ready" }, { now: 5000 });

    const last = state[state.length - 1];
    expect(last).toMatchObject({
      kind: "turn-end",
      startedAt: 1000,
      endedAt: 5000,
      endReason: "completed",
    });
  });

  it("status ready with turnEnd aborted records the aborted reason", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "user-message",
      text: "go",
    }, { now: 1000 });
    state = reduceTimeline(state, { type: "status", runtimeState: "ready", turnEnd: { reason: "aborted", final: true } }, { now: 5000 });

    const last = state[state.length - 1];
    expect(last).toMatchObject({
      kind: "turn-end",
      startedAt: 1000,
      endedAt: 5000,
      endReason: "aborted",
    });
  });

  it("status ready with turnEnd final false does not append a turn-end", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "user-message",
      text: "go",
    }, { now: 1000 });
    state = reduceTimeline(state, { type: "status", runtimeState: "ready", turnEnd: { reason: "completed", final: false } }, { now: 5000 });

    expect(state.some((item) => item.kind === "turn-end")).toBe(false);
  });

  it("stop then rerun produces two turn-end items with per-turn windows", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "user-message",
      text: "first",
    }, { now: 1000 });
    state = reduceTimeline(state, { type: "status", runtimeState: "ready", turnEnd: { reason: "aborted", final: true } }, { now: 5000 });

    state = reduceTimeline(state, {
      type: "user-message",
      text: "second",
    }, { now: 10000 });
    state = reduceTimeline(state, { type: "status", runtimeState: "ready" }, { now: 13000 });

    const turnEnds = state.filter((item) => item.kind === "turn-end");
    expect(turnEnds).toHaveLength(2);
    expect(turnEnds[0]).toMatchObject({ startedAt: 1000, endedAt: 5000, endReason: "aborted" });
    expect(turnEnds[1]).toMatchObject({ startedAt: 10000, endedAt: 13000, endReason: "completed" });
  });

  it("auto-continue streaming drops the stale turn-end and the next ready records the full window", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "user-message",
      text: "go",
    }, { now: 1000 });
    state = reduceTimeline(state, { type: "status", runtimeState: "ready" }, { now: 2000 });
    state = reduceTimeline(state, { type: "status", runtimeState: "streaming" }, { now: 3000 });
    state = reduceTimeline(state, { type: "text-delta", delta: "more" }, { now: 4000 });
    state = reduceTimeline(state, { type: "status", runtimeState: "ready" }, { now: 6000 });

    const turnEnds = state.filter((item) => item.kind === "turn-end");
    expect(turnEnds).toHaveLength(1);
    expect(turnEnds[0]).toMatchObject({ startedAt: 1000, endedAt: 6000, endReason: "completed" });
  });

  it("status error appends a turn-end with the error reason", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "user-message",
      text: "go",
    }, { now: 1000 });
    state = reduceTimeline(state, { type: "status", runtimeState: "error" }, { now: 4000 });

    const turnEnds = state.filter((item) => item.kind === "turn-end");
    expect(turnEnds).toHaveLength(1);
    expect(turnEnds[0]).toMatchObject({ startedAt: 1000, endedAt: 4000, endReason: "error" });
  });

  it("status ready without a user message does not append a turn-end", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "text-delta",
      delta: "hi",
    }, { now: 1000 });
    state = reduceTimeline(state, { type: "status", runtimeState: "ready" }, { now: 5000 });

    expect(state.some((item) => item.kind === "turn-end")).toBe(false);
  });

  it("repeated ready on an already closed turn does not append a second turn-end", () => {
    let state = reduceTimeline(createInitialTimeline(), {
      type: "user-message",
      text: "go",
    }, { now: 1000 });
    state = reduceTimeline(state, { type: "status", runtimeState: "ready" }, { now: 5000 });
    state = reduceTimeline(state, { type: "status", runtimeState: "ready" }, { now: 9000 });

    const turnEnds = state.filter((item) => item.kind === "turn-end");
    expect(turnEnds).toHaveLength(1);
    expect(turnEnds[0]).toMatchObject({ startedAt: 1000, endedAt: 5000 });
  });
});

describe("routeToSubagent", () => {
  it("accumulates text-delta into subagent timeline", () => {
    let state = reduceTimeline([], {
      type: "tool-start",
      toolName: "task",
      toolCallId: "task-1",
      args: { subagent_type: "explore", prompt: "scan the repo" },
    });

    state = reduceTimeline(state, {
      type: "text-delta",
      delta: "Hello from subagent",
    }, { parentToolCallId: "task-1" });

    const sa = state.find((i) => i.kind === "subagent");
    expect(sa).toBeDefined();
    if (sa?.kind !== "subagent") throw new Error("expected subagent");
    expect(sa.timeline).toHaveLength(1);
    expect(sa.timeline[0].kind).toBe("message");
    if (sa.timeline[0].kind !== "message") throw new Error("expected message");
    expect(sa.timeline[0].text).toBe("Hello from subagent");
  });

  it("accumulates consecutive text-deltas into one message", () => {
    let state = reduceTimeline([], {
      type: "tool-start",
      toolName: "task",
      toolCallId: "task-1",
      args: { subagent_type: "explore", prompt: "scan" },
    });

    state = reduceTimeline(state, {
      type: "text-delta",
      delta: "Part 1",
    }, { parentToolCallId: "task-1" });

    state = reduceTimeline(state, {
      type: "text-delta",
      delta: " Part 2",
    }, { parentToolCallId: "task-1" });

    const sa = state.find((i) => i.kind === "subagent");
    expect(sa).toBeDefined();
    if (sa?.kind !== "subagent") throw new Error("expected subagent");
    expect(sa.timeline).toHaveLength(1);
    if (sa.timeline[0].kind !== "message") throw new Error("expected message");
    expect(sa.timeline[0].text).toBe("Part 1 Part 2");
  });

  it("adds tool-start to subagent timeline", () => {
    let state = reduceTimeline([], {
      type: "tool-start",
      toolName: "task",
      toolCallId: "task-1",
      args: { subagent_type: "explore", prompt: "scan" },
    });

    state = reduceTimeline(state, {
      type: "tool-start",
      toolName: "read",
      toolCallId: "read-1",
      args: { filePath: "foo.ts" },
    }, { parentToolCallId: "task-1" });

    const sa = state.find((i) => i.kind === "subagent");
    expect(sa).toBeDefined();
    if (sa?.kind !== "subagent") throw new Error("expected subagent");
    expect(sa.timeline).toHaveLength(1);
    expect(sa.timeline[0].kind).toBe("context-read");
  });

  it("marks tool-end on child items", () => {
    let state = reduceTimeline([], {
      type: "tool-start",
      toolName: "task",
      toolCallId: "task-1",
      args: { subagent_type: "explore", prompt: "scan" },
    });

    state = reduceTimeline(state, {
      type: "tool-start",
      toolName: "read",
      toolCallId: "read-1",
      args: { filePath: "foo.ts" },
    }, { parentToolCallId: "task-1" });

    state = reduceTimeline(state, {
      type: "tool-end",
      toolName: "read",
      toolCallId: "read-1",
      isError: false,
      result: "file content",
    }, { parentToolCallId: "task-1" });

    const sa = state.find((i) => i.kind === "subagent");
    expect(sa).toBeDefined();
    if (sa?.kind !== "subagent") throw new Error("expected subagent");
    const child = sa.timeline[0];
    expect(child).toBeDefined();
    if (!("completed" in child)) throw new Error("expected completed field");
    expect(child.completed).toBe(true);
  });
});

describe("deriveMessages", () => {
  it("filters non-message items and strips isStreaming", () => {
    const timeline = [
      { kind: "message", id: "m1", role: "assistant", text: "hi", isStreaming: false },
      { kind: "tool-call", id: "t1", toolCallId: "c1", toolName: "bash", summary: "ls", isError: false },
      { kind: "message", id: "m2", role: "user", text: "ok", isStreaming: false },
    ] as const;
    expect(deriveMessages([...timeline])).toEqual([
      { id: "m1", role: "assistant", text: "hi" },
      { id: "m2", role: "user", text: "ok" },
    ]);
  });
});

describe("compression-boundary event", () => {
  it("adds a compression-boundary item to the timeline when compression starts", () => {
    const state = reduceTimeline(createInitialTimeline(), {
      type: "compression-boundary",
      boundaryId: "boundary-1",
      status: "compressing",
    });

    expect(state).toHaveLength(1);
    const boundary = state[0] as CompressionBoundaryTimelineItem;
    expect(boundary).toMatchObject({
      kind: "compression-boundary",
      id: "boundary-1",
      status: "compressing",
    });
  });

  it("updates the same item when completion shares a boundary ID", () => {
    const compressing = reduceTimeline(createInitialTimeline(), {
      type: "compression-boundary",
      boundaryId: "boundary-1",
      status: "compressing",
    });
    const completed = reduceTimeline(compressing, {
      type: "compression-boundary",
      boundaryId: "boundary-1",
      status: "completed",
    });

    expect(completed).toHaveLength(1);
    expect(completed[0]).toMatchObject({
      kind: "compression-boundary",
      id: "boundary-1",
      status: "completed",
    });
  });

  it("records failed status and error message", () => {
    const compressing = reduceTimeline(createInitialTimeline(), {
      type: "compression-boundary",
      boundaryId: "boundary-1",
      status: "compressing",
    });
    const failed = reduceTimeline(compressing, {
      type: "compression-boundary",
      boundaryId: "boundary-1",
      status: "failed",
      errorMessage: "Compression failed",
    });

    expect(failed[0]).toMatchObject({
      kind: "compression-boundary",
      status: "failed",
      errorMessage: "Compression failed",
    });
  });

  it("does not add a second item for a duplicate compression start", () => {
    const first = reduceTimeline(createInitialTimeline(), {
      type: "compression-boundary",
      boundaryId: "boundary-1",
      status: "compressing",
    });
    const duplicate = reduceTimeline(first, {
      type: "compression-boundary",
      boundaryId: "boundary-1",
      status: "compressing",
    });

    expect(duplicate).toHaveLength(1);
    expect(duplicate[0]).toBe(first[0]);
  });

  it("keeps different boundary IDs as independent timeline items", () => {
    const first = reduceTimeline(createInitialTimeline(), {
      type: "compression-boundary",
      boundaryId: "boundary-1",
      status: "compressing",
    });
    const second = reduceTimeline(first, {
      type: "compression-boundary",
      boundaryId: "boundary-2",
      status: "compressing",
    });

    expect(second).toHaveLength(2);
    expect(second.map((item) => item.id)).toEqual(["boundary-1", "boundary-2"]);
  });

  it("inserts a completed item when completion arrives before compression starts", () => {
    const state = reduceTimeline(createInitialTimeline(), {
      type: "compression-boundary",
      boundaryId: "boundary-1",
      status: "completed",
    });

    expect(state).toHaveLength(1);
    expect(state[0]).toMatchObject({
      kind: "compression-boundary",
      id: "boundary-1",
      status: "completed",
    });
  });

  it("ignores an orphan runtime-not-ready failure", () => {
    const state = reduceTimeline(createInitialTimeline(), {
      type: "compression-boundary",
      boundaryId: "boundary-1",
      status: "failed",
      errorMessage: "Runtime not ready",
    });

    expect(state).toEqual([]);
  });
});

describe("skill-state events", () => {
  it("appends a skill-state item for phase required", () => {
    const state = reduceTimeline(createInitialTimeline(), {
      type: "skill-state",
      phase: "required",
      skillName: "prj-required",
      origin: "project-instruction",
    });

    expect(state).toHaveLength(1);
    expect(state[0]).toMatchObject({
      kind: "skill-state",
      phase: "required",
      skillName: "prj-required",
      origin: "project-instruction",
    });
  });

  it("appends a loaded item with skillName and contentHash", () => {
    const state = reduceTimeline(createInitialTimeline(), {
      type: "skill-state",
      phase: "loaded",
      skillName: "prj-required",
      contentHash: "abc123",
    });

    expect(state[0]).toMatchObject({
      kind: "skill-state",
      phase: "loaded",
      skillName: "prj-required",
      contentHash: "abc123",
    });
  });

  it("includes denyCode and toolName for denied", () => {
    const state = reduceTimeline(createInitialTimeline(), {
      type: "skill-state",
      phase: "denied",
      skillName: "prj-required",
      denyCode: "SKILL_REQUIRED",
      toolName: "edit",
    });

    expect(state[0]).toMatchObject({
      kind: "skill-state",
      phase: "denied",
      skillName: "prj-required",
      denyCode: "SKILL_REQUIRED",
      toolName: "edit",
    });
  });

  it("ignores discovered events", () => {
    const state = reduceTimeline(createInitialTimeline(), {
      type: "skill-state",
      phase: "discovered",
      skillName: "prj-required",
    });

    expect(state).toEqual([]);
  });

  it("appends a stale item with the correct phase", () => {
    const state = reduceTimeline(createInitialTimeline(), {
      type: "skill-state",
      phase: "stale",
      skillName: "prj-required",
    });

    expect(state[0]).toMatchObject({
      kind: "skill-state",
      phase: "stale",
      skillName: "prj-required",
    });
  });

  it("finalizes a trailing streaming assistant before appending", () => {
    let state = reduceTimeline(createInitialTimeline(), { type: "text-delta", delta: "x" });
    expect(state[0]).toMatchObject({ isStreaming: true });

    state = reduceTimeline(state, {
      type: "skill-state",
      phase: "required",
      skillName: "prj-required",
    });

    expect(state).toHaveLength(2);
    expect(state[0]).toMatchObject({
      kind: "message",
      role: "assistant",
      isStreaming: false,
    });
    expect(state[1]).toMatchObject({
      kind: "skill-state",
      phase: "required",
      skillName: "prj-required",
    });
  });
});

describe("routeToSubagent skill-state replay", () => {
  it("routes skill-state events into the subagent timeline", () => {
    let state = reduceTimeline([], {
      type: "tool-start",
      toolName: "task",
      toolCallId: "task-1",
      args: { subagent_type: "explore", prompt: "scan" },
    });

    state = reduceTimeline(
      state,
      {
        type: "skill-state",
        phase: "loaded",
        skillName: "prj-required",
        contentHash: "hash",
      },
      { parentToolCallId: "task-1" },
    );

    const sa = state.find((i) => i.kind === "subagent");
    expect(sa).toBeDefined();
    if (sa?.kind !== "subagent") throw new Error("expected subagent");
    expect(sa.timeline).toHaveLength(1);
    expect(sa.timeline[0]).toMatchObject({
      kind: "skill-state",
      phase: "loaded",
      skillName: "prj-required",
    });
  });

  it("skips discovered skill-state events in the subagent timeline", () => {
    let state = reduceTimeline([], {
      type: "tool-start",
      toolName: "task",
      toolCallId: "task-1",
      args: { subagent_type: "explore", prompt: "scan" },
    });

    state = reduceTimeline(
      state,
      {
        type: "skill-state",
        phase: "discovered",
        skillName: "prj-required",
      },
      { parentToolCallId: "task-1" },
    );

    const sa = state.find((i) => i.kind === "subagent");
    expect(sa).toBeDefined();
    if (sa?.kind !== "subagent") throw new Error("expected subagent");
    expect(sa.timeline).toHaveLength(0);
  });
});

describe("subagent-progress", () => {
  function progressEvent(
    overrides: Partial<Extract<RuntimeEvent, { type: "subagent-progress" }>> = {},
  ): Extract<RuntimeEvent, { type: "subagent-progress" }> {
    return {
      type: "subagent-progress",
      subagentId: "sa-1",
      agent: "explore",
      index: 0,
      status: "running",
      toolCount: 3,
      requests: 2,
      tokens: 45200,
      ...overrides,
    };
  }

  it("creates a subagent item with progress when lifecycle/tool-start is missing", () => {
    const state = reduceTimeline([], progressEvent({ parentToolCallId: "task-1" }));

    expect(state).toHaveLength(1);
    const sa = state[0];
    if (sa.kind !== "subagent") throw new Error("expected subagent");
    expect(sa.toolCallId).toBe("task-1");
    expect(sa.subagentName).toBe("explore");
    expect(sa.status).toBe("running");
    expect(sa.progress).toEqual({
      lastIntent: undefined,
      currentTool: undefined,
      toolCount: 3,
      requests: 2,
      tokens: 45200,
    });
  });

  it("keys the fallback item by subagentId when parentToolCallId is absent", () => {
    const state = reduceTimeline([], progressEvent());
    const sa = state.find((i) => i.kind === "subagent");
    if (sa?.kind !== "subagent") throw new Error("expected subagent");
    expect(sa.toolCallId).toBe("sa-1");
  });

  it("maps a terminal progress event to the terminal status on fallback creation", () => {
    const state = reduceTimeline([], progressEvent({ parentToolCallId: "task-9", status: "failed" }));
    const sa = state.find((i) => i.kind === "subagent");
    if (sa?.kind !== "subagent") throw new Error("expected subagent");
    expect(sa.status).toBe("error");
    expect(sa.progress).toBeDefined();
  });

  it("updates progress on an existing item without touching status", () => {
    let state = reduceTimeline([], {
      type: "tool-start",
      toolName: "task",
      toolCallId: "task-1",
      args: { subagent_type: "explore", prompt: "scan" },
    });

    state = reduceTimeline(
      state,
      progressEvent({
        parentToolCallId: "task-1",
        currentTool: "read",
        lastIntent: "reading foo.ts",
        toolCount: 5,
      }),
    );

    const sa = state.find((i) => i.kind === "subagent");
    if (sa?.kind !== "subagent") throw new Error("expected subagent");
    expect(sa.status).toBe("running");
    expect(sa.progress).toEqual({
      lastIntent: "reading foo.ts",
      currentTool: "read",
      toolCount: 5,
      requests: 2,
      tokens: 45200,
    });
  });

  it("replaces the tool-start fallback name with the lifecycle agent role (17.x batch args)", () => {
    // SDK 17.x：batch 形态下 role 位于 tasks[].agent，tool-start 的原始参数
    // 里 extractSubagentName 取不到顶层角色，会先得到 fallback "subagent"。
    let state = reduceTimeline([], {
      type: "tool-start",
      toolName: "task",
      toolCallId: "task-1",
      args: {
        context: "Shared background",
        tasks: [{ name: "Scout", agent: "scout", task: "Survey the repo" }],
      },
    });

    const initial = state.find((i) => i.kind === "subagent");
    if (initial?.kind !== "subagent") throw new Error("expected subagent");
    expect(initial.subagentName).toBe("subagent");

    state = reduceTimeline(state, {
      type: "subagent-lifecycle",
      subagentId: "sa-1",
      status: "started",
      agent: "scout",
      parentToolCallId: "task-1",
      index: 0,
      sessionFile: "/tmp/sa-1.jsonl",
    });

    const sa = state.find((i) => i.kind === "subagent");
    if (sa?.kind !== "subagent") throw new Error("expected subagent");
    expect(sa.subagentName).toBe("scout");
    expect(sa.status).toBe("running");
    expect(sa.sessionFile).toBe("/tmp/sa-1.jsonl");
    expect(sa.subagentId).toBe("sa-1");
  });

  it("does not resurrect a terminal item when a late progress event arrives", () => {
    let state = reduceTimeline([], {
      type: "tool-start",
      toolName: "task",
      toolCallId: "task-1",
      args: { subagent_type: "explore", prompt: "scan" },
    });

    state = reduceTimeline(state, {
      type: "subagent-lifecycle",
      subagentId: "sa-1",
      status: "completed",
      agent: "explore",
      parentToolCallId: "task-1",
      index: 0,
      sessionFile: "/tmp/sa-1.jsonl",
    });

    state = reduceTimeline(state, progressEvent({ parentToolCallId: "task-1", currentTool: "bash", toolCount: 7 }));

    const sa = state.find((i) => i.kind === "subagent");
    if (sa?.kind !== "subagent") throw new Error("expected subagent");
    expect(sa.status).toBe("completed");
    expect(sa.sessionFile).toBe("/tmp/sa-1.jsonl");
    expect(sa.progress).toMatchObject({ currentTool: "bash", toolCount: 7 });
  });

  it("routes a nested subagent progress event into the parent item's nested timeline", () => {
    let state = reduceTimeline([], {
      type: "tool-start",
      toolName: "task",
      toolCallId: "task-1",
      args: { subagent_type: "explore", prompt: "scan" },
    });

    state = reduceTimeline(
      state,
      progressEvent({
        subagentId: "sa-2",
        agent: "writer",
        parentToolCallId: "task-2",
        index: 1,
        currentTool: "write",
        toolCount: 2,
      }),
      { parentToolCallId: "task-1" },
    );

    const sa = state.find((i) => i.kind === "subagent");
    if (sa?.kind !== "subagent") throw new Error("expected subagent");
    expect(sa.timeline).toHaveLength(1);
    const child = sa.timeline[0];
    if (child.kind !== "subagent") throw new Error("expected nested subagent");
    expect(child.toolCallId).toBe("task-2");
    expect(child.subagentName).toBe("writer");
    expect(child.status).toBe("running");
    expect(child.progress).toMatchObject({ currentTool: "write", toolCount: 2 });

    // 后续 progress 事件更新嵌套卡片，不改其 status
    state = reduceTimeline(
      state,
      progressEvent({
        subagentId: "sa-2",
        agent: "writer",
        parentToolCallId: "task-2",
        index: 1,
        currentTool: "edit",
        toolCount: 4,
      }),
      { parentToolCallId: "task-1" },
    );

    const sa2 = state.find((i) => i.kind === "subagent");
    if (sa2?.kind !== "subagent") throw new Error("expected subagent");
    const child2 = sa2.timeline[0];
    if (child2.kind !== "subagent") throw new Error("expected nested subagent");
    expect(child2.status).toBe("running");
    expect(child2.progress).toMatchObject({ currentTool: "edit", toolCount: 4 });
  });
});

describe("async background task", () => {
  /** task 工具的 tool-start（同步/异步共用同一卡片）。 */
  function taskStart(): Extract<RuntimeEvent, { type: "tool-start" }> {
    return {
      type: "tool-start",
      toolName: "task",
      toolCallId: "task-1",
      args: { subagent_type: "explore", prompt: "scan" },
    };
  }

  /** task 工具的 tool-end：background 默认为 true，即 SDK 异步注册后立即返回。 */
  function taskEnd(
    overrides: Partial<Extract<RuntimeEvent, { type: "tool-end" }>> = {},
  ): Extract<RuntimeEvent, { type: "tool-end" }> {
    return {
      type: "tool-end",
      toolName: "task",
      toolCallId: "task-1",
      isError: false,
      result: "Spawned agent explore (sa-1) in the background",
      background: true,
      ...overrides,
    };
  }

  function firstSubagent(state: TimelineItem[]) {
    const sa = state.find((i) => i.kind === "subagent");
    if (sa?.kind !== "subagent") throw new Error("expected subagent");
    return sa;
  }

  it("keeps the card running after a background tool-end and completes it on lifecycle", () => {
    let state = reduceTimeline([], taskStart());
    expect(firstSubagent(state).status).toBe("running");

    state = reduceTimeline(state, taskEnd());
    const afterToolEnd = firstSubagent(state);
    // 异步注册返回不是终态，也不能用 "Spawned agent..." 回执覆盖 result。
    expect(afterToolEnd.status).toBe("running");
    expect(afterToolEnd.result).toBeUndefined();

    state = reduceTimeline(state, {
      type: "subagent-lifecycle",
      subagentId: "sa-1",
      status: "completed",
      agent: "explore",
      parentToolCallId: "task-1",
      index: 0,
      sessionFile: "/tmp/sa-1.jsonl",
    });

    expect(firstSubagent(state).status).toBe("completed");
  });

  it("keeps the card running when the main turn reports ready after a background tool-end", () => {
    let state = reduceTimeline([], taskStart());
    state = reduceTimeline(state, taskEnd());
    state = reduceTimeline(state, { type: "status", runtimeState: "ready" });

    expect(firstSubagent(state).status).toBe("running");
  });

  it("marks the card as error when the runtime reports a status error", () => {
    let state = reduceTimeline([], taskStart());
    state = reduceTimeline(state, { type: "status", runtimeState: "error" });

    expect(firstSubagent(state).status).toBe("error");
  });

  it("still completes the card on a synchronous tool-end without background", () => {
    let state = reduceTimeline([], taskStart());
    state = reduceTimeline(state, taskEnd({ background: undefined }));

    expect(firstSubagent(state).status).toBe("completed");
  });

  it("advances a running card to error on a terminal failed progress event", () => {
    let state = reduceTimeline([], taskStart());
    state = reduceTimeline(state, {
      type: "subagent-progress",
      subagentId: "sa-1",
      agent: "explore",
      parentToolCallId: "task-1",
      index: 0,
      status: "failed",
      toolCount: 2,
      requests: 1,
      tokens: 1200,
    });

    expect(firstSubagent(state).status).toBe("error");
  });
});

describe("nested async background task", () => {
  /** 顶层子代理卡片：tool-start(task-1) + lifecycle started(sa-1)。 */
  function topLevelState(): TimelineItem[] {
    let state = reduceTimeline([], {
      type: "tool-start",
      toolName: "task",
      toolCallId: "task-1",
      args: { subagent_type: "explore", prompt: "scan" },
    });
    state = reduceTimeline(state, {
      type: "subagent-lifecycle",
      subagentId: "sa-1",
      status: "started",
      agent: "explore",
      parentToolCallId: "task-1",
      index: 0,
      sessionFile: "/tmp/sa-1.jsonl",
    });
    return state;
  }

  /** 子代理内部再派 task 的 tool-start，路由进父卡片的嵌套 timeline。 */
  function nestedTaskStart(state: TimelineItem[]): TimelineItem[] {
    return reduceTimeline(
      state,
      {
        type: "tool-start",
        toolName: "task",
        toolCallId: "task-2",
        args: { subagent_type: "writer", prompt: "write docs" },
      },
      { parentToolCallId: "task-1", subagentId: "sa-1" },
    );
  }

  function nestedSubagent(state: TimelineItem[]) {
    const sa = state.find((i) => i.kind === "subagent");
    if (sa?.kind !== "subagent") throw new Error("expected subagent");
    const child = sa.timeline.find((c) => c.kind === "subagent");
    if (child?.kind !== "subagent") throw new Error("expected nested subagent");
    return child;
  }

  it("keeps a nested card running after a background tool-end", () => {
    let state = nestedTaskStart(topLevelState());
    expect(nestedSubagent(state).status).toBe("running");

    // 嵌套 task 异步注册后台 job 后立即返回：回执不得把嵌套卡片标为终态，
    // 也不得用回执文本覆盖 result。
    state = reduceTimeline(
      state,
      {
        type: "tool-end",
        toolName: "task",
        toolCallId: "task-2",
        isError: false,
        result: "Spawned agent writer (sa-2) in the background",
        background: true,
      },
      { parentToolCallId: "task-1", subagentId: "sa-1" },
    );

    const child = nestedSubagent(state);
    expect(child.status).toBe("running");
    expect(child.result).toBeUndefined();
  });

  it("advances a nested running card to error on a terminal failed progress event", () => {
    let state = nestedTaskStart(topLevelState());
    expect(nestedSubagent(state).status).toBe("running");

    state = reduceTimeline(
      state,
      {
        type: "subagent-progress",
        subagentId: "sa-2",
        agent: "writer",
        parentToolCallId: "task-2",
        index: 1,
        status: "failed",
        toolCount: 2,
        requests: 1,
        tokens: 800,
      },
      { parentToolCallId: "task-1", subagentId: "sa-1" },
    );

    const child = nestedSubagent(state);
    expect(child.status).toBe("error");
    expect(child.subagentId).toBe("sa-2");
  });
});

describe("subagent-follow-up", () => {
  /** 构造一个已完成、带 progress 的子代理卡片（tool-start → lifecycle completed → progress）。 */
  function buildCompletedSubagent(): TimelineItem[] {
    let state = reduceTimeline([], {
      type: "tool-start",
      toolName: "task",
      toolCallId: "task-1",
      args: { subagent_type: "explore", prompt: "scan" },
    });
    state = reduceTimeline(state, {
      type: "subagent-lifecycle",
      subagentId: "sa-1",
      status: "completed",
      agent: "explore",
      parentToolCallId: "task-1",
      index: 0,
      sessionFile: "/tmp/sa-1.jsonl",
    });
    state = reduceTimeline(state, {
      type: "subagent-progress",
      subagentId: "sa-1",
      agent: "explore",
      parentToolCallId: "task-1",
      index: 0,
      status: "completed",
      toolCount: 4,
      requests: 2,
      tokens: 1000,
    });
    return state;
  }

  it("appends a user message, flips completed→running, clears progress and records subagentId", () => {
    let state = buildCompletedSubagent();
    const before = state.find((i) => i.kind === "subagent");
    if (before?.kind !== "subagent") throw new Error("expected subagent");
    expect(before.status).toBe("completed");
    expect(before.progress).toBeDefined();
    expect(before.subagentId).toBe("sa-1");

    state = reduceTimeline(state, {
      type: "subagent-follow-up",
      subagentId: "sa-1",
      message: "继续做",
      parentToolCallId: "task-1",
    });

    const after = state.find((i) => i.kind === "subagent");
    if (after?.kind !== "subagent") throw new Error("expected subagent");
    expect(after.status).toBe("running");
    expect(after.progress).toBeUndefined();
    expect(after.timeline).toHaveLength(1);
    const msg = after.timeline[0];
    if (msg.kind !== "message") throw new Error("expected message");
    expect(msg.role).toBe("user");
    expect(msg.text).toBe("继续做");
    expect(msg.isStreaming).toBe(false);
  });

  it("keeps an already-running status unchanged when another follow-up arrives", () => {
    let state = buildCompletedSubagent();
    state = reduceTimeline(state, {
      type: "subagent-follow-up",
      subagentId: "sa-1",
      message: "第一轮",
      parentToolCallId: "task-1",
    });
    const before = state.find((i) => i.kind === "subagent");
    if (before?.kind !== "subagent") throw new Error("expected subagent");
    expect(before.status).toBe("running");

    state = reduceTimeline(state, {
      type: "subagent-follow-up",
      subagentId: "sa-1",
      message: "第二轮",
      parentToolCallId: "task-1",
    });

    const after = state.find((i) => i.kind === "subagent");
    if (after?.kind !== "subagent") throw new Error("expected subagent");
    expect(after.status).toBe("running");
    // 每条 follow-up 消息都保留在嵌套 timeline 里
    expect(after.timeline).toHaveLength(2);
  });

  it("routes a follow-up to a nested subagent child and revives it", () => {
    let state = reduceTimeline([], {
      type: "tool-start",
      toolName: "task",
      toolCallId: "task-1",
      args: { subagent_type: "explore", prompt: "scan" },
    });
    // 嵌套子代理：task-2 跑在 task-1 内部
    state = reduceTimeline(
      state,
      {
        type: "tool-start",
        toolName: "task",
        toolCallId: "task-2",
        args: { subagent_type: "writer", prompt: "write" },
      },
      { parentToolCallId: "task-1" },
    );
    state = reduceTimeline(
      state,
      {
        type: "tool-end",
        toolName: "task",
        toolCallId: "task-2",
        isError: false,
        result: "done",
      },
      { parentToolCallId: "task-1" },
    );
    state = reduceTimeline(
      state,
      {
        type: "subagent-progress",
        subagentId: "sa-2",
        agent: "writer",
        parentToolCallId: "task-2",
        index: 1,
        status: "completed",
        toolCount: 2,
        requests: 1,
        tokens: 500,
      },
      { parentToolCallId: "task-1" },
    );

    const sa = state.find((i) => i.kind === "subagent");
    if (sa?.kind !== "subagent") throw new Error("expected subagent");
    const child = sa.timeline[0];
    if (child.kind !== "subagent") throw new Error("expected nested subagent");
    expect(child.status).toBe("completed");
    expect(child.progress).toBeDefined();

    state = reduceTimeline(
      state,
      {
        type: "subagent-follow-up",
        subagentId: "sa-2",
        message: "继续写",
        parentToolCallId: "task-2",
      },
      { parentToolCallId: "task-1" },
    );

    const sa2 = state.find((i) => i.kind === "subagent");
    if (sa2?.kind !== "subagent") throw new Error("expected subagent");
    const child2 = sa2.timeline[0];
    if (child2.kind !== "subagent") throw new Error("expected nested subagent");
    expect(child2.status).toBe("running");
    expect(child2.progress).toBeUndefined();
    expect(child2.subagentId).toBe("sa-2");
    expect(child2.timeline).toHaveLength(1);
    const msg = child2.timeline[0];
    if (msg.kind !== "message") throw new Error("expected message");
    expect(msg.role).toBe("user");
    expect(msg.text).toBe("继续写");
  });
});

describe("batch parallel subagents (shared parentToolCallId)", () => {
  it("creates separate cards for two subagents in one batch task call", () => {
    // 1. 一个 tool-start（batch 形态：args.tasks 两个条目），创建占位卡片
    let state = reduceTimeline([], {
      type: "tool-start",
      toolName: "task",
      toolCallId: "task-1",
      args: {
        context: "Shared background",
        tasks: [
          { name: "Scout", agent: "scout", task: "Survey the repo" },
          { name: "Writer", agent: "writer", task: "Write docs" },
        ],
      },
    });
    // 初始一个占位卡片（未绑定 subagentId）
    expect(state.filter((i) => i.kind === "subagent")).toHaveLength(1);

    // 2. 第一个 lifecycle started（sa-1）采用占位
    state = reduceTimeline(state, {
      type: "subagent-lifecycle",
      subagentId: "sa-1",
      status: "started",
      agent: "scout",
      parentToolCallId: "task-1",
      index: 0,
      sessionFile: "/tmp/sa-1.jsonl",
    });

    // 3. 第二个 lifecycle started（sa-2，同 parentToolCallId，不同 subagentId）→ 新建第二张卡
    state = reduceTimeline(state, {
      type: "subagent-lifecycle",
      subagentId: "sa-2",
      status: "started",
      agent: "writer",
      parentToolCallId: "task-1",
      index: 1,
      sessionFile: "/tmp/sa-2.jsonl",
    });

    const subagents = state.filter((i) => i.kind === "subagent");
    expect(subagents).toHaveLength(2);

    const sa1 = subagents.find((i) => i.kind === "subagent" && i.subagentId === "sa-1");
    const sa2 = subagents.find((i) => i.kind === "subagent" && i.subagentId === "sa-2");
    expect(sa1).toBeDefined();
    expect(sa2).toBeDefined();
    if (!sa1 || sa1.kind !== "subagent" || !sa2 || sa2.kind !== "subagent") throw new Error("expected subagents");

    expect(sa1.subagentName).toBe("scout");
    expect(sa1.sessionFile).toBe("/tmp/sa-1.jsonl");
    expect(sa1.status).toBe("running");
    expect(sa2.subagentName).toBe("writer");
    expect(sa2.sessionFile).toBe("/tmp/sa-2.jsonl");
    expect(sa2.status).toBe("running");
  });

  it("progress events update only the matching subagent card", () => {
    // 建立两张卡
    let state = reduceTimeline([], {
      type: "tool-start",
      toolName: "task",
      toolCallId: "task-1",
      args: { context: "bg", tasks: [{ agent: "scout", task: "a" }, { agent: "writer", task: "b" }] },
    });
    state = reduceTimeline(state, { type: "subagent-lifecycle", subagentId: "sa-1", status: "started", agent: "scout", parentToolCallId: "task-1", index: 0 });
    state = reduceTimeline(state, { type: "subagent-lifecycle", subagentId: "sa-2", status: "started", agent: "writer", parentToolCallId: "task-1", index: 1 });

    // sa-1 的 progress
    state = reduceTimeline(state, {
      type: "subagent-progress",
      subagentId: "sa-1",
      agent: "scout",
      parentToolCallId: "task-1",
      index: 0,
      status: "running",
      currentTool: "read",
      toolCount: 3,
      requests: 1,
      tokens: 100,
    });
    // sa-2 的 progress
    state = reduceTimeline(state, {
      type: "subagent-progress",
      subagentId: "sa-2",
      agent: "writer",
      parentToolCallId: "task-1",
      index: 1,
      status: "running",
      currentTool: "edit",
      toolCount: 5,
      requests: 2,
      tokens: 200,
    });

    const subs = state.filter((i) => i.kind === "subagent");
    expect(subs).toHaveLength(2);
    const sa1 = subs.find((i) => i.kind === "subagent" && i.subagentId === "sa-1");
    const sa2 = subs.find((i) => i.kind === "subagent" && i.subagentId === "sa-2");
    if (!sa1 || sa1.kind !== "subagent" || !sa2 || sa2.kind !== "subagent") throw new Error("expected subagents");
    expect(sa1.progress).toMatchObject({ currentTool: "read", toolCount: 3 });
    expect(sa2.progress).toMatchObject({ currentTool: "edit", toolCount: 5 });
    // sa-1 的 progress 没被 sa-2 覆盖
    expect(sa1.progress?.tokens).toBe(100);
  });

  it("completing one subagent does not affect the other", () => {
    let state = reduceTimeline([], {
      type: "tool-start",
      toolName: "task",
      toolCallId: "task-1",
      args: { tasks: [{ agent: "scout", task: "a" }, { agent: "writer", task: "b" }] },
    });
    state = reduceTimeline(state, { type: "subagent-lifecycle", subagentId: "sa-1", status: "started", agent: "scout", parentToolCallId: "task-1", index: 0, sessionFile: "/tmp/sa-1.jsonl" });
    state = reduceTimeline(state, { type: "subagent-lifecycle", subagentId: "sa-2", status: "started", agent: "writer", parentToolCallId: "task-1", index: 1, sessionFile: "/tmp/sa-2.jsonl" });

    // sa-1 完成
    state = reduceTimeline(state, { type: "subagent-lifecycle", subagentId: "sa-1", status: "completed", agent: "scout", parentToolCallId: "task-1", index: 0, sessionFile: "/tmp/sa-1.jsonl" });

    const subs = state.filter((i) => i.kind === "subagent");
    const sa1 = subs.find((i) => i.kind === "subagent" && i.subagentId === "sa-1");
    const sa2 = subs.find((i) => i.kind === "subagent" && i.subagentId === "sa-2");
    if (!sa1 || sa1.kind !== "subagent" || !sa2 || sa2.kind !== "subagent") throw new Error("expected subagents");
    expect(sa1.status).toBe("completed");
    expect(sa2.status).toBe("running");
  });

  it("routes raw subagent events to the correct card by options.subagentId", () => {
    let state = reduceTimeline([], {
      type: "tool-start",
      toolName: "task",
      toolCallId: "task-1",
      args: { tasks: [{ agent: "scout", task: "a" }, { agent: "writer", task: "b" }] },
    });
    state = reduceTimeline(state, { type: "subagent-lifecycle", subagentId: "sa-1", status: "started", agent: "scout", parentToolCallId: "task-1", index: 0 });
    state = reduceTimeline(state, { type: "subagent-lifecycle", subagentId: "sa-2", status: "started", agent: "writer", parentToolCallId: "task-1", index: 1 });

    // sa-2 的文本事件路由到 sa-2 卡片的嵌套 timeline
    state = reduceTimeline(
      state,
      { type: "text-delta", delta: "Hello from writer" },
      { parentToolCallId: "task-1", subagentId: "sa-2" },
    );

    const subs = state.filter((i) => i.kind === "subagent");
    const sa1 = subs.find((i) => i.kind === "subagent" && i.subagentId === "sa-1");
    const sa2 = subs.find((i) => i.kind === "subagent" && i.subagentId === "sa-2");
    if (!sa1 || sa1.kind !== "subagent" || !sa2 || sa2.kind !== "subagent") throw new Error("expected subagents");
    expect(sa1.timeline).toHaveLength(0);
    expect(sa2.timeline).toHaveLength(1);
    expect(sa2.timeline[0]).toMatchObject({ kind: "message", text: "Hello from writer" });
  });
});

describe("subagent compression boundary routing", () => {
  /** 通过 lifecycle started 事件创建一张子代理卡片（subagentId sa1 / parentToolCallId call_1）。 */
  function buildSubagentTimeline(): TimelineItem[] {
    return reduceTimeline(createInitialTimeline(), {
      type: "subagent-lifecycle",
      subagentId: "sa1",
      status: "started",
      agent: "scout",
      parentToolCallId: "call_1",
      index: 0,
      description: "desc",
    });
  }

  function findSubagent(state: TimelineItem[]) {
    const sa = state.find((i) => i.kind === "subagent");
    if (sa?.kind !== "subagent") throw new Error("expected subagent");
    return sa;
  }

  it("routes a compression boundary into the nested subagent timeline", () => {
    let state = buildSubagentTimeline();
    state = reduceTimeline(
      state,
      { type: "compression-boundary", boundaryId: "b1", status: "compressing" },
      { subagentId: "sa1", parentToolCallId: "call_1" },
    );

    // 顶层时间线不新增 compression-boundary 项
    expect(state.filter((i) => i.kind === "compression-boundary")).toHaveLength(0);
    const sa = findSubagent(state);
    expect(sa.timeline).toHaveLength(1);
    expect(sa.timeline[0]).toMatchObject({
      kind: "compression-boundary",
      id: "b1",
      status: "compressing",
    });
  });

  it("updates the same nested item when completion shares a boundary ID", () => {
    let state = buildSubagentTimeline();
    state = reduceTimeline(
      state,
      { type: "compression-boundary", boundaryId: "b1", status: "compressing" },
      { subagentId: "sa1", parentToolCallId: "call_1" },
    );
    state = reduceTimeline(
      state,
      { type: "compression-boundary", boundaryId: "b1", status: "completed" },
      { subagentId: "sa1", parentToolCallId: "call_1" },
    );

    const sa = findSubagent(state);
    expect(sa.timeline).toHaveLength(1);
    expect(sa.timeline[0]).toMatchObject({
      kind: "compression-boundary",
      id: "b1",
      status: "completed",
    });
  });

  it("does not duplicate the nested item on a repeated compression start", () => {
    let state = buildSubagentTimeline();
    state = reduceTimeline(
      state,
      { type: "compression-boundary", boundaryId: "b1", status: "compressing" },
      { subagentId: "sa1", parentToolCallId: "call_1" },
    );
    state = reduceTimeline(
      state,
      { type: "compression-boundary", boundaryId: "b1", status: "compressing" },
      { subagentId: "sa1", parentToolCallId: "call_1" },
    );

    const sa = findSubagent(state);
    expect(sa.timeline).toHaveLength(1);
    expect(sa.timeline[0]).toMatchObject({
      kind: "compression-boundary",
      id: "b1",
      status: "compressing",
    });
  });

  it("lands on the top-level timeline when no subagent attribution is present", () => {
    let state = buildSubagentTimeline();
    state = reduceTimeline(state, {
      type: "compression-boundary",
      boundaryId: "b2",
      status: "compressing",
    });

    const boundaries = state.filter((i) => i.kind === "compression-boundary");
    expect(boundaries).toHaveLength(1);
    expect(boundaries[0]).toMatchObject({
      kind: "compression-boundary",
      id: "b2",
      status: "compressing",
    });
    // 子代理卡片的嵌套 timeline 不受影响
    const sa = findSubagent(state);
    expect(sa.timeline).toHaveLength(0);
  });

  it("carries contextTokens and contextWindow on the subagent progress", () => {
    let state = buildSubagentTimeline();
    state = reduceTimeline(state, {
      type: "subagent-progress",
      subagentId: "sa1",
      agent: "scout",
      parentToolCallId: "call_1",
      index: 0,
      status: "running",
      task: "t",
      toolCount: 0,
      requests: 0,
      tokens: 0,
      contextTokens: 90000,
      contextWindow: 200000,
    });

    const sa = findSubagent(state);
    expect(sa.progress?.contextTokens).toBe(90000);
    expect(sa.progress?.contextWindow).toBe(200000);
    expect(sa.progress).toMatchObject({
      lastIntent: undefined,
      currentTool: undefined,
      toolCount: 0,
      requests: 0,
      tokens: 0,
      contextTokens: 90000,
      contextWindow: 200000,
    });
  });
});
