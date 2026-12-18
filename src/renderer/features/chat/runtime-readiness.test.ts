import { describe, expect, it } from "vitest";
import { canSendRuntimeMessage, canAbortRuntimeTurn } from "./runtime-readiness";

describe("canSendRuntimeMessage", () => {
  it("allows sending only when the app phase is ready", () => {
    expect(
      canSendRuntimeMessage({
        projectPath: "/tmp/project",
        modelDirectoryConfigured: true,
        appPhase: "ready",
      }),
    ).toBe(true);

    expect(
      canSendRuntimeMessage({
        projectPath: "/tmp/project",
        modelDirectoryConfigured: true,
        appPhase: "awaiting-approval",
      }),
    ).toBe(false);

    expect(
      canSendRuntimeMessage({
        projectPath: "/tmp/project",
        modelDirectoryConfigured: true,
        appPhase: "restore-failed",
      }),
    ).toBe(false);
  });
});

describe("canAbortRuntimeTurn", () => {
  it("allows abort during streaming or awaiting-approval phases", () => {
    expect(canAbortRuntimeTurn("streaming")).toBe(true);
    expect(canAbortRuntimeTurn("awaiting-approval")).toBe(true);
  });

  it("disallows abort in all other phases", () => {
    expect(canAbortRuntimeTurn("ready")).toBe(false);
    expect(canAbortRuntimeTurn("project-unselected")).toBe(false);
    expect(canAbortRuntimeTurn("runtime-initializing")).toBe(false);
    expect(canAbortRuntimeTurn("project-unselected")).toBe(false);
    expect(canAbortRuntimeTurn("restore-failed")).toBe(false);
    expect(canAbortRuntimeTurn("runtime-error")).toBe(false);
  });
});
