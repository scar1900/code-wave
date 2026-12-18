import { describe, expect, it } from "vitest";
import { applyPrimaryModeChange, canEnableGoal } from "./session-controls-state";

describe("session-controls-state", () => {
  it("clears goal and loop when switching into plan mode", () => {
    const next = applyPrimaryModeChange(
      {
        primaryMode: "build",
        goal: { enabled: true, objective: "Ship it", tokenBudget: undefined },
        loop: { enabled: true, prompt: "keep going", limitLabel: null },
        approvalPolicy: "approval",
        activePlanFilePath: null,
      },
      "plan",
    );

    expect(next.goal.enabled).toBe(false);
    expect(next.loop.enabled).toBe(false);
    expect(next.primaryMode).toBe("plan");
  });

  it("requires an objective before goal can be enabled", () => {
    expect(
      canEnableGoal({
        primaryMode: "build",
        goal: { enabled: false, objective: null, tokenBudget: undefined },
        loop: { enabled: false, prompt: null, limitLabel: null },
        approvalPolicy: "approval",
        activePlanFilePath: null,
      }),
    ).toBe(true);
  });
});
