import { describe, expect, it } from "vitest";
import { classifyApprovalRequest } from "./permission-classifier";

describe("classifyApprovalRequest", () => {
  it("classifies read-only bash commands with a command-scoped rule key", () => {
    expect(
      classifyApprovalRequest({
        toolName: "bash",
        rawInput: { command: "rg --files src" },
      }),
    ).toEqual({
      commandClass: "read-shell",
      ruleKey: "bash:rg",
    });
  });

  it("keeps related git subcommands together for permission rules", () => {
    expect(
      classifyApprovalRequest({
        toolName: "bash",
        rawInput: { command: "git status --short" },
      }),
    ).toEqual({
      commandClass: "read-shell",
      ruleKey: "bash:git status",
    });
  });

  it("classifies unknown bash commands conservatively as write-shell", () => {
    expect(
      classifyApprovalRequest({
        toolName: "bash",
        rawInput: { command: "git commit -m test" },
      }),
    ).toEqual({
      commandClass: "write-shell",
      ruleKey: "bash:git commit",
    });
  });

  it("classifies edit/delete/move operations as patch-apply", () => {
    expect(classifyApprovalRequest({ toolName: "edit" })).toEqual({
      commandClass: "patch-apply",
      ruleKey: "tool:edit",
    });
    expect(classifyApprovalRequest({ toolName: "delete" })).toEqual({
      commandClass: "patch-apply",
      ruleKey: "tool:delete",
    });
    expect(classifyApprovalRequest({ toolName: "move" })).toEqual({
      commandClass: "patch-apply",
      ruleKey: "tool:move",
    });
  });

  it("does not let a denied ls rule spill into other read commands", () => {
    expect(
      classifyApprovalRequest({
        toolName: "bash",
        rawInput: { command: "ls -la" },
      }).ruleKey,
    ).not.toBe(
      classifyApprovalRequest({
        toolName: "bash",
        rawInput: { command: "rg approval src" },
      }).ruleKey,
    );
  });
});
