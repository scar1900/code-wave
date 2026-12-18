import { describe, expect, it } from "vitest";
import { fuzzyFilterFilePaths } from "./fuzzy-match";

const EXACT_PATHS = [
  "appCode/Manager/EVNetworkManager.h",
  "appCode/Manager/EVNetworkManager.m",
  "appCode/Base工具/NetWork/EVNetworkManager+Request.h",
  "appCode/Base工具/NetWork/HttpClient/EVNetworkSessionManager.h",
];

describe("fuzzyFilterFilePaths", () => {
  it("prioritizes exact-basename matches before partial matches", () => {
    const result = fuzzyFilterFilePaths("EVNetworkManager", EXACT_PATHS, 30);
    expect(result.slice(0, 2)).toEqual([
      "appCode/Manager/EVNetworkManager.h",
      "appCode/Manager/EVNetworkManager.m",
    ]);
    expect(result).toContain(
      "appCode/Base工具/NetWork/EVNetworkManager+Request.h",
    );
  });

  it("with limit=1 still picks an exact basename", () => {
    const result = fuzzyFilterFilePaths("EVNetworkManager", EXACT_PATHS, 1);
    expect(result).toEqual(["appCode/Manager/EVNetworkManager.h"]);
  });

  it("with limit=1 prefers exact basename over a longer partial-match path", () => {
    const paths = [
      "appCode/Base工具/NetWork/EVNetworkManager+Request.h",
      "appCode/Manager/EVNetworkManager.h",
    ];
    const result = fuzzyFilterFilePaths("EVNetworkManager", paths, 1);
    expect(result).toEqual(["appCode/Manager/EVNetworkManager.h"]);
  });

  it("returns first N in input order for empty query", () => {
    const paths = ["c.ts", "a.ts", "b.ts"];
    expect(fuzzyFilterFilePaths("", paths, 2)).toEqual(["c.ts", "a.ts"]);
    expect(fuzzyFilterFilePaths("", paths, 5)).toEqual(["c.ts", "a.ts", "b.ts"]);
  });

  it("returns empty when no match", () => {
    expect(fuzzyFilterFilePaths("zzz", ["a.ts", "b.ts"], 5)).toEqual([]);
  });
});
