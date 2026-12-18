import { afterEach, describe, expect, it, vi } from "vitest";

import {
  WriteLockManager,
  WriteLockTimeoutError,
} from "./write-lock-manager";

const projectId = "project-1";

function acquire(
  manager: WriteLockManager,
  handle: string,
  requestId: string,
  timeoutMs?: number,
) {
  return manager.acquire({ projectId, handle, requestId, timeoutMs });
}

describe("WriteLockManager", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("acquire returns immediately when lock is free", async () => {
    const manager = new WriteLockManager();

    const token = await acquire(manager, "runtime-a", "request-a");

    expect(token).toMatchObject({
      projectId,
      handle: "runtime-a",
      requestId: "request-a",
    });
    expect(token.acquiredAt).toEqual(expect.any(Number));
    expect(manager.getOwner(projectId)).toBe("runtime-a");
  });

  it("second acquire from different handle waits", async () => {
    vi.useFakeTimers();
    const manager = new WriteLockManager();
    await acquire(manager, "runtime-a", "request-a");
    const onResolved = vi.fn();

    void acquire(manager, "runtime-b", "request-b").then(onResolved);
    await Promise.resolve();

    expect(onResolved).not.toHaveBeenCalled();
    expect(manager.getWaitingCount(projectId)).toBe(1);
  });

  it("release wakes FIFO waiter", async () => {
    const manager = new WriteLockManager();
    const first = await acquire(manager, "runtime-a", "request-a");
    const secondPromise = acquire(manager, "runtime-b", "request-b");
    const thirdPromise = acquire(manager, "runtime-c", "request-c");

    manager.release(first);
    const second = await secondPromise;

    expect(second.handle).toBe("runtime-b");
    expect(manager.getOwner(projectId)).toBe("runtime-b");
    expect(manager.getWaitingCount(projectId)).toBe(1);

    manager.release(second);
    const third = await thirdPromise;

    expect(third.handle).toBe("runtime-c");
    expect(manager.getOwner(projectId)).toBe("runtime-c");
  });

  it("release by non-owner is silent no-op", async () => {
    const manager = new WriteLockManager();
    const owner = await acquire(manager, "runtime-a", "request-a");
    const waiter = acquire(manager, "runtime-b", "request-b");
    const onResolved = vi.fn();
    void waiter.then(onResolved);

    manager.release({ ...owner, handle: "runtime-other" });
    await Promise.resolve();

    expect(manager.getOwner(projectId)).toBe("runtime-a");
    expect(manager.getWaitingCount(projectId)).toBe(1);
    expect(onResolved).not.toHaveBeenCalled();

    manager.release(owner);
    await expect(waiter).resolves.toMatchObject({ handle: "runtime-b" });
  });

  it("acquire rejects with WriteLockTimeoutError after timeoutMs", async () => {
    vi.useFakeTimers();
    const manager = new WriteLockManager();
    await acquire(manager, "runtime-a", "request-a");
    const waiting = acquire(manager, "runtime-b", "request-b", 100);
    // Attach the rejection handler BEFORE advancing timers so the timer-fired
    // reject() doesn't surface as an unhandled rejection in vitest.
    const assertion = expect(waiting).rejects.toBeInstanceOf(WriteLockTimeoutError);

    await vi.advanceTimersByTimeAsync(101);

    await assertion;
    expect(manager.getWaitingCount(projectId)).toBe(0);
  });

  it("releaseAll clears owner and rejects waiters for handle", async () => {
    const manager = new WriteLockManager();
    await acquire(manager, "runtime-a", "request-a");
    const bWaiting = acquire(manager, "runtime-b", "request-b");
    const cWaiting = acquire(manager, "runtime-c", "request-c");

    manager.releaseAll("runtime-a");
    const bToken = await bWaiting;

    expect(bToken.handle).toBe("runtime-b");
    expect(manager.getOwner(projectId)).toBe("runtime-b");
    expect(manager.getWaitingCount(projectId)).toBe(1);

    const waiterManager = new WriteLockManager();
    await acquire(waiterManager, "runtime-a", "request-a");
    const disposableWaiter = acquire(waiterManager, "runtime-b", "request-b");

    waiterManager.releaseAll("runtime-b");

    await expect(disposableWaiter).rejects.toThrow(
      "Write lock cancelled due to runtime disposal",
    );
    expect(waiterManager.getWaitingCount(projectId)).toBe(0);

    manager.release(bToken);
    await expect(cWaiting).resolves.toMatchObject({ handle: "runtime-c" });
  });

  it("same handle second acquire queues behind first", async () => {
    const manager = new WriteLockManager();
    const first = await acquire(manager, "runtime-a", "request-a");
    const secondPromise = acquire(manager, "runtime-a", "request-b");

    expect(manager.getWaitingCount(projectId)).toBe(1);

    manager.release(first);
    const second = await secondPromise;

    expect(second).toMatchObject({
      handle: "runtime-a",
      requestId: "request-b",
    });
  });

  it("releaseAll wakes next non-matching waiter as new owner", async () => {
    const manager = new WriteLockManager();
    await acquire(manager, "runtime-a", "request-a");
    const bWaiting = acquire(manager, "runtime-b", "request-b");

    manager.releaseAll("runtime-a");
    const bToken = await bWaiting;

    expect(bToken.handle).toBe("runtime-b");
    expect(manager.getOwner(projectId)).toBe("runtime-b");
  });

  it("releaseByOwner grants same-handle waiter (no disposal rejection)", async () => {
    // 回归：tool_execution_end 走正常释放路径，不能 reject 同 handle 的串行 waiter。
    const manager = new WriteLockManager();
    await acquire(manager, "runtime-a", "request-a");
    const secondPromise = acquire(manager, "runtime-a", "request-b");

    expect(manager.getWaitingCount(projectId)).toBe(1);

    manager.releaseByOwner(projectId, "runtime-a");
    const second = await secondPromise;

    expect(second).toMatchObject({
      handle: "runtime-a",
      requestId: "request-b",
    });
    expect(manager.getOwner(projectId)).toBe("runtime-a");
  });

  it("releaseByOwner is silent no-op for non-owner handle", async () => {
    const manager = new WriteLockManager();
    await acquire(manager, "runtime-a", "request-a");
    // 不同 handle 调 releaseByOwner：不应释放 owner
    manager.releaseByOwner(projectId, "runtime-b");
    expect(manager.getOwner(projectId)).toBe("runtime-a");
  });

  describe("cancelRequest", () => {
    it("removes abandoned waiter so next acquire gets the lock", async () => {
      const manager = new WriteLockManager();
      await acquire(manager, "runtime-a", "request-a");
      const bWaiting = acquire(manager, "runtime-b", "request-b");

      manager.cancelRequest(projectId, "runtime-b", "request-b");
      await expect(bWaiting).rejects.toThrow("Write lock request cancelled");
      expect(manager.getWaitingCount(projectId)).toBe(0);

      manager.releaseByOwner(projectId, "runtime-a");

      const token = await acquire(manager, "runtime-c", "request-c");

      expect(token).toMatchObject({
        handle: "runtime-c",
        requestId: "request-c",
      });
      expect(manager.getOwner(projectId)).toBe("runtime-c");
    });

    it("releases granted zombie owner and grants next waiter", async () => {
      const manager = new WriteLockManager();
      await acquire(manager, "runtime-a", "request-a");
      const bWaiting = acquire(manager, "runtime-b", "request-b");

      manager.cancelRequest(projectId, "runtime-a", "request-a");

      const bToken = await bWaiting;

      expect(bToken.handle).toBe("runtime-b");
      expect(manager.getOwner(projectId)).toBe("runtime-b");
    });

    it("is silent no-op for unknown requestId on unlocked project", () => {
      const manager = new WriteLockManager();

      manager.cancelRequest(projectId, "runtime-a", "request-unknown");

      expect(manager.getOwner(projectId)).toBeNull();
      expect(manager.getWaitingCount(projectId)).toBe(0);
    });

    it("ignores mismatched handle for granted owner", async () => {
      const manager = new WriteLockManager();
      await acquire(manager, "runtime-a", "request-a");

      manager.cancelRequest(projectId, "runtime-b", "request-a");

      expect(manager.getOwner(projectId)).toBe("runtime-a");
    });

    it("rejects cancelled waiter with cancellation error", async () => {
      const manager = new WriteLockManager();
      await acquire(manager, "runtime-a", "request-a");
      const bWaiting = acquire(manager, "runtime-b", "request-b");

      manager.cancelRequest(projectId, "runtime-b", "request-b");

      await expect(bWaiting).rejects.toThrow("Write lock request cancelled");
      expect(manager.getWaitingCount(projectId)).toBe(0);
      expect(manager.getOwner(projectId)).toBe("runtime-a");
    });
  });
});
