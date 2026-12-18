import { describe, expect, it } from "vitest";
import {
  createEmptySessionModelOverrides,
  resolveSessionModelRef,
  type GlobalModelDirectoryState,
} from "./provider";

function makeDirectory(
  overrides: Partial<Pick<GlobalModelDirectoryState, "activeModelRef" | "routing">> = {},
): Pick<GlobalModelDirectoryState, "activeModelRef" | "routing"> {
  return {
    activeModelRef: { providerId: "global-provider", modelId: "global-build" },
    routing: { assignments: {} },
    ...overrides,
  };
}

describe("createEmptySessionModelOverrides", () => {
  it("returns both fields as null", () => {
    expect(createEmptySessionModelOverrides()).toEqual({ build: null, plan: null });
  });
});

describe("resolveSessionModelRef", () => {
  const buildOverride = { providerId: "override-provider", modelId: "override-build" };
  const planOverride = { providerId: "override-provider", modelId: "override-plan" };
  const globalPlanRef = { providerId: "global-provider", modelId: "global-plan" };

  // ---- build mode ----

  it("build: uses build override when present", () => {
    const dir = makeDirectory();
    expect(resolveSessionModelRef(dir, { build: buildOverride, plan: null }, "build")).toEqual(
      buildOverride,
    );
  });

  it("build: falls back to global activeModelRef when no build override", () => {
    const dir = makeDirectory();
    expect(resolveSessionModelRef(dir, { build: null, plan: null }, "build")).toEqual({
      providerId: "global-provider",
      modelId: "global-build",
    });
  });

  it("build: falls back to global activeModelRef when overrides are null/undefined", () => {
    const dir = makeDirectory();
    expect(resolveSessionModelRef(dir, null, "build")).toEqual({
      providerId: "global-provider",
      modelId: "global-build",
    });
    expect(resolveSessionModelRef(dir, undefined, "build")).toEqual({
      providerId: "global-provider",
      modelId: "global-build",
    });
  });

  // ---- plan mode ----

  it("plan: uses plan override when present", () => {
    const dir = makeDirectory();
    expect(resolveSessionModelRef(dir, { build: null, plan: planOverride }, "plan")).toEqual(
      planOverride,
    );
  });

  it("plan: uses global routing plan when no plan override", () => {
    const dir = makeDirectory({ routing: { assignments: { plan: globalPlanRef } } });
    expect(resolveSessionModelRef(dir, { build: null, plan: null }, "plan")).toEqual(globalPlanRef);
  });

  it("plan: falls back to build override when no plan override and no global plan route", () => {
    const dir = makeDirectory();
    expect(resolveSessionModelRef(dir, { build: buildOverride, plan: null }, "plan")).toEqual(
      buildOverride,
    );
  });

  it("plan: falls back to global activeModelRef when no plan override, no global plan route, no build override", () => {
    const dir = makeDirectory();
    expect(resolveSessionModelRef(dir, { build: null, plan: null }, "plan")).toEqual({
      providerId: "global-provider",
      modelId: "global-build",
    });
  });

  it("plan: plan override takes precedence over global routing", () => {
    const dir = makeDirectory({ routing: { assignments: { plan: globalPlanRef } } });
    expect(resolveSessionModelRef(dir, { build: null, plan: planOverride }, "plan")).toEqual(
      planOverride,
    );
  });

  it("plan: global plan route takes precedence over build override", () => {
    const dir = makeDirectory({ routing: { assignments: { plan: globalPlanRef } } });
    expect(resolveSessionModelRef(dir, { build: buildOverride, plan: null }, "plan")).toEqual(
      globalPlanRef,
    );
  });

  // ---- null directory / edge cases ----

  it("returns null when directory has no activeModelRef and overrides are empty", () => {
    const dir = makeDirectory({ activeModelRef: null });
    expect(resolveSessionModelRef(dir, { build: null, plan: null }, "build")).toBeNull();
  });

  it("empty/undefined overrides do not block resolution", () => {
    const dir = makeDirectory();
    expect(resolveSessionModelRef(dir, createEmptySessionModelOverrides(), "build")).toEqual({
      providerId: "global-provider",
      modelId: "global-build",
    });
  });
});
