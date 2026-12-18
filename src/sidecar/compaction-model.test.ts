import { describe, expect, it, vi } from "vitest";
import { applyCompactionModel } from "./compaction-model.js";

describe("applyCompactionModel", () => {
  it("attaches the configured smol route as compactionModel via getModelRole('smol')", () => {
    const getModelRole = vi.fn(() => "cw:provider-a/smol-model");
    const settings = { getModelRole };

    const model = { provider: "cw:provider-a", id: "main-model" };
    const result = applyCompactionModel(model, settings);

    expect(result).toEqual({
      provider: "cw:provider-a",
      id: "main-model",
      compactionModel: "cw:provider-a/smol-model",
    });
    expect(result).not.toBe(model);
    expect(getModelRole).toHaveBeenCalledTimes(1);
    expect(getModelRole).toHaveBeenCalledWith("smol");
  });

  it("returns the original model when no smol route is configured", () => {
    const getModelRole = vi.fn(() => undefined);
    const settings = { getModelRole };

    const model = { provider: "cw:provider-a", id: "main-model" };
    const result = applyCompactionModel(model, settings);

    expect(result).toBe(model);
    expect(result).not.toHaveProperty("compactionModel");
  });

  it("returns the original model when the smol route equals the active model", () => {
    const getModelRole = vi.fn(() => "cw:provider-a/main-model");
    const settings = { getModelRole };

    const model = { provider: "cw:provider-a", id: "main-model" };
    const result = applyCompactionModel(model, settings);

    expect(result).toBe(model);
    expect(result).not.toHaveProperty("compactionModel");
  });

  it("returns a falsy model untouched without touching settings", () => {
    const getModelRole = vi.fn();
    const result = applyCompactionModel(null, { getModelRole });

    expect(result).toBeNull();
    expect(getModelRole).not.toHaveBeenCalled();
  });
});
