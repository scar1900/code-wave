import { describe, expect, it } from "vitest";
import {
  MAX_PARALLEL_SUBAGENTS_DEFAULT,
  MAX_PARALLEL_SUBAGENTS_MAX,
  MAX_PARALLEL_SUBAGENTS_MIN,
  normalizeMaxParallelSubagents,
} from "@shared/types/provider";

describe("normalizeMaxParallelSubagents", () => {
  it("returns the default for missing or invalid values", () => {
    expect(normalizeMaxParallelSubagents(undefined)).toBe(
      MAX_PARALLEL_SUBAGENTS_DEFAULT,
    );
    expect(normalizeMaxParallelSubagents(null)).toBe(
      MAX_PARALLEL_SUBAGENTS_DEFAULT,
    );
    expect(normalizeMaxParallelSubagents("3")).toBe(
      MAX_PARALLEL_SUBAGENTS_DEFAULT,
    );
    expect(normalizeMaxParallelSubagents(Number.NaN)).toBe(
      MAX_PARALLEL_SUBAGENTS_DEFAULT,
    );
    expect(normalizeMaxParallelSubagents(Number.POSITIVE_INFINITY)).toBe(
      MAX_PARALLEL_SUBAGENTS_DEFAULT,
    );
  });

  it("floors fractional values and clamps to 1–16", () => {
    expect(normalizeMaxParallelSubagents(3.9)).toBe(3);
    expect(normalizeMaxParallelSubagents(0)).toBe(MAX_PARALLEL_SUBAGENTS_MIN);
    expect(normalizeMaxParallelSubagents(-5)).toBe(MAX_PARALLEL_SUBAGENTS_MIN);
    expect(normalizeMaxParallelSubagents(100)).toBe(MAX_PARALLEL_SUBAGENTS_MAX);
  });

  it("passes through integers in range", () => {
    expect(normalizeMaxParallelSubagents(1)).toBe(1);
    expect(normalizeMaxParallelSubagents(3)).toBe(3);
    expect(normalizeMaxParallelSubagents(16)).toBe(16);
  });
});
