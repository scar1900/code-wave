import { describe, expect, it } from "vitest";
import { detectInputLanguage, getLanguageSteer } from "./language-detection.js";

describe("detectInputLanguage", () => {
  it("returns 'zh' for Chinese input", () => {
    expect(detectInputLanguage("帮我修复这个bug")).toBe("zh");
  });

  it("returns 'zh' for Chinese input with English code terms", () => {
    expect(detectInputLanguage("这个 function 有个 bug，帮我看看")).toBe("zh");
  });

  it("returns 'zh' for long Chinese paragraph", () => {
    expect(
      detectInputLanguage("请帮我分析一下这个项目的架构，特别是渲染进程和主进程之间的通信机制。"),
    ).toBe("zh");
  });

  it("returns null for pure English input", () => {
    expect(detectInputLanguage("Fix this bug for me")).toBeNull();
  });

  it("returns null for English with code", () => {
    expect(detectInputLanguage("Refactor the sendSessionPrompt function")).toBeNull();
  });

  it("returns null for very short Chinese (below threshold)", () => {
    // "你好" has only 2 CJK chars, below the threshold of 5
    expect(detectInputLanguage("你好")).toBeNull();
  });

  it("returns 'zh' for Chinese with emoji and punctuation", () => {
    expect(detectInputLanguage("你好！请问这个怎么修复？🤔")).toBe("zh");
  });

  it("returns null for empty string", () => {
    expect(detectInputLanguage("")).toBeNull();
  });

  it("returns null for null/undefined", () => {
    expect(detectInputLanguage(null as unknown as string)).toBeNull();
    expect(detectInputLanguage(undefined as unknown as string)).toBeNull();
  });

  it("returns null for input with only a few CJK chars in code context", () => {
    // Single Chinese character in a code comment
    expect(detectInputLanguage("const msg = '你好'")).toBeNull();
  });
});

describe("getLanguageSteer", () => {
  it("returns a non-empty string for 'zh'", () => {
    const steer = getLanguageSteer("zh");
    expect(typeof steer).toBe("string");
    expect(steer!.length).toBeGreaterThan(0);
  });

  it("contains Chinese text for 'zh'", () => {
    const steer = getLanguageSteer("zh");
    expect(steer).toContain("中文");
    expect(steer).toContain("必须");
  });

  it("returns undefined for unknown language", () => {
    expect(getLanguageSteer("fr")).toBeUndefined();
    expect(getLanguageSteer("en")).toBeUndefined();
  });

  it("returns undefined for null/undefined", () => {
    expect(getLanguageSteer(null as unknown as string)).toBeUndefined();
    expect(getLanguageSteer(undefined as unknown as string)).toBeUndefined();
  });
});
