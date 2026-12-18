// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionControlsBar } from "./SessionControlsBar";

describe("SessionControlsBar", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("disables the Goal control while plan mode is active", async () => {
    await act(async () => {
      root.render(
        <SessionControlsBar
          sessionControls={{
            primaryMode: "plan",
            goal: { enabled: false, objective: null },
            loop: { enabled: false, prompt: null, limitLabel: null },
            approvalPolicy: "approval",
            activePlanFilePath: "local://PLAN.md",
          }}
          composerApprovalPolicy="approval"
          disabled={false}
          onPrimaryModeChange={vi.fn()}
          onGoalToggle={vi.fn()}
          onApprovalPolicyChange={vi.fn()}
        />,
      );
    });

    const goalButton = container.querySelector("[data-control='goal']") as HTMLButtonElement;

    expect(goalButton.disabled).toBe(true);
  });
});
