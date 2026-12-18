import type {
  ProjectId,
  RuntimeHandle,
  WriteLockRequestId,
} from "@shared/contracts/ipc";

/** Lock token held internally; the sidecar receives its string representation. */
export type WriteLockTokenRecord = {
  projectId: ProjectId;
  handle: RuntimeHandle;
  requestId: WriteLockRequestId;
  acquiredAt: number;
};

type Waiter = {
  projectId: ProjectId;
  handle: RuntimeHandle;
  requestId: WriteLockRequestId;
  resolve: (token: WriteLockTokenRecord) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
};

const DEFAULT_TIMEOUT_MS = 30_000;
const RUNTIME_DISPOSAL_ERROR_MESSAGE =
  "Write lock cancelled due to runtime disposal";

export class WriteLockTimeoutError extends Error {
  constructor(
    public readonly projectId: ProjectId,
    public readonly handle: RuntimeHandle,
  ) {
    super(`Write lock acquire timed out for project ${projectId} (handle=${handle})`);
    this.name = "WriteLockTimeoutError";
  }
}

export class WriteLockManager {
  private readonly ownerByProject = new Map<ProjectId, WriteLockTokenRecord>();
  private readonly waitersByProject = new Map<ProjectId, Waiter[]>();
  private readonly defaultTimeoutMs: number;

  constructor(options: { defaultTimeoutMs?: number } = {}) {
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  /**
   * Grants an idle project lock immediately, otherwise queues the request in FIFO order.
   */
  async acquire(input: {
    projectId: ProjectId;
    handle: RuntimeHandle;
    requestId: WriteLockRequestId;
    timeoutMs?: number;
  }): Promise<WriteLockTokenRecord> {
    if (!this.ownerByProject.has(input.projectId)) {
      const token = this.createToken(input);
      this.ownerByProject.set(input.projectId, token);
      return token;
    }

    const timeoutMs = input.timeoutMs ?? this.defaultTimeoutMs;
    const promise = new Promise<WriteLockTokenRecord>((resolve, reject) => {
      const waiter: Waiter = {
        projectId: input.projectId,
        handle: input.handle,
        requestId: input.requestId,
        resolve,
        reject,
        timer: setTimeout(() => {
          this.removeWaiter(waiter);
          reject(new WriteLockTimeoutError(input.projectId, input.handle));
        }, timeoutMs),
      };
      waiter.timer.unref();

      const waiters = this.waitersByProject.get(input.projectId);
      if (waiters) {
        waiters.push(waiter);
      } else {
        this.waitersByProject.set(input.projectId, [waiter]);
      }
    });
    // Prevent Node's "unhandled promise rejection" warning when the caller
    // attaches its own handler asynchronously after the timer has already
    // fired (e.g. in tests with fake timers). The caller's `.rejects` /
    // `.catch` still receives the rejection; this noop just marks the
    // promise as "handled" at runtime level.
    promise.catch(() => {});
    return promise;
  }

  /** Releases the exact current owner token and grants the next FIFO waiter. */
  release(token: WriteLockTokenRecord): void {
    const owner = this.ownerByProject.get(token.projectId);
    if (!owner || !this.isSameToken(owner, token)) return;

    this.ownerByProject.delete(token.projectId);
    this.grantNextWaiter(token.projectId);
  }

  /**
   * L2 write-lock-released 正常释放路径：只清除当前 owner（匹配 projectId+handle），
   * 然后 grant 下一个 waiter（即使下一个 waiter 是同一 handle，也不 reject）。
   * 与 releaseAll(handle) 的区别：releaseAll 是 dispose 路径，会 reject 同 handle 的 waiter；
   * 本方法用于工具执行完正常释放，允许同 handle 的串行后续工具获取下一个锁。
   */
  releaseByOwner(projectId: ProjectId, handle: RuntimeHandle): void {
    const owner = this.ownerByProject.get(projectId);
    if (!owner || owner.handle !== handle) return;
    this.ownerByProject.delete(projectId);
    this.grantNextWaiter(projectId);
  }

  /**
   * L2 取消路径：sidecar 已放弃一个排队中的锁请求（turn abort）。
   * waiter 仍在排队 → 移除；已被授予（竞态）→ 该 owner 是僵尸，释放并
   * 移交下一个 waiter。两者都不是则 no-op。
   */
  cancelRequest(projectId: ProjectId, handle: RuntimeHandle, requestId: WriteLockRequestId): void {
    const waiters = this.waitersByProject.get(projectId);
    if (waiters) {
      const waiter = waiters.find((w) => w.handle === handle && w.requestId === requestId);
      if (waiter) {
        clearTimeout(waiter.timer);
        this.removeWaiter(waiter);
        waiter.reject(new Error("Write lock request cancelled"));
        return;
      }
    }
    const owner = this.ownerByProject.get(projectId);
    if (owner && owner.handle === handle && owner.requestId === requestId) {
      this.ownerByProject.delete(projectId);
      this.grantNextWaiter(projectId);
    }
  }

  /**
   * Reclaims every lock and queued request for a disposed runtime.
   * Pending requests are cancelled before its owned locks are handed to the next waiter,
   * so disposal can never promote the disposed runtime back to owner.
   */
  releaseAll(handle: RuntimeHandle): void {
    for (const [projectId, waiters] of this.waitersByProject) {
      const retained: Waiter[] = [];
      for (const waiter of waiters) {
        if (waiter.handle === handle) {
          clearTimeout(waiter.timer);
          waiter.reject(new Error(RUNTIME_DISPOSAL_ERROR_MESSAGE));
        } else {
          retained.push(waiter);
        }
      }
      if (retained.length === 0) {
        this.waitersByProject.delete(projectId);
      } else {
        this.waitersByProject.set(projectId, retained);
      }
    }

    for (const [projectId, owner] of this.ownerByProject) {
      if (owner.handle !== handle) continue;
      this.ownerByProject.delete(projectId);
      this.grantNextWaiter(projectId);
    }
  }

  getOwner(projectId: ProjectId): RuntimeHandle | null {
    return this.ownerByProject.get(projectId)?.handle ?? null;
  }

  getWaitingCount(projectId: ProjectId): number {
    return this.waitersByProject.get(projectId)?.length ?? 0;
  }

  private createToken(input: {
    projectId: ProjectId;
    handle: RuntimeHandle;
    requestId: WriteLockRequestId;
  }): WriteLockTokenRecord {
    return {
      projectId: input.projectId,
      handle: input.handle,
      requestId: input.requestId,
      acquiredAt: Date.now(),
    };
  }


  private grantNextWaiter(projectId: ProjectId): void {
    const waiters = this.waitersByProject.get(projectId);
    if (!waiters) return;

    const waiter = waiters.shift();
    if (!waiter) return;
    if (waiters.length === 0) {
      this.waitersByProject.delete(projectId);
    }
    clearTimeout(waiter.timer);

    const token = this.createToken(waiter);
    this.ownerByProject.set(projectId, token);
    waiter.resolve(token);
  }

  private removeWaiter(waiter: Waiter): void {
    const waiters = this.waitersByProject.get(waiter.projectId);
    if (!waiters) return;

    const index = waiters.indexOf(waiter);
    if (index === -1) return;

    waiters.splice(index, 1);
    if (waiters.length === 0) {
      this.waitersByProject.delete(waiter.projectId);
    }
  }

  private isSameToken(a: WriteLockTokenRecord, b: WriteLockTokenRecord): boolean {
    return (
      a.projectId === b.projectId &&
      a.handle === b.handle &&
      a.requestId === b.requestId
    );
  }
}

