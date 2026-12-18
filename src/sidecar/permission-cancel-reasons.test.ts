import { describe, expect, it } from "vitest";

import {
  PERMISSION_CANCELLED_RESULT_TEXT,
  TURN_ABORTED_CANCEL_REASON,
  TURN_ABORTED_REPLACEMENT_TEXT,
  rewritePermissionCancelResult,
  writeLockReplacementText,
} from "./permission-cancel-reasons";

describe("rewritePermissionCancelResult", () => {
  it("rewrites turn-aborted cancels with the interrupted-turn message", () => {
    const reasons = new Map([["tc-1", TURN_ABORTED_CANCEL_REASON]]);
    const rewritten = rewritePermissionCancelResult("tc-1", true, PERMISSION_CANCELLED_RESULT_TEXT, reasons);
    expect(rewritten).not.toBeNull();
    expect(rewritten?.content).toEqual([{ type: "text", text: TURN_ABORTED_REPLACEMENT_TEXT }]);
    expect(rewritten?.details).toEqual({});
  });

  it("rewrites write-lock cancels with a message containing the raw reason", () => {
    const reason = "Write lock held by another agent: bash";
    const reasons = new Map([["tc-2", reason]]);
    const rewritten = rewritePermissionCancelResult("tc-2", true, PERMISSION_CANCELLED_RESULT_TEXT, reasons);
    expect(rewritten).not.toBeNull();
    expect(rewritten?.content[0].text).toBe(writeLockReplacementText(reason));
    expect(rewritten?.content[0].text).toContain(reason);
  });

  it("returns null when no reason entry exists for the toolCallId", () => {
    const reasons = new Map<string, string>();
    const rewritten = rewritePermissionCancelResult("tc-3", true, PERMISSION_CANCELLED_RESULT_TEXT, reasons);
    expect(rewritten).toBeNull();
    expect(reasons.size).toBe(0);
  });

  it("returns null when the result text does not match exactly", () => {
    const reasons = new Map([["tc-4", TURN_ABORTED_CANCEL_REASON]]);
    const rewritten = rewritePermissionCancelResult("tc-4", true, "Permission request cancelled by user", reasons);
    expect(rewritten).toBeNull();
    expect(reasons.has("tc-4")).toBe(true);
  });

  it("returns null when isError is false", () => {
    const reasons = new Map([["tc-5", TURN_ABORTED_CANCEL_REASON]]);
    const rewritten = rewritePermissionCancelResult("tc-5", false, PERMISSION_CANCELLED_RESULT_TEXT, reasons);
    expect(rewritten).toBeNull();
    expect(reasons.has("tc-5")).toBe(true);
  });

  it("deletes the map entry after a successful rewrite (single-use)", () => {
    const reasons = new Map([["tc-6", "some lock error"]]);
    const first = rewritePermissionCancelResult("tc-6", true, PERMISSION_CANCELLED_RESULT_TEXT, reasons);
    expect(first).not.toBeNull();
    expect(reasons.has("tc-6")).toBe(false);
    const second = rewritePermissionCancelResult("tc-6", true, PERMISSION_CANCELLED_RESULT_TEXT, reasons);
    expect(second).toBeNull();
  });
});
