import { describe, expect, it } from "vitest";

describe("approval resolution state", () => {
  it("treats a second resolve for the same request as already handled", () => {
    const resolved = new Set<string>();

    function markResolved(requestId: string) {
      if (resolved.has(requestId)) {
        return "already-resolved";
      }
      resolved.add(requestId);
      return "resolved";
    }

    expect(markResolved("approval-1")).toBe("resolved");
    expect(markResolved("approval-1")).toBe("already-resolved");
  });
});
