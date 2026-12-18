import { describe, expect, it } from "vitest";
import { splitAssistantContent } from "./message-content";

describe("splitAssistantContent", () => {
  it("returns plain markdown when the streamed text has no unmatched fence", () => {
    expect(
      splitAssistantContent({
        role: "assistant",
        text: "## Result\n\n- one\n- two",
        isStreaming: false,
      }),
    ).toEqual({
      kind: "assistant-markdown",
      markdown: "## Result\n\n- one\n- two",
      provisionalCode: null,
    });
  });

  it("holds an unmatched fenced block as provisional code while streaming", () => {
    expect(
      splitAssistantContent({
        role: "assistant",
        text: "Before code\n```ts\nconst answer = 42;",
        isStreaming: true,
      }),
    ).toEqual({
      kind: "assistant-markdown",
      markdown: "Before code\n",
      provisionalCode: {
        language: "ts",
        code: "const answer = 42;",
      },
    });
  });

  it("keeps short user prose as plain text", () => {
    expect(
      splitAssistantContent({
        role: "user",
        text: "Please review the restore bug.",
        isStreaming: false,
      }),
    ).toEqual({
      kind: "user-plain-text",
      text: "Please review the restore bug.",
    });
  });

  it("upgrades a user log paste into a structured block", () => {
    expect(
      splitAssistantContent({
        role: "user",
        text: "INFO 2026-07-03 10:00:00 boot\nERROR 2026-07-03 10:00:01 failed\n    at restoreSession (chat-store.ts:44:3)",
        isStreaming: false,
      }),
    ).toEqual({
      kind: "user-structured-block",
      text:
        "INFO 2026-07-03 10:00:00 boot\nERROR 2026-07-03 10:00:01 failed\n    at restoreSession (chat-store.ts:44:3)",
      language: "text",
    });
  });
});
