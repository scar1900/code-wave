import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  continueAfterOutputLimit,
  findOutputLimitedStop,
  OUTPUT_LIMIT_CONTINUE_PROMPT,
} from "./output-limit-recovery";

describe("findOutputLimitedStop", () => {
  const lengthAssistant = {
    role: "assistant",
    stopReason: "length",
    content: [{ type: "thinking", thinking: "..." }],
  };

  it("matches a terminal agent_end whose last assistant message stopped at the output limit", () => {
    expect(
      findOutputLimitedStop({ type: "agent_end", isTerminal: true, messages: [{ role: "user" }, lengthAssistant] }),
    ).toBe(true);
    expect(findOutputLimitedStop({ type: "agent_end", messages: [{ role: "user" }, lengthAssistant] })).toBe(true);
  });

  it("ignores non-terminal agent_end (SDK already scheduled a continuation)", () => {
    expect(
      findOutputLimitedStop({ type: "agent_end", isTerminal: false, messages: [{ role: "user" }, lengthAssistant] }),
    ).toBe(false);
  });

  it("ignores terminal stops that are not output-limit truncations", () => {
    for (const stopReason of ["stop", "toolUse", "aborted", "error"]) {
      expect(
        findOutputLimitedStop({
          type: "agent_end",
          isTerminal: true,
          messages: [{ role: "user" }, { ...lengthAssistant, stopReason }],
        }),
      ).toBe(false);
    }
  });

  it("ignores malformed events", () => {
    expect(findOutputLimitedStop({ type: "agent_end" })).toBe(false);
    expect(findOutputLimitedStop({ type: "agent_end", messages: [] })).toBe(false);
    expect(findOutputLimitedStop({ type: "agent_end", messages: "nope" })).toBe(false);
    expect(findOutputLimitedStop({ type: "message_end", messages: [lengthAssistant] })).toBe(false);
  });
});

describe("continueAfterOutputLimit", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("prompts with the synthetic continue message after the session settles", async () => {
    const prompt = vi.fn(async () => true);
    const waitForIdle = vi.fn(async () => undefined);
    const session = { waitForIdle, isStreaming: false, prompt };

    const promise = continueAfterOutputLimit(session, { timeoutMs: 5000 });
    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBe(true);

    expect(prompt).toHaveBeenCalledTimes(1);
    expect(prompt).toHaveBeenCalledWith(OUTPUT_LIMIT_CONTINUE_PROMPT, {
      synthetic: true,
      expandPromptTemplates: false,
    });
  });

  it("skips prompting when the session is still streaming after the timeout", async () => {
    const prompt = vi.fn(async () => true);
    const waitForIdle = vi.fn(() => new Promise<void>(() => undefined));
    const session = { waitForIdle, isStreaming: true, prompt };

    const promise = continueAfterOutputLimit(session, { timeoutMs: 5000 });
    await vi.advanceTimersByTimeAsync(5000);
    await expect(promise).resolves.toBe(false);
    expect(prompt).not.toHaveBeenCalled();
  });

  it("propagates prompt failures", async () => {
    const prompt = vi.fn(async () => {
      throw new Error("boom");
    });
    const session = { waitForIdle: vi.fn(async () => undefined), isStreaming: false, prompt };

    await expect(continueAfterOutputLimit(session, { timeoutMs: 5000 })).rejects.toThrow("boom");
  });

  it("returns false when the prompt was not forwarded", async () => {
    const session = {
      waitForIdle: vi.fn(async () => undefined),
      isStreaming: false,
      prompt: vi.fn(async () => false),
    };

    await expect(continueAfterOutputLimit(session, { timeoutMs: 5000 })).resolves.toBe(false);
  });
});
