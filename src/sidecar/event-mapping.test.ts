import { describe, expect, it } from "vitest";
import type { AssistantMessageEvent } from "@oh-my-pi/pi-ai";
import {
  isBackgroundTaskResult,
  mapAssistantMessageEvent,
} from "./event-mapping";

const CTX = { projectId: null, agentId: "agent-1", sessionId: "session-1" };

describe("mapAssistantMessageEvent", () => {
  it("maps text_delta to a text-delta envelope", () => {
    expect(
      mapAssistantMessageEvent(CTX, {
        type: "text_delta",
        contentIndex: 0,
        delta: "hello",
        partial: { role: "assistant", content: [] },
      } as unknown as AssistantMessageEvent),
    ).toEqual({
      projectId: "uninitialized",
      agentId: "agent-1",
      sessionId: "session-1",
      event: { type: "text-delta", delta: "hello", contentIndex: 0 },
    });
  });

  it("maps thinking_start to a thinking-start envelope", () => {
    expect(
      mapAssistantMessageEvent(CTX, {
        type: "thinking_start",
        contentIndex: 3,
        partial: { role: "assistant", content: [] },
      } as unknown as AssistantMessageEvent),
    ).toEqual({
      projectId: "uninitialized",
      agentId: "agent-1",
      sessionId: "session-1",
      event: { type: "thinking-start", contentIndex: 3 },
    });
  });

  it("maps thinking_delta with the delta payload", () => {
    expect(
      mapAssistantMessageEvent(CTX, {
        type: "thinking_delta",
        contentIndex: 3,
        delta: "reasoning",
        partial: { role: "assistant", content: [] },
      } as unknown as AssistantMessageEvent),
    ).toEqual({
      projectId: "uninitialized",
      agentId: "agent-1",
      sessionId: "session-1",
      event: { type: "thinking-delta", contentIndex: 3, delta: "reasoning" },
    });
  });

  it("maps thinking_end", () => {
    expect(
      mapAssistantMessageEvent(CTX, {
        type: "thinking_end",
        contentIndex: 3,
        content: "done",
        partial: { role: "assistant", content: [] },
      } as unknown as AssistantMessageEvent),
    ).toEqual({
      projectId: "uninitialized",
      agentId: "agent-1",
      sessionId: "session-1",
      event: { type: "thinking-end", contentIndex: 3 },
    });
  });

  it("maps toolcall_start to a tool-start envelope with contentIndex", () => {
    expect(
      mapAssistantMessageEvent(CTX, {
        type: "toolcall_start",
        contentIndex: 1,
        partial: {
          role: "assistant",
          content: [
            { type: "text", text: "draft" },
            { type: "toolCall", id: "call_1", name: "read", arguments: { filePath: "/tmp/a.ts" } },
          ],
        },
      } as unknown as AssistantMessageEvent),
    ).toEqual({
      projectId: "uninitialized",
      agentId: "agent-1",
      sessionId: "session-1",
      event: {
        type: "tool-start",
        toolName: "read",
        toolCallId: "call_1",
        args: { filePath: "/tmp/a.ts" },
        contentIndex: 1,
      },
    });
  });

  it("maps toolcall_end to a tool-end envelope", () => {
    expect(
      mapAssistantMessageEvent(CTX, {
        type: "toolcall_end",
        contentIndex: 2,
        toolCall: {
          type: "toolCall",
          id: "call_2",
          name: "glob",
          arguments: { pattern: "src/**/*.ts" },
        },
        partial: {
          role: "assistant",
          content: [],
        },
      } as unknown as AssistantMessageEvent),
    ).toEqual({
      projectId: "uninitialized",
      agentId: "agent-1",
      sessionId: "session-1",
      event: {
        type: "tool-end",
        toolName: "glob",
        toolCallId: "call_2",
        isError: false,
      },
    });
  });

  it("returns null for unhandled event variants", () => {
    expect(
      mapAssistantMessageEvent(CTX, {
        type: "done",
        contentIndex: undefined,
        reason: "stop",
        message: { role: "assistant", content: [] },
      } as unknown as AssistantMessageEvent),
    ).toBeNull();
  });
});

describe("isBackgroundTaskResult", () => {
  it("returns true for a task result whose async job is still running", () => {
    expect(
      isBackgroundTaskResult("task", {
        details: { async: { state: "running" } },
      }),
    ).toBe(true);
  });

  it("returns false once the async job has settled", () => {
    expect(
      isBackgroundTaskResult("task", {
        details: { async: { state: "completed" } },
      }),
    ).toBe(false);
  });

  it("returns false for a task result without async details", () => {
    expect(isBackgroundTaskResult("task", null)).toBe(false);
    expect(isBackgroundTaskResult("task", { details: {} })).toBe(false);
  });

  it("ignores async details on non-task tools", () => {
    expect(
      isBackgroundTaskResult("bash", {
        details: { async: { state: "running" } },
      }),
    ).toBe(false);
  });
});
