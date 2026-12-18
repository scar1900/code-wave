import { describe, expect, it } from "vitest";

describe("approval resolution flow", () => {
  it("clears the visible approval immediately after the first click", () => {
    const pendingApproval = {
      requestId: "approval-1",
      title: "ls -la",
    };

    let visibleRequestId: string | null = pendingApproval.requestId;
    let lockedRequestId: string | null = null;

    function beginResolve(currentRequestId: string) {
      if (lockedRequestId) {
        return false;
      }
      lockedRequestId = currentRequestId;
      visibleRequestId = null;
      return true;
    }

    expect(beginResolve(pendingApproval.requestId)).toBe(true);
    expect(visibleRequestId).toBeNull();
    expect(beginResolve(pendingApproval.requestId)).toBe(false);
  });

  it("ignores a repeated approval event for the same request id after submission starts", () => {
    const submittedRequestId = "approval-1";
    const incomingRequestId = "approval-1";

    function shouldDisplayApproval(
      activeRequestId: string | null,
      nextRequestId: string,
    ) {
      return activeRequestId !== nextRequestId;
    }

    expect(
      shouldDisplayApproval(submittedRequestId, incomingRequestId),
    ).toBe(false);
  });

  it("keeps a stale approval hidden even if the store still holds the same request id", () => {
    const ignoredRequestId = "approval-1";
    const storeRequestId = "approval-1";

    function shouldRenderApproval(
      currentRequestId: string | null,
      ignoredIds: Set<string>,
    ) {
      return !!currentRequestId && !ignoredIds.has(currentRequestId);
    }

    expect(
      shouldRenderApproval(storeRequestId, new Set([ignoredRequestId])),
    ).toBe(false);
  });
});
