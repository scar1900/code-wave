import { describe, expect, it } from "vitest";
import { zhCN } from "./zh-CN";
import { enUS } from "./en-US";

function collectKeys(value: unknown, prefix = ""): string[] {
  if (typeof value === "string") return [prefix];
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([k, v]) => {
    const path = prefix ? `${prefix}.${k}` : k;
    return collectKeys(v, path);
  });
}

describe("locale dictionaries", () => {
  it("en-US exposes the same key tree as zh-CN", () => {
    const zhKeys = collectKeys(zhCN).sort();
    const enKeys = collectKeys(enUS).sort();
    expect(enKeys).toEqual(zhKeys);
  });

  it("zh-CN has no empty leaf values", () => {
    function assertNonEmpty(value: unknown, path: string): void {
      if (typeof value === "string") {
        expect(
          value.trim().length,
          `empty leaf at ${path}`,
        ).toBeGreaterThan(0);
        return;
      }
      if (typeof value === "object" && value !== null) {
        for (const [k, v] of Object.entries(value)) {
          assertNonEmpty(v, path ? `${path}.${k}` : k);
        }
      }
    }
    assertNonEmpty(zhCN, "");
  });

  it("en-US has no empty leaf values", () => {
    function assertNonEmpty(value: unknown, path: string): void {
      if (typeof value === "string") {
        expect(
          value.trim().length,
          `empty leaf at ${path}`,
        ).toBeGreaterThan(0);
        return;
      }
      if (typeof value === "object" && value !== null) {
        for (const [k, v] of Object.entries(value)) {
          assertNonEmpty(v, path ? `${path}.${k}` : k);
        }
      }
    }
    assertNonEmpty(enUS, "");
  });

  it("en-US leaves contain no CJK ideographs or full-width punctuation", () => {
    const cjk = /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/;
    function assertNoCjk(value: unknown, path: string): void {
      if (typeof value === "string") {
        expect(cjk.test(value), `CJK characters at ${path}: ${value}`).toBe(false);
        return;
      }
      if (typeof value === "object" && value !== null) {
        for (const [k, v] of Object.entries(value)) {
          assertNoCjk(v, path ? `${path}.${k}` : k);
        }
      }
    }
    assertNoCjk(enUS, "");
  });

  it("both locales define the same set of inspector keys", () => {
    const inspectorKeys = [
      "toggle",
      "resize",
      "findPlaceholder",
      "findClose",
      "findEmpty",
      "findCount",
      "gitDiffTab",
      "gitDiff",
      "uncommitted",
      "vsHead",
      "noChanges",
      "gitNotInitialized",
      "gitDiffUnavailable",
      "loading",
      "retry",
      "missingFile",
      "webPaneTitle",
      "webPaneMeta",
      "htmlPaneMeta",
      "webAddressSearchPlaceholder",
      "webEmptyPlaceholder",
      "addPage",
      "addOpenFile",
      "addOpenWeb",
      "webBack",
      "webForward",
      "webReload",
      "webFullscreen",
      "webExitFullscreen",
      "webDiagnostics",
      "webPicked",
      "webClose",
      "webConsoleErrors",
      "webNetworkFailures",
      "webNoConsoleEntries",
      "webNoNetworkFailures",
    ];

    const zhInspector = (zhCN.chat as Record<string, unknown>).inspector as Record<string, string>;
    const enInspector = (enUS.chat as Record<string, unknown>).inspector as Record<string, string>;

    for (const key of inspectorKeys) {
      expect(zhInspector).toHaveProperty(key);
      expect(zhInspector[key]).toBeTruthy();
      expect(enInspector).toHaveProperty(key);
      expect(enInspector[key]).toBeTruthy();
    }
  });
});
