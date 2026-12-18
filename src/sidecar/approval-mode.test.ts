import { describe, expect, it } from "vitest";
import { applySidecarApprovalSettings } from "./approval-settings";

describe("sidecar approval mode", () => {
  it("keeps ACP prompts enabled while auto-allowing the duplicated wrapper gate", () => {
    const calls: Array<[string, unknown]> = [];
    const settings = {
      override(path: string, value: unknown) {
        calls.push([path, value]);
      },
    };

    applySidecarApprovalSettings(settings);

    expect(calls).toEqual([
      ["tools.approvalMode", "always-ask"],
      [
        "tools.approval",
        {
          bash: "allow",
          edit: "allow",
          write: "allow",
          delete: "allow",
          move: "allow",
        },
      ],
    ]);
  });

  it("switches to yolo mode when the yolo policy is applied", () => {
    const calls: Array<[string, unknown]> = [];
    const settings = {
      override(path: string, value: unknown) {
        calls.push([path, value]);
      },
    };

    applySidecarApprovalSettings(settings, { policy: "yolo" });

    expect(calls[0]).toEqual(["tools.approvalMode", "yolo"]);
  });

  it("keeps always-ask when the approval policy is explicit", () => {
    const calls: Array<[string, unknown]> = [];
    const settings = {
      override(path: string, value: unknown) {
        calls.push([path, value]);
      },
    };

    applySidecarApprovalSettings(settings, { policy: "approval" });

    expect(calls[0]).toEqual(["tools.approvalMode", "always-ask"]);
  });
});
