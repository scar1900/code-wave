import { randomUUID } from "node:crypto";
import { realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import type {
  AppPhase,
  AppStatus,
  IsolationBackendInfo,
  IsolationChangeState,
  IsolationMetadata,
  ProjectId,
  RuntimeGeneration,
  RuntimeHandle,
  RuntimeInstanceId,
  RuntimeState,
  SessionWorkspaceMode,
} from "@shared/contracts/ipc";
import { createEmptySessionModelOverrides, type SessionModelOverrides } from "@shared/types/provider";
import type { IsolationHandle, WorktreeBaseline } from "./session-isolation-manager";
import { DEFAULT_AGENT_ID } from "@shared/contracts/ipc";
import { AgentRuntimeAdapter } from "./agent-runtime-adapter";
import { IsolationSessionRecordStore } from "./isolation-session-record-store";
import { SessionIsolationManager } from "./session-isolation-manager";
import { setProjectSessionState } from "./project-session-store";
import {
  computeCodeWaveSessionDir,
  getDefaultSessionsRoot,
  getLegacySessionDirNames,
  type ProjectSessionCatalog,
} from "./project-session-catalog";
export type RuntimeLifecycle =
  | "creating"
  | "bootstrapping"
  | "ready"
  | "streaming"
  | "awaiting-approval"
  | "draining"
  | "disposed"
  | "error";

export const MAX_PARALLEL_RUNNING_SESSIONS = 3;

export type RuntimeEntry = {
  handle: RuntimeHandle;
  runtimeInstanceId: RuntimeInstanceId | null;
  generation: RuntimeGeneration;
  ownerWindowId: number;
  adapter: AgentRuntimeAdapter;
  eventSeqCounter: number;
  lifecycle: RuntimeLifecycle;
  projectPath: string;
  effectiveCwd: string;
  projectId: ProjectId;
  workspaceMode: SessionWorkspaceMode;
  repoRoot: string | null;
  baseline: WorktreeBaseline | null;
  taskId: string | null;
  isolationHandle: IsolationHandle | null;
  changeState: IsolationChangeState;
  modelOverrides: SessionModelOverrides;
  backendInfo: IsolationBackendInfo | null;
};

export type CreateRuntimeInput = {
  projectPath: string;
  projectId: string;
  restoreSessionFile?: string | null;
  forceNewSession?: boolean;
  workspaceMode?: SessionWorkspaceMode;
  ownerWindowId: number;
};

export class SessionRuntimeError extends Error {
  constructor(
    public readonly code:
      | "runtime-not-found"
      | "not-owner"
      | "stale-generation"
      | "already-disposed"
      | "switch-in-progress"
      | "max-parallel-reached",
    message: string,
  ) {
    super(message);
    this.name = "SessionRuntimeError";
  }
}

export class SessionRuntimeRegistry {
  private runtimes = new Map<RuntimeHandle, RuntimeEntry>();
  private activeHandle: RuntimeHandle | null = null;
  private switching = false;
  private activeHandleByProjectId = new Map<ProjectId, RuntimeHandle>();
  private createdListeners = new Set<(entry: RuntimeEntry) => void>();
  private activeHandleListeners = new Set<
    (handle: RuntimeHandle | null) => void
  >();
  private disposedListeners = new Set<(handle: RuntimeHandle) => void>();
  private restoringSessionFiles = new Set<string>();
  private readonly isolationManager: SessionIsolationManager;

  constructor(
    private readonly options: {
      projectSessionCatalog?: ProjectSessionCatalog;
      adapterFactory?: () => AgentRuntimeAdapter;
      isolationManager?: SessionIsolationManager;
      isolationRecordStoreFactory?: (projectPath: string) => IsolationSessionRecordStore;
      isolationPreflight?: (projectPath: string) => Promise<void>;
    } = {},
  ) {
    this.isolationManager = options.isolationManager ?? new SessionIsolationManager();
  }


  onRuntimeCreated(listener: (entry: RuntimeEntry) => void): () => void {
    this.createdListeners.add(listener);
    return () => this.createdListeners.delete(listener);
  }
  onActiveHandleChanged(
    listener: (handle: RuntimeHandle | null) => void,
  ): () => void {
    this.activeHandleListeners.add(listener);
    return () => this.activeHandleListeners.delete(listener);
  }
  onRuntimeDisposed(listener: (handle: RuntimeHandle) => void): () => void {
    this.disposedListeners.add(listener);
    return () => this.disposedListeners.delete(listener);
  }

  private emitActiveHandleChanged(handle: RuntimeHandle | null): void {
    for (const listener of this.activeHandleListeners) {
      listener(handle);
    }
  }
  private emitRuntimeDisposed(handle: RuntimeHandle): void {
    for (const listener of this.disposedListeners) {
      listener(handle);
    }
  }

  getActiveHandle(): RuntimeHandle | null {
    return this.activeHandle;
  }

  getActiveEntry(): RuntimeEntry | undefined {
    return this.activeHandle ? this.runtimes.get(this.activeHandle) : undefined;
  }

  getProjectActiveEntry(projectId: ProjectId): RuntimeEntry | undefined {
    const indexedHandle = this.activeHandleByProjectId.get(projectId);
    if (indexedHandle) {
      const entry = this.runtimes.get(indexedHandle);
      if (entry && entry.lifecycle !== "disposed") {
        return entry;
      }
    }
    // Fallback: find last alive runtime for this project
    for (const entry of this.runtimes.values()) {
      if (entry.projectId === projectId && entry.lifecycle !== "disposed") {
        this.activeHandleByProjectId.set(projectId, entry.handle);
        return entry;
      }
    }
    return undefined;
  }

  getRuntime(handle: RuntimeHandle): RuntimeEntry | undefined {
    return this.runtimes.get(handle);
  }

  /**
   * 切换焦点到已存活的 runtime，不影响其他 runtime。
   */
  setActiveHandle(handle: RuntimeHandle): void {
    const entry = this.runtimes.get(handle);
    if (!entry || entry.lifecycle === "disposed") {
      throw new SessionRuntimeError(
        "runtime-not-found",
        `Runtime handle not found or disposed: ${handle}`,
      );
    }
    this.activeHandle = handle;
    this.emitActiveHandleChanged(handle);
    this.activeHandleByProjectId.set(entry.projectId, handle);
    setProjectSessionState(entry.adapter.getStatus());
  }

  /**
   * 列出全部存活 runtime 的状态快照。
   */
  listRuntimeStatuses(): Array<{
    handle: RuntimeHandle;
    runtimeState: RuntimeState;
    appPhase: AppPhase;
    lifecycle: RuntimeLifecycle;
    projectId: ProjectId;
    sessionId: string | null;
    sessionFile: string | null;
    modelOverrides: SessionModelOverrides;
    workspaceMode: SessionWorkspaceMode;
    isolationMetadata: IsolationMetadata | null;
  }> {
    return Array.from(this.runtimes.values(), (entry) => {
      const status = entry.adapter.getStatus();
      return {
        handle: entry.handle,
        runtimeState: status.runtimeState,
        appPhase: status.appPhase,
        lifecycle: entry.lifecycle,
        projectId: status.projectId ?? entry.projectId,
        sessionId: status.currentSessionId,
        sessionFile: status.lastSessionFile,
        modelOverrides: entry.modelOverrides,
        workspaceMode: entry.workspaceMode,
        isolationMetadata: this.getWorkspaceMetadata(entry),
      };
    }).filter((entry) => entry.lifecycle !== "disposed");
  }

  /**
   * 运行中 = 正在流式输出或等待审批。
   */
  getRunningCount(projectId?: ProjectId): number {
    let count = 0;
    for (const entry of this.runtimes.values()) {
      if (projectId && entry.projectId !== projectId) continue;
      if (
        entry.lifecycle === "streaming" ||
        entry.lifecycle === "awaiting-approval"
      ) {
        count += 1;
      }
    }
    return count;
  }

  getStatus(handle: RuntimeHandle): AppStatus | null {
    const entry = this.runtimes.get(handle);
    return entry ? entry.adapter.getStatus() : null;
  }

  /**
   * 副作用 IPC handler 的统一 guard。
   * 返回 entry；handle 不存在/disposed/windowId 不匹配 时 throw SessionRuntimeError。
   */
  assertOwned(handle: RuntimeHandle, windowId: number): RuntimeEntry {
    const entry = this.runtimes.get(handle);
    if (!entry || entry.lifecycle === "disposed") {
      throw new SessionRuntimeError(
        "runtime-not-found",
        `Runtime handle not found or disposed: ${handle}`,
      );
    }
    if (entry.ownerWindowId !== windowId) {
      throw new SessionRuntimeError(
        "not-owner",
        `Window ${windowId} does not own runtime ${handle}`,
      );
    }
    return entry;
  }

  /**
   * 创建新 runtime。不改变 activeHandle（由 switchActive 或 setActive 显式改变）。
   * 内部 spawn sidecar + bootstrap（通过 adapter.initializeWithConfig）。
   */
  async createRuntime(
    input: CreateRuntimeInput,
    initFn: (
      adapter: AgentRuntimeAdapter,
      effectiveCwd: string,
    ) => Promise<{ runtimeInstanceId: string | null }>,
  ): Promise<RuntimeEntry> {
    let restoringSessionFile: string | null = null;
    if (input.restoreSessionFile) {
      const realPath = await this.resolveAndValidateSessionFile(
        input.restoreSessionFile,
        input.projectPath,
      );
      if (this.restoringSessionFiles.has(realPath)) {
        throw new SessionRuntimeError(
          "runtime-not-found",
          `Session file already being restored: ${realPath}`,
        );
      }
      this.restoringSessionFiles.add(realPath);
      restoringSessionFile = realPath;
      input = { ...input, restoreSessionFile: realPath };
    }
    let entry: RuntimeEntry | null = null;
    let isolationHandle: IsolationHandle | null = null;
    try {
      const workspaceMode = input.workspaceMode ?? "shared-write";
      if (workspaceMode === "isolated-write" && this.options.isolationPreflight) {
        await this.options.isolationPreflight(input.projectPath);
      }
      const taskId = workspaceMode === "isolated-write" ? randomUUID() : null;
      const preparedIsolation = taskId
        ? await this.isolationManager.prepare(input.projectPath, taskId)
        : null;
      isolationHandle = preparedIsolation?.handle ?? null;
      const effectiveCwd = isolationHandle?.mergedDir ?? input.projectPath;
      const handle = randomUUID();
      const adapter = this.options.adapterFactory
        ? this.options.adapterFactory()
        : new AgentRuntimeAdapter();
      entry = {
        handle,
        runtimeInstanceId: null,
        generation: 0,
        ownerWindowId: input.ownerWindowId,
        adapter,
        eventSeqCounter: 0,
        lifecycle: "creating",
        projectPath: input.projectPath,
        effectiveCwd,
        projectId: input.projectId,
        workspaceMode,
        repoRoot: preparedIsolation?.baseline.root.repoRoot ?? null,
        baseline: preparedIsolation?.baseline ?? null,
        taskId,
        isolationHandle,
        changeState: { state: "none" },
        modelOverrides: createEmptySessionModelOverrides(),
        backendInfo: preparedIsolation?.backendInfo ?? null,
      };
      this.runtimes.set(handle, entry);
      // 订阅 status 变化（用于同步 lifecycle 和 active runtime 投影到 store）
      adapter.subscribeStatusChange((status) => {
        this.syncLifecycleFromStatus(entry!, status);
        entry!.modelOverrides = status.modelOverrides;
        if (this.activeHandle === handle) {
          setProjectSessionState(status);
        }
      });
      // 在 initFn 之前触发 onRuntimeCreated，让 forwarder 有机会订阅 adapter 事件，
      // 避免 bootstrap 期间（session-opened/status）的事件丢失。
      for (const listener of this.createdListeners) {
        listener(entry);
      }

      entry.lifecycle = "bootstrapping";
      const { runtimeInstanceId } = await initFn(adapter, effectiveCwd);
      entry.runtimeInstanceId =
        runtimeInstanceId ?? adapter.getRuntimeIdentity().runtimeInstanceId;
      entry.generation = adapter.getRuntimeIdentity().generation;
      entry.lifecycle = "ready";
      return entry;
    } catch (error) {
      if (entry) {
        this.runtimes.delete(entry.handle);
        try {
          entry.adapter.forceKill();
        } catch {
          // Cleanup after a failed bootstrap is best effort.
        }
      }
      if (isolationHandle) {
        await this.isolationManager.recover(isolationHandle);
      }
      if (
        !entry &&
        !isolationHandle &&
        (input.workspaceMode ?? "shared-write") === "isolated-write"
      ) {
        console.error("[registry.createRuntime] isolation preflight failed:", error);
      }
      throw error;
    } finally {
      if (restoringSessionFile) {
        this.restoringSessionFiles.delete(restoringSessionFile);
      }
    }
  }

  /**
   * 并行创建 runtime 并把焦点切到新 runtime；同时回收同项目中非运行中的旧 runtime。
   */
  async createParallel(
    input: CreateRuntimeInput,
    initFn: (
      adapter: AgentRuntimeAdapter,
      effectiveCwd: string,
    ) => Promise<{ runtimeInstanceId: string | null }>,
  ): Promise<RuntimeEntry> {
    if (this.getRunningCount() >= MAX_PARALLEL_RUNNING_SESSIONS) {
      throw new SessionRuntimeError(
        "max-parallel-reached",
        `Maximum parallel running runtimes reached: ${MAX_PARALLEL_RUNNING_SESSIONS}`,
      );
    }
    const entry = await this.createRuntime(input, initFn);
    await this.reclaimIdleRuntimes(input.projectId, entry.handle);
    this.setActiveHandle(entry.handle);
    return entry;
  }

  /**
   * 回收同项目中非运行中的旧 runtime（ready/error），释放其 sidecar 进程。
   * 运行中（streaming / awaiting-approval / retrying）与 draining/disposed 不动。
   */
  private async reclaimIdleRuntimes(projectId: ProjectId, excludeHandle: RuntimeHandle): Promise<void> {
    const handles = Array.from(this.runtimes.values())
      .filter(
        (entry) =>
          entry.projectId === projectId &&
          entry.handle !== excludeHandle &&
          (entry.lifecycle === "ready" || entry.lifecycle === "error"),
      )
      .map((entry) => entry.handle);
    await Promise.allSettled(
      handles.map((handle) => this.disposeRuntime(handle, "reclaim-idle")),
    );
  }

  private syncLifecycleFromStatus(entry: RuntimeEntry, status: AppStatus): void {
    if (entry.lifecycle === "draining" || entry.lifecycle === "disposed") {
      return;
    }
    switch (status.runtimeState) {
      case "streaming":
      case "retrying":
        entry.lifecycle = "streaming";
        return;
      case "awaiting-approval":
        entry.lifecycle = "awaiting-approval";
        return;
      case "error":
        entry.lifecycle = "error";
        return;
      case "ready":
      case "idle":
        entry.lifecycle = "ready";
        return;
    }
  }

  private async resolveAndValidateSessionFile(
    sessionFile: string,
    projectPath: string,
  ): Promise<string> {
    const [realSessionFile, realProjectPath] = await Promise.all([
      realpath(sessionFile),
      realpath(projectPath),
    ]);
    // 只接受目标项目自己的会话目录（项目目录本身 + 当前编码 + 旧版编码）。
    // 放行任意全局会话根会让跨项目恢复会话成立，进而 SDK 把 agent 工作目录
    // 劫持到别的项目——这是交叉污染的入口，必须拒绝。
    const projectSessionDirs = [
      realProjectPath,
      computeCodeWaveSessionDir(realProjectPath),
      ...getLegacySessionDirNames(realProjectPath).map((name) =>
        join(getDefaultSessionsRoot(), name),
      ),
    ];
    if (!projectSessionDirs.some((dir) => this.isPathUnderSessionRoot(realSessionFile, dir))) {
      throw new SessionRuntimeError(
        "runtime-not-found",
        `Session file path rejected: ${realSessionFile}`,
      );
    }
    return realSessionFile;
  }

  private isPathUnderSessionRoot(realPath: string, rootPath: string): boolean {
    const relativePath = relative(resolve(rootPath), realPath);
    return (
      relativePath === "" ||
      (!relativePath.startsWith("..") && !isAbsolute(relativePath))
    );
  }

  private getWorkspaceMetadata(entry: RuntimeEntry): IsolationMetadata | null {
    if (entry.workspaceMode === "shared-write") return null;
    return {
      workspaceMode: entry.workspaceMode,
      backendInfo: entry.backendInfo,
      changeState: entry.changeState,
      taskId: entry.taskId,
      description: null,
    };
  }

  /**
   * 优雅关闭指定 runtime。
   */
  async disposeRuntime(handle: RuntimeHandle, reason?: string): Promise<void> {
    const entry = this.runtimes.get(handle);
    if (reason) {
      console.log(`[registry.disposeRuntime] handle=${handle} reason=${reason}`);
    }
    if (!entry || entry.lifecycle === "disposed") return;

    if (
      entry.workspaceMode === "isolated-write" &&
      entry.isolationHandle &&
      entry.baseline &&
      entry.taskId &&
      entry.changeState.state !== "finalizing" &&
      entry.changeState.state !== "pending-merge" &&
      entry.changeState.state !== "recoverable-error" &&
      entry.changeState.state !== "no-changes"
    ) {
      entry.changeState = { state: "finalizing" };
      const recordStore = this.options.isolationRecordStoreFactory?.(entry.projectPath)
        ?? new IsolationSessionRecordStore(entry.projectPath);
      const createdAt = new Date().toISOString();
      const sessionFile = entry.adapter.getStatus().lastSessionFile;
      let sessionTitle: string | null = null;
      if (sessionFile) {
        try {
          sessionTitle =
            (await this.options.projectSessionCatalog?.getSessionTitle(sessionFile)) ?? null;
        } catch {
          sessionTitle = null;
        }
      }
      try {
        const result = await this.isolationManager.finalize(
          entry.isolationHandle,
          entry.baseline,
          entry.taskId,
          undefined,
        );
        if (result.ok && result.state === "committed") {
          // Persist the pending-merge record AFTER successful commit
          try {
            await recordStore.addRecord({
              taskId: entry.taskId!,
              description: null,
              branchName: result.branchName,
              nestedPatchCount: result.nestedPatches.length,
              backend: String(entry.backendInfo?.backend ?? entry.isolationHandle!.backend),
              workspaceMode: entry.workspaceMode,
              createdAt,
              state: "pending-merge",
              sessionTitle,
            });
          } catch {
            // Record write failure: preserve isolation, mark recoverable
            entry.changeState = {
              state: "recoverable-error",
              reason: "Failed to persist merge record after successful commit",
            };
            return;
          }
          entry.changeState = {
            state: "pending-merge",
            branchName: result.branchName,
            nestedPatchCount: result.nestedPatches.length,
          };
        } else if (result.ok && result.state === "no-changes") {
          entry.changeState = { state: "no-changes" };
        } else {
          // recoverable-error: preserve isolation, try to write error record
          entry.changeState = { state: "recoverable-error", reason: result.reason };
          try {
            await recordStore.addRecord({
              taskId: entry.taskId!,
              description: null,
              branchName: "",
              nestedPatchCount: 0,
              backend: String(entry.backendInfo?.backend ?? entry.isolationHandle!.backend),
              workspaceMode: entry.workspaceMode,
              createdAt,
              state: "recoverable-error",
              errorReason: result.reason,
              sessionTitle,
            });
          } catch {
            // The isolation remains available even when durable error recording fails.
          }
        }
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        entry.changeState = { state: "recoverable-error", reason };
        try {
          await recordStore.addRecord({
            taskId: entry.taskId!,
            description: null,
            branchName: "",
            nestedPatchCount: 0,
            backend: String(entry.backendInfo?.backend ?? entry.isolationHandle!.backend),
            workspaceMode: entry.workspaceMode,
            createdAt,
            state: "recoverable-error",
            errorReason: reason,
            sessionTitle,
          });
        } catch {
          // The isolation remains available even when durable error recording fails.
        }
      }
    }

    entry.lifecycle = "draining";
    if (this.options.projectSessionCatalog) {
      try {
        await this.options.projectSessionCatalog.drainQueue(2000);
      } catch (err) {
        console.warn(
          `[registry.disposeRuntime] catalog drain failed for ${handle}:`,
          err,
        );
      }
    }
    try {
      await entry.adapter.shutdown();
    } catch (err) {
      console.warn(
        `[registry.disposeRuntime] graceful shutdown failed for ${handle}; force killing:`,
        err,
      );
      entry.adapter.forceKill();
    }
    if (
      entry.isolationHandle &&
      entry.changeState.state !== "finalizing" &&
      entry.changeState.state !== "pending-merge" &&
      entry.changeState.state !== "recoverable-error" &&
      entry.changeState.state !== "no-changes"
    ) {
      await this.isolationManager.recover(entry.isolationHandle);
    }
    entry.lifecycle = "disposed";
    this.runtimes.delete(handle);
    this.emitRuntimeDisposed(handle);
    if (this.activeHandle === handle) {
      this.activeHandle = null;
      this.emitActiveHandleChanged(null);
    }
    // Clean up project-level index
    const disposedProjectId = entry.projectId;
    if (this.activeHandleByProjectId.get(disposedProjectId) === handle) {
      this.activeHandleByProjectId.delete(disposedProjectId);
      // Fallback to the last alive runtime for this project
      for (const e of this.runtimes.values()) {
        if (e.projectId === disposedProjectId && e.lifecycle !== "disposed") {
          this.activeHandleByProjectId.set(disposedProjectId, e.handle);
          break;
        }
      }
    }
  }

  /**
   * L1 专用：销毁当前 active + 创建新 active，原子切换。
   * 语义（spec §4.2.1 + §OQ2）：
   *   1. 拒绝并发切换（switching=true 时 throw）
   *   2. 先 createRuntime(new) 进 bootstrapping
   *   3. 新 runtime bootstrap 成功后，disposeRuntime(old) 进 draining
   *   4. 旧 dispose 完成后，设 activeHandle = newHandle
   *   5. 同步 store 为新 active 的 status
   * 返回新 entry。
   */
  async switchActive(
    input: CreateRuntimeInput,
    initFn: (
      adapter: AgentRuntimeAdapter,
      effectiveCwd: string,
    ) => Promise<{ runtimeInstanceId: string | null }>,
  ): Promise<RuntimeEntry> {
    if (this.switching) {
      throw new SessionRuntimeError(
        "switch-in-progress",
        "Another switchActive is already in progress",
      );
    }
    this.switching = true;
    const oldHandle = this.activeHandle;
    try {
      const newEntry = await this.createRuntime(input, initFn);
      if (oldHandle) {
        await this.disposeRuntime(oldHandle, "switch-active");
      }
      this.activeHandle = newEntry.handle;
      this.emitActiveHandleChanged(newEntry.handle);
      setProjectSessionState(newEntry.adapter.getStatus());
      return newEntry;
    } finally {
      this.switching = false;
    }
  }

  /**
   * 应用退出/窗口关闭时并发回收全部 runtime。
   */
  async disposeAll(): Promise<void> {
    const handles = Array.from(this.runtimes.keys());
    const disposals = Promise.allSettled(
      handles.map((handle) => this.disposeRuntime(handle, "dispose-all")),
    );
    let timeout: NodeJS.Timeout | undefined;
    const completed = await Promise.race([
      disposals.then(() => true),
      new Promise<false>((resolve) => {
        timeout = setTimeout(() => resolve(false), 2_000);
        timeout.unref();
      }),
    ]);
    clearTimeout(timeout);
    if (!completed) {
      console.error(
        "[registry.disposeAll] graceful disposal timed out; force killing remaining runtimes",
      );
      for (const entry of this.runtimes.values()) {
        if (
          entry.lifecycle === "disposed" ||
          entry.changeState.state === "finalizing" ||
          entry.changeState.state === "pending-merge" ||
          entry.changeState.state === "recoverable-error"
        ) {
          continue;
        }
        try {
          entry.adapter.forceKill();
        } catch { /* force-kill best effort */ }
      }
    }
    this.activeHandle = null;
    this.emitActiveHandleChanged(null);
    this.activeHandleByProjectId.clear();
  }

  /**
   * 为 forwarder 递增 eventSeq（T4 的 IPC forwarder 会调用）。
   */
  nextEventSeq(handle: RuntimeHandle): number {
    const entry = this.runtimes.get(handle);
    if (!entry) return -1;
    return ++entry.eventSeqCounter;
  }
}

export function initialAppStatus(): AppStatus {
  return {
    projectId: null,
    activeProjectPath: null,
    currentAgentId: DEFAULT_AGENT_ID,
    currentSessionId: null,
    lastSessionFile: null,
    restoreTargetSessionFile: null,
    runtimeState: "idle",
    appPhase: "project-unselected",
    pendingApproval: null,
    lastError: null,
    lastSidecarStderr: null,
    retryAttempt: null,
    retryMaxAttempts: null,
    sessionControls: {
      primaryMode: "build",
      goal: { enabled: false, objective: null },
      loop: { enabled: false, prompt: null, limitLabel: null },
      approvalPolicy: "approval",
      activePlanFilePath: null,
    },
    modelOverrides: createEmptySessionModelOverrides(),
  };
}
