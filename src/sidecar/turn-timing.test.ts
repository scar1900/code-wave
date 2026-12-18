import { describe, expect, it } from "vitest";
import {
  createTurnTimingTracker,
  resolveTurnEndReason,
  TURN_TIMING_ENTRY,
} from "./turn-timing";

describe("TURN_TIMING_ENTRY", () => {
  it("uses the codewave-turn-timing custom entry name", () => {
    expect(TURN_TIMING_ENTRY).toBe("codewave-turn-timing");
  });
});

describe("resolveTurnEndReason", () => {
  it("maps aborted/error stopReasons through unchanged", () => {
    expect(
      resolveTurnEndReason({ messages: [{ role: "user" }, { role: "assistant", stopReason: "aborted" }] }),
    ).toBe("aborted");
    expect(
      resolveTurnEndReason({ messages: [{ role: "assistant", stopReason: "error" }] }),
    ).toBe("error");
  });

  it("treats other stopReasons as completed", () => {
    expect(
      resolveTurnEndReason({ messages: [{ role: "assistant", stopReason: "stop" }] }),
    ).toBe("completed");
    expect(
      resolveTurnEndReason({ messages: [{ role: "assistant", stopReason: "toolUse" }] }),
    ).toBe("completed");
  });

  it("falls back to completed when messages are missing or carry no assistant", () => {
    expect(resolveTurnEndReason({})).toBe("completed");
    expect(resolveTurnEndReason({ messages: [] })).toBe("completed");
    expect(resolveTurnEndReason({ messages: [{ role: "user" }] })).toBe("completed");
    expect(resolveTurnEndReason({ messages: "nope" })).toBe("completed");
  });

  it("reads the last assistant message, not the last message", () => {
    expect(
      resolveTurnEndReason({
        messages: [{ role: "assistant", stopReason: "aborted" }, { role: "user" }],
      }),
    ).toBe("aborted");
  });
});

describe("createTurnTimingTracker", () => {
  it("records a full turn and clears state after a terminal agent_end", () => {
    const tracker = createTurnTimingTracker();
    tracker.onAgentStart();
    tracker.observe(
      { type: "message_update", assistantMessageEvent: { type: "thinking_start", partial: { timestamp: 111 }, contentIndex: 2 } },
      1000,
    );
    tracker.observe(
      { type: "message_update", assistantMessageEvent: { type: "thinking_end", partial: { timestamp: 111 }, contentIndex: 2 } },
      1500,
    );
    tracker.observe({ type: "message_update", assistantMessageEvent: { type: "text_start" } }, 1600);

    const record = tracker.onAgentEnd(
      { messages: [{ role: "assistant", stopReason: "stop" }], isTerminal: true },
      2000,
    );
    expect(record).toEqual({
      version: 1,
      endReason: "completed",
      thinking: [{ key: "111:2", startedAt: 1000, endedAt: 1500 }],
    });
    expect(tracker.onAgentEnd({ isTerminal: true }, 2500)).toBeNull();
  });

  it("derives aborted endReason from the last assistant stopReason", () => {
    const tracker = createTurnTimingTracker();
    tracker.onAgentStart();
    const record = tracker.onAgentEnd(
      { messages: [{ role: "user" }, { role: "assistant", stopReason: "aborted" }] },
      3000,
    );
    expect(record).toMatchObject({ version: 1, endReason: "aborted", thinking: [] });
  });

  it("keeps thinking across a non-terminal agent_end and closes an open interval at the next terminal end", () => {
    const tracker = createTurnTimingTracker();
    tracker.onAgentStart();
    tracker.observe(
      { type: "message_update", assistantMessageEvent: { type: "thinking_start", partial: { timestamp: 222 }, contentIndex: 0 } },
      100,
    );
    // isTerminal === false：SDK 已安排续跑，回合未结束。
    expect(tracker.onAgentEnd({ isTerminal: false }, 200)).toBeNull();

    tracker.observe(
      { type: "message_update", assistantMessageEvent: { type: "thinking_end", partial: { timestamp: 222 }, contentIndex: 0 } },
      300,
    );
    const record = tracker.onAgentEnd({ isTerminal: true }, 400);
    expect(record).toEqual({
      version: 1,
      endReason: "completed",
      thinking: [{ key: "222:0", startedAt: 100, endedAt: 300 }],
    });
  });

  it("uses a zero placeholder key when thinking_start carries no numeric timestamp", () => {
    const tracker = createTurnTimingTracker();
    tracker.onAgentStart();
    tracker.observe(
      { type: "message_update", assistantMessageEvent: { type: "thinking_start", contentIndex: 5 } },
      500,
    );
    const record = tracker.onAgentEnd({ isTerminal: true }, 600);
    expect(record).toEqual({
      version: 1,
      endReason: "completed",
      thinking: [{ key: "0:5", startedAt: 500, endedAt: 600 }],
    });
  });

  it("closes an interval left open when the turn ends mid-thinking", () => {
    const tracker = createTurnTimingTracker();
    tracker.onAgentStart();
    tracker.observe(
      { type: "message_update", assistantMessageEvent: { type: "thinking_start", partial: { timestamp: 333 }, contentIndex: 1 } },
      700,
    );
    const record = tracker.onAgentEnd({ isTerminal: true }, 900);
    expect(record).toEqual({
      version: 1,
      endReason: "completed",
      thinking: [{ key: "333:1", startedAt: 700, endedAt: 900 }],
    });
  });

  it("ignores events outside message_update thinking pairs", () => {
    const tracker = createTurnTimingTracker();
    tracker.observe(
      { type: "message_update", assistantMessageEvent: { type: "text_delta" } },
      100,
    );
    tracker.observe({ type: "agent_start" }, 200);
    expect(tracker.onAgentEnd({ isTerminal: true }, 300)).toBeNull();
  });

  it("returns an error record from onPromptFailure only when the turn is dirty", () => {
    const tracker = createTurnTimingTracker();
    expect(tracker.onPromptFailure(100)).toBeNull();

    tracker.onAgentStart();
    tracker.observe(
      { type: "message_update", assistantMessageEvent: { type: "thinking_start", partial: { timestamp: 444 }, contentIndex: 3 } },
      200,
    );
    const record = tracker.onPromptFailure(300);
    expect(record).toEqual({
      version: 1,
      endReason: "error",
      thinking: [{ key: "444:3", startedAt: 200, endedAt: 300 }],
    });

    // dirty 已清空：失败后不再重复记录。
    expect(tracker.onPromptFailure(400)).toBeNull();
    expect(tracker.onAgentEnd({ isTerminal: true }, 500)).toBeNull();
  });

  it("reset clears dirty state and pending thinking", () => {
    const tracker = createTurnTimingTracker();
    tracker.onAgentStart();
    tracker.observe(
      { type: "message_update", assistantMessageEvent: { type: "thinking_start", partial: { timestamp: 555 }, contentIndex: 0 } },
      100,
    );
    tracker.reset();
    expect(tracker.onPromptFailure(200)).toBeNull();
    expect(tracker.onAgentEnd({ isTerminal: true }, 300)).toBeNull();
  });
});
