// @vitest-environment node

import { describe, expect, it, vi } from "vitest";
import {
  SESSION_MODEL_OVERRIDES_CUSTOM_TYPE,
  createEmptySessionModelOverrides,
  isConfiguredModelRef,
  normalizeSessionModelOverrides,
  readSessionModelOverrides,
  writeSessionModelOverrides,
} from "./session-model-overrides";

describe("createEmptySessionModelOverrides", () => {
  it("returns both fields as null", () => {
    expect(createEmptySessionModelOverrides()).toEqual({ build: null, plan: null });
  });
});

describe("isConfiguredModelRef", () => {
  it("accepts a valid ref", () => {
    expect(isConfiguredModelRef({ providerId: "p1", modelId: "m1" })).toBe(true);
  });

  it("rejects null", () => {
    expect(isConfiguredModelRef(null)).toBe(false);
  });

  it("rejects undefined", () => {
    expect(isConfiguredModelRef(undefined)).toBe(false);
  });

  it("rejects missing providerId", () => {
    expect(isConfiguredModelRef({ modelId: "m1" })).toBe(false);
  });

  it("rejects empty-string providerId", () => {
    expect(isConfiguredModelRef({ providerId: "", modelId: "m1" })).toBe(false);
  });

  it("rejects missing modelId", () => {
    expect(isConfiguredModelRef({ providerId: "p1" })).toBe(false);
  });
});

describe("normalizeSessionModelOverrides", () => {
  it("returns empty overrides for null/undefined/non-object", () => {
    expect(normalizeSessionModelOverrides(null)).toEqual({ build: null, plan: null });
    expect(normalizeSessionModelOverrides(undefined)).toEqual({ build: null, plan: null });
    expect(normalizeSessionModelOverrides("not-an-object")).toEqual({ build: null, plan: null });
  });

  it("normalizes valid build and plan refs", () => {
    expect(
      normalizeSessionModelOverrides({
        build: { providerId: "p1", modelId: "m1" },
        plan: { providerId: "p2", modelId: "m2" },
      }),
    ).toEqual({
      build: { providerId: "p1", modelId: "m1" },
      plan: { providerId: "p2", modelId: "m2" },
    });
  });

  it("normalizes invalid build to null while keeping valid plan", () => {
    expect(
      normalizeSessionModelOverrides({
        build: { providerId: "", modelId: "m1" },
        plan: { providerId: "p2", modelId: "m2" },
      }),
    ).toEqual({
      build: null,
      plan: { providerId: "p2", modelId: "m2" },
    });
  });

  it("strips extra fields from valid refs", () => {
    expect(
      normalizeSessionModelOverrides({
        build: { providerId: "p1", modelId: "m1", extra: true },
        plan: { providerId: "p2", modelId: "m2", junk: 42 },
      }),
    ).toEqual({
      build: { providerId: "p1", modelId: "m1" },
      plan: { providerId: "p2", modelId: "m2" },
    });
  });
});

describe("readSessionModelOverrides", () => {
  function makeSessionManager(branch: unknown[]) {
    return { getBranch: () => branch };
  }

  it("returns empty overrides when branch has no custom entries", () => {
    const sm = makeSessionManager([
      { type: "message", role: "user", content: "hi" },
      { type: "tool_call", toolName: "bash" },
    ]);
    expect(readSessionModelOverrides(sm)).toEqual({ build: null, plan: null });
  });

  it("returns the last valid custom entry from root to leaf", () => {
    const sm = makeSessionManager([
      {
        type: "custom",
        customType: SESSION_MODEL_OVERRIDES_CUSTOM_TYPE,
        data: { build: { providerId: "p1", modelId: "m1" }, plan: null },
      },
      { type: "message", role: "assistant", content: "ok" },
      {
        type: "custom",
        customType: SESSION_MODEL_OVERRIDES_CUSTOM_TYPE,
        data: { build: { providerId: "p2", modelId: "m2" }, plan: { providerId: "p3", modelId: "m3" } },
      },
    ]);
    expect(readSessionModelOverrides(sm)).toEqual({
      build: { providerId: "p2", modelId: "m2" },
      plan: { providerId: "p3", modelId: "m3" },
    });
  });

  it("ignores custom entries with different customType", () => {
    const sm = makeSessionManager([
      {
        type: "custom",
        customType: "some-other-type",
        data: { build: { providerId: "p1", modelId: "m1" }, plan: null },
      },
    ]);
    expect(readSessionModelOverrides(sm)).toEqual({ build: null, plan: null });
  });

  it("normalizes invalid data in custom entry", () => {
    const sm = makeSessionManager([
      {
        type: "custom",
        customType: SESSION_MODEL_OVERRIDES_CUSTOM_TYPE,
        data: { build: "not-a-ref", plan: { providerId: "p3", modelId: "m3" } },
      },
    ]);
    expect(readSessionModelOverrides(sm)).toEqual({
      build: null,
      plan: { providerId: "p3", modelId: "m3" },
    });
  });

  it("returns empty overrides for empty branch", () => {
    const sm = makeSessionManager([]);
    expect(readSessionModelOverrides(sm)).toEqual({ build: null, plan: null });
  });
});

describe("writeSessionModelOverrides", () => {
  it("calls appendCustomEntry with normalized overrides containing both fields", () => {
    const appendCustomEntry = vi.fn();
    const sm = { appendCustomEntry };

    const result = writeSessionModelOverrides(sm, {
      build: { providerId: "p1", modelId: "m1" },
      plan: null,
    });

    expect(appendCustomEntry).toHaveBeenCalledTimes(1);
    expect(appendCustomEntry).toHaveBeenCalledWith(
      SESSION_MODEL_OVERRIDES_CUSTOM_TYPE,
      { build: { providerId: "p1", modelId: "m1" }, plan: null },
    );
    // Returns the normalized value
    expect(result).toEqual({ build: { providerId: "p1", modelId: "m1" }, plan: null });
  });

  it("always writes both build and plan fields even when one is null", () => {
    const appendCustomEntry = vi.fn();
    const sm = { appendCustomEntry };

    writeSessionModelOverrides(sm, {
      build: null,
      plan: { providerId: "p2", modelId: "m2" },
    });

    const payload = appendCustomEntry.mock.calls[0][1];
    expect(payload).toHaveProperty("build", null);
    expect(payload).toHaveProperty("plan");
    expect(payload.plan).toEqual({ providerId: "p2", modelId: "m2" });
  });
});
