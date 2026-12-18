import { describe, expect, it } from "vitest";
import type { RuntimeEventEnvelope } from "@shared/contracts/ipc";
import { TaskCallStack, type SdkEvent } from "./task-call-stack";

function envelope(
  event: RuntimeEventEnvelope["event"],
  extra: Partial<RuntimeEventEnvelope> = {},
): RuntimeEventEnvelope {
  return {
    handle: "test-handle",
    runtimeInstanceId: "test-instance",
    generation: 0,
    eventSeq: 0,
    projectId: "p" as never,
    agentId: "main" as never,
    sessionId: "s1",
    event,
    ...extra,
  };
}

function taskStart(toolCallId: string, assignment?: string): SdkEvent {
  return {
    type: "tool_execution_start",
    toolName: "task",
    toolCallId,
    args: assignment ? { assignment } : {},
  };
}

function taskEnd(toolCallId: string): SdkEvent {
  return {
    type: "tool_execution_end",
    toolName: "task",
    toolCallId,
  };
}

function textDelta(): { mapped: RuntimeEventEnvelope; event: SdkEvent } {
  return {
    mapped: envelope({ type: "text-delta", delta: "main agent output" }),
    event: { type: "message_update" },
  };
}

describe("TaskCallStack", () => {
  it("does not stamp parentToolCallId when no task is running", () => {
    const stack = new TaskCallStack();
    const { mapped, event } = textDelta();
    const result = stack.apply(mapped, event);
    expect(result.parentToolCallId).toBeUndefined();
  });

  it("stamps parentToolCallId while a single task is running", () => {
    const stack = new TaskCallStack();
    stack.apply(envelope({ type: "tool-start", toolName: "task", toolCallId: "t1", args: null, intent: undefined }), taskStart("t1", "do work"));
    const { mapped, event } = textDelta();
    const result = stack.apply(mapped, event);
    expect(result.parentToolCallId).toBe("t1");
  });

  it("clears the stamp after the task completes (LIFO single)", () => {
    const stack = new TaskCallStack();
    stack.apply(envelope({ type: "tool-start", toolName: "task", toolCallId: "t1", args: null, intent: undefined }), taskStart("t1"));
    stack.apply(envelope({ type: "tool-end", toolName: "task", toolCallId: "t1", isError: false, result: null }), taskEnd("t1"));
    const { mapped, event } = textDelta();
    const result = stack.apply(mapped, event);
    expect(result.parentToolCallId).toBeUndefined();
  });

  // ── The bug: parallel subagents completing out of order ──────────────
  it("pops by toolCallId when parallel tasks complete out of order", () => {
    const stack = new TaskCallStack();

    // Main agent dispatches 3 parallel task calls (A, B, C) — exactly the
    // user's scenario.
    stack.apply(envelope({ type: "tool-start", toolName: "task", toolCallId: "A", args: null, intent: undefined }), taskStart("A", "explore src"));
    stack.apply(envelope({ type: "tool-start", toolName: "task", toolCallId: "B", args: null, intent: undefined }), taskStart("B", "explore tests"));
    stack.apply(envelope({ type: "tool-start", toolName: "task", toolCallId: "C", args: null, intent: undefined }), taskStart("C", "explore docs"));

    // They complete out of order: A first (not the last pushed), then C, then B.
    stack.apply(envelope({ type: "tool-end", toolName: "task", toolCallId: "A", isError: false, result: null }), taskEnd("A"));
    stack.apply(envelope({ type: "tool-end", toolName: "task", toolCallId: "C", isError: false, result: null }), taskEnd("C"));
    stack.apply(envelope({ type: "tool-end", toolName: "task", toolCallId: "B", isError: false, result: null }), taskEnd("B"));

    // After all three complete, the main agent emits its summary text.
    // With the old LIFO-only pop, A and B would still be on the stack and
    // this text-delta would be misrouted into a subagent card.
    const { mapped, event } = textDelta();
    const result = stack.apply(mapped, event);

    expect(result.parentToolCallId).toBeUndefined();
  });

  it("stamps the correct parent when multiple tasks run concurrently", () => {
    const stack = new TaskCallStack();

    stack.apply(envelope({ type: "tool-start", toolName: "task", toolCallId: "A", args: null, intent: undefined }), taskStart("A"));
    stack.apply(envelope({ type: "tool-start", toolName: "task", toolCallId: "B", args: null, intent: undefined }), taskStart("B"));

    // While both are running, an event is stamped with the most-recently-started task.
    const { mapped, event } = textDelta();
    const result = stack.apply(mapped, event);
    expect(result.parentToolCallId).toBe("B");

    // After B completes, events stamp with A (still running).
    stack.apply(envelope({ type: "tool-end", toolName: "task", toolCallId: "B", isError: false, result: null }), taskEnd("B"));
    const { mapped: mapped2, event: event2 } = textDelta();
    const result2 = stack.apply(mapped2, event2);
    expect(result2.parentToolCallId).toBe("A");
  });

  it("does not stamp control events (status, session-opened, approval-requested)", () => {
    const stack = new TaskCallStack();
    stack.apply(envelope({ type: "tool-start", toolName: "task", toolCallId: "A", args: null, intent: undefined }), taskStart("A"));

    const statusResult = stack.apply(
      envelope({ type: "status", runtimeState: "streaming" }),
      { type: "agent_start" },
    );
    expect(statusResult.parentToolCallId).toBeUndefined();

    const sessionResult = stack.apply(
      envelope({ type: "session-opened", sessionId: "s2", sessionFile: undefined, modelOverrides: { build: null, plan: null } }),
      { type: "session_opened" },
    );
    expect(sessionResult.parentToolCallId).toBeUndefined();
  });

  it("clears all entries on agent_end", () => {
    const stack = new TaskCallStack();
    stack.apply(envelope({ type: "tool-start", toolName: "task", toolCallId: "A", args: null, intent: undefined }), taskStart("A"));
    stack.apply(envelope({ type: "tool-start", toolName: "task", toolCallId: "B", args: null, intent: undefined }), taskStart("B"));

    stack.apply(envelope({ type: "status", runtimeState: "ready" }), { type: "agent_end" });

    const { mapped, event } = textDelta();
    const result = stack.apply(mapped, event);
    expect(result.parentToolCallId).toBeUndefined();
  });

  it("ignores tool_execution_end for unknown toolCallId", () => {
    const stack = new TaskCallStack();
    stack.apply(envelope({ type: "tool-start", toolName: "task", toolCallId: "A", args: null, intent: undefined }), taskStart("A"));

    // An orphaned end (maybe from a previous turn) must not crash or corrupt.
    stack.apply(envelope({ type: "tool-end", toolName: "task", toolCallId: "unknown", isError: false, result: null }), taskEnd("unknown"));

    const { mapped, event } = textDelta();
    const result = stack.apply(mapped, event);
    expect(result.parentToolCallId).toBe("A");
  });
});
