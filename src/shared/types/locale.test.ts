import { describe, expect, it } from "vitest";
import {
  DEFAULT_LOCALE,
  isLocale,
  SUPPORTED_LOCALES,
} from "./locale";

describe("Locale type helpers", () => {
  it("defaults to zh-CN", () => {
    expect(DEFAULT_LOCALE).toBe("zh-CN");
  });

  it("lists exactly zh-CN and en-US in stable order", () => {
    expect([...SUPPORTED_LOCALES]).toEqual(["zh-CN", "en-US"]);
  });

  it("accepts the two supported locales", () => {
    expect(isLocale("zh-CN")).toBe(true);
    expect(isLocale("en-US")).toBe(true);
  });

  it("rejects unknown and non-string values", () => {
    expect(isLocale("fr-FR")).toBe(false);
    expect(isLocale("")).toBe(false);
    expect(isLocale(null)).toBe(false);
    expect(isLocale(undefined)).toBe(false);
    expect(isLocale(42)).toBe(false);
  });
});
