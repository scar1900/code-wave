import { describe, expect, it, vi } from "vitest";
import {
  buildPlanModeCompactionGuidance,
  reinstatePlanModeContextAfterCompaction,
  resolvePlanCompactionOptions,
} from "./plan-mode-compaction";

describe("buildPlanModeCompactionGuidance", () => {
  it("declares plan mode, read-only constraints, and the active plan file path", () => {
    const guidance = buildPlanModeCompactionGuidance(
      "/projects/code-wave/.plans/active.md",
    );

    expect(guidance).toContain("PLAN MODE");
    expect(guidance).toContain("read-only");
    expect(guidance).toContain("/projects/code-wave/.plans/active.md");
  });

  it("falls back to local://PLAN.md when no active plan file path is given", () => {
    const guidance = buildPlanModeCompactionGuidance(null);

    expect(guidance).toContain("local://PLAN.md");
  });
});

describe("resolvePlanCompactionOptions", () => {
  it("keeps build-mode compaction options byte-for-byte { mode: 'soft' }", () => {
    const options = resolvePlanCompactionOptions("build", null);

    expect(options).toEqual({ mode: "soft" });
    expect(options).not.toHaveProperty("internalGuidance");
  });

  it("attaches plan-mode guidance as internalGuidance in plan mode", () => {
    const options = resolvePlanCompactionOptions("plan", null);

    expect(options.mode).toBe("soft");
    expect("internalGuidance" in options && options.internalGuidance).toContain("PLAN MODE");
  });
});

describe("reinstatePlanModeContextAfterCompaction", () => {
  it("re-injects the plan-mode directive as a nextTurn hidden message", async () => {
    const sendPlanModeContext = vi.fn(async () => undefined);
    const session = { sendPlanModeContext };

    await reinstatePlanModeContextAfterCompaction(session);

    expect(sendPlanModeContext).toHaveBeenCalledTimes(1);
    expect(sendPlanModeContext).toHaveBeenCalledWith({ deliverAs: "nextTurn" });
  });

  it("silently no-ops for undefined, null, or a session without the API", async () => {
    await expect(
      reinstatePlanModeContextAfterCompaction(undefined),
    ).resolves.toBeUndefined();
    await expect(
      reinstatePlanModeContextAfterCompaction(null),
    ).resolves.toBeUndefined();

    const session = {};
    await expect(
      reinstatePlanModeContextAfterCompaction(session),
    ).resolves.toBeUndefined();
  });
});
