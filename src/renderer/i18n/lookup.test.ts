import { afterEach, describe, expect, it, vi } from "vitest";
import { lookup } from "./lookup";
import { DICTIONARIES } from "./locales";

describe("lookup", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns the zh-CN value for a known key", () => {
    expect(lookup("zh-CN", "common.save")).toBe("保存");
  });

  it("returns the en-US value for a known key", () => {
    expect(lookup("en-US", "common.save")).toBe("Save");
  });

  it("falls back to zh-CN when the en-US key is missing but present in zh-CN", () => {
    const zhCommon = DICTIONARIES["zh-CN"].common as Record<string, string>;
    const original = zhCommon.fallbackTestKey;
    zhCommon.fallbackTestKey = "仅中文测试值";
    try {
      expect(lookup("en-US", "common.fallbackTestKey")).toBe("仅中文测试值");
    } finally {
      if (original === undefined) {
        delete zhCommon.fallbackTestKey;
      } else {
        zhCommon.fallbackTestKey = original;
      }
    }
  });

  it("warns and returns the key itself when the key is unknown in both locales", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const result = lookup("zh-CN", "common.does-not-exist");
    expect(result).toBe("common.does-not-exist");
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("common.does-not-exist"),
    );
  });

  it("resolves a multi-segment dotted path", () => {
    expect(lookup("zh-CN", "providers.dialog.title")).toBe("Provider 设置");
    expect(lookup("en-US", "providers.dialog.title")).toBe("Provider Settings");
  });
});
