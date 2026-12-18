import { describe, expect, it } from "vitest";
import {
  getAppPhaseAfterApproval,
  getAppPhaseForRuntimeState,
  getRuntimeStateAfterApproval,
} from "./runtime-state";

describe("runtime-state helpers", () => {
  it("maps streaming to streaming app phase", () => {
    expect(getAppPhaseForRuntimeState("streaming")).toBe("streaming");
  });

  it("returns ready after approval when the runtime was waiting", () => {
    expect(getRuntimeStateAfterApproval("awaiting-approval")).toBe("ready");
    expect(getAppPhaseAfterApproval("awaiting-approval")).toBe("ready");
  });
});
