import { afterEach, describe, expect, it } from "vitest";
import {
  opencodeSessionHeaderValue,
  requestNeedsOpencodeSessionHeader,
  setOpencodeGoBaseUrls,
  setOpencodeGoSessionId,
  withOpencodeSessionHeader,
} from "./opencode-session-header.js";

const BASE = "https://opencode.ai/zen/go/v1";

afterEach(() => {
  setOpencodeGoBaseUrls([]);
  setOpencodeGoSessionId(undefined);
});

describe("opencode session header", () => {
  it("marks OpenAI completion URLs under a registered OpenCode Go base", () => {
    setOpencodeGoBaseUrls([BASE]);

    expect(
      requestNeedsOpencodeSessionHeader(`${BASE}/chat/completions`),
    ).toBe(true);
    expect(requestNeedsOpencodeSessionHeader(`${BASE}/responses`)).toBe(true);
    expect(requestNeedsOpencodeSessionHeader(`${BASE}/messages`)).toBe(false);
    expect(
      requestNeedsOpencodeSessionHeader("https://api.deepseek.com/v1/chat/completions"),
    ).toBe(false);
  });

  it("adds x-opencode-session with the chat session id when the header is absent", () => {
    setOpencodeGoBaseUrls([BASE]);
    setOpencodeGoSessionId("01a21c16-b86f-7000-abb9-30dcae52b7a6");

    const init = withOpencodeSessionHeader(`${BASE}/chat/completions`, {
      method: "POST",
      headers: { Authorization: "Bearer secret" },
    });

    const headers = new Headers(init?.headers);
    expect(headers.get("x-opencode-session")).toBe(
      "01a21c16-b86f-7000-abb9-30dcae52b7a6",
    );
    expect(headers.get("authorization")).toBe("Bearer secret");
  });

  it("leaves a header the chat path already set", () => {
    setOpencodeGoBaseUrls([BASE]);
    setOpencodeGoSessionId("background-session");

    const init = withOpencodeSessionHeader(`${BASE}/chat/completions`, {
      headers: { "x-opencode-session": "chat-session" },
    });

    expect(new Headers(init?.headers).get("x-opencode-session")).toBe("chat-session");
  });

  it("ignores requests until an OpenCode Go base URL is registered", () => {
    setOpencodeGoSessionId("session-1");

    expect(
      withOpencodeSessionHeader(`${BASE}/chat/completions`, { method: "POST" }),
    ).toEqual({ method: "POST" });
  });

  it("keeps the SDK's 64-character session id limit", () => {
    const longId = "s".repeat(80);
    const value = opencodeSessionHeaderValue(longId);
    expect(value.length).toBeLessThanOrEqual(64);
    expect(value.startsWith("pc_") || value.length === 64).toBe(true);
  });
});
