import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { app } from "electron";
import type {
  AgentId,
  ApprovalOptionKind,
  AppStatus,
  AuthorizeProviderOAuthInput,
  AuthorizeProviderOAuthResult,
  ComposerCatalogResult,
  GetMcpAuthStatesResult,
  McpServerAuthState,
  ProjectId,
  RecordImageTurnInput,
  RecordImageTurnResult,
  RoleAgentCatalogItem,
  RuntimeEventEnvelope,
  RuntimeState,
  SendMessageInput,
  SessionControlsState,
  SessionTranscriptMessage,
  SetApprovalPolicyInput,
  SetSessionGoalInput,
  SetSessionLoopInput,
  SetSessionModeInput,
  SlashCatalogItem,
  WriteLockToken,
  SessionWorkspaceMode,
} from "@shared/contracts/ipc";
import { DEFAULT_AGENT_ID } from "@shared/contracts/ipc";
import { getAppPhaseForRuntimeState } from "@shared/contracts/runtime-state";
import type {
  BuiltinSkillToggles,
  ConfiguredModelRef,
  ContextCompressionConfig,
  ResolvedGlobalRuntimeConfig,
  SupportedProvider,
  ThinkingLevel,
} from "@shared/types/provider";
import { createEmptySessionModelOverrides, type SessionModelOverrides } from "@shared/types/provider";
import type { ExternalSkillProviderToggles } from "@shared/contracts/skill-providers";
import type { UiPreferencesFileStore } from "./ui-preferences-file-store";
import { classifyApprovalRequest } from "./permission-classifier";
import { getMacOsPathWithLocalBin } from "@main/platform/path-env";
import { buildSidecarEnv } from "@main/platform/proxy-settings";
import { getAppDataDir } from "@main/platform/paths";

type RuntimeListener = (event: RuntimeEventEnvelope) => void;

function resolveBundledSidecarPath(candidate: string): string {
  if (!app.isPackaged) return candidate;
  const sep = "/";
  const marker = `${sep}app.asar${sep}`;
  const idx = candidate.indexOf(marker);
  if (idx === -1) return candidate;
  return `${candidate.slice(0, idx)}${sep}app.asar.unpacked${sep}${candidate.slice(idx + marker.length)}`;
}

function getBunExecutable(): string {
  if (app.isPackaged && process.resourcesPath) {
    const bundled = join(process.resourcesPath, "bin", "bun");
    if (existsSync(bundled)) {
      return bundled;
    }
  }
  return "bun";
}

type SidecarRequest =
  | {
      id: string;
      method: "bootstrapProject";
      params: {
        projectId: ProjectId;
        projectPath: string;
        restoreSessionFile?: string | null;
        forceNewSession?: boolean;
        approvalPolicy?: "approval" | "yolo";
        workspaceMode?: string;
        workspaceCwd?: string;
        runtimeConfig: ResolvedGlobalRuntimeConfig;
        externalSkillProviders?: ExternalSkillProviderToggles;
        builtinSkillToggles?: BuiltinSkillToggles;
      };
    }
  | {
      id: string;
      method: "sendPrompt";
      params: {
        agentId: AgentId;
        input: string;
        images?: import("@shared/contracts/ipc").ImageContent[];
        thinkingLevel?: ThinkingLevel;
        streamingBehavior?: "steer" | "followUp";
      };
    }
  | {
      id: string;
      method: "resolvePermissionRequest";
      params: {
        requestId: string;
        feedback?: string;
        outcome:
          | { outcome: "cancelled" }
          | { outcome: "selected"; optionId: string };
      };
    }
  | {
      id: string;
      method: "setActiveModelRef";
      params: {
        activeModelRef: ConfiguredModelRef;
      };
    }
  | {
      id: string;
      method: "setPlanModelRef";
      params: {
        planModelRef: ConfiguredModelRef;
      };
    }
  | { id: string; method: "shutdownRuntime"; params: Record<string, never> }
  | {
      id: string;
      method: "getComposerCatalog";
      params: Record<string, never>;
    }
  | {
      id: string;
      method: "setSessionMode";
      params: SetSessionModeInput;
    }
  | {
      id: string;
      method: "setSessionGoal";
      params: SetSessionGoalInput;
    }
  | {
      id: string;
      method: "setSessionLoop";
      params: SetSessionLoopInput;
    }
  | {
      id: string;
      method: "setApprovalPolicy";
      params: SetApprovalPolicyInput;
    }
  | {
      id: string;
      method: "abortCurrentTurn";
      params: Record<string, never>;
    }
  | {
      id: string;
      method: "reloadPlugins";
      params: Record<string, never>;
    }
  | {
      id: string;
      method: "authorizeMcpServer";
      params: { serverName: string };
    }
  | {
      id: string;
      method: "getMcpAuthStates";
      params: { serverNames: string[] };
    }
  | {
      id: string;
      method: "authorizeProviderOAuth";
      params: { provider: SupportedProvider };
    }
  | {
      id: string;
      method: "contextCompression:compress";
      params: Record<string, never>;
    }
  | {
      id: string;
      method: "contextCompression:setConfig";
      params: {
        config: ContextCompressionConfig;
      };
    }
  | {
      id: string;
      method: "summarizeSession";
      params: {
        messages: SessionTranscriptMessage[];
        focus?: string | null;
      };
    }
  | {
      id: string;
      method: "injectContext";
      params: {
        content: string;
        source: string;
        sessionFile: string;
        focus?: string | null;
        injectedAt: number;
      };
    }
  | {
      id: string;
      method: "resolveWriteLock";
      params: {
        requestId: string;
        token: WriteLockToken | null;
        error?: string;
      };
    }
  | {
      id: string;
      method: "followUpSubagent";
      params: {
        agentId: AgentId;
        subagentId: string;
        message: string;
        parentToolCallId?: string | null;
      };
    }
  | {
      id: string;
      method: "recordImageTurn";
      params: RecordImageTurnInput;
    }

type SidecarFailure = {
  reason:
    | "provider-bootstrap-failed"
    | "restore-failed"
    | "unknown-approval-request";
  detail: string;
};

export class SidecarError extends Error {
  constructor(
    public readonly reason: SidecarFailure["reason"],
    message: string,
  ) {
    super(message);
    this.name = "SidecarError";
  }
}

type SidecarResponse =
  | {
      kind: "response";
      id: string;
      ok: true;
      result: {
        projectId?: ProjectId;
        runtimeInstanceId?: string;
        writeLockToken?: WriteLockToken;
        agentId?: AgentId;
        sessionFile?: string | null;
        sessionId?: string | null;
        runtimeState?: RuntimeState;
        states: Record<string, McpServerAuthState>;
        switched?: boolean;
        modelOverrides?: SessionModelOverrides;
        slashCommands?: unknown[];
        roleAgents?: unknown[];
        sessionControls?: unknown;
        summary?: string;
      };
    }
  | {
      kind: "response";
      id: string;
      ok: false;
      error: string | SidecarFailure;
    };

type SidecarRequestTimeoutMsByMethod = Partial<Record<SidecarRequest["method"], number>>;

const DEFAULT_REQUEST_TIMEOUT_MS_BY_METHOD: Record<SidecarRequest["method"], number> = {
  bootstrapProject: 60_000,
  sendPrompt: 8_000,
  resolvePermissionRequest: 8_000,
  setActiveModelRef: 8_000,
  setPlanModelRef: 8_000,
  shutdownRuntime: 2_000,
  getComposerCatalog: 30_000,
  setSessionMode: 8_000,
  summarizeSession: 30_000,
  injectContext: 8_000,
  getMcpAuthStates: 8_000,
  resolveWriteLock: 35_000,
  setSessionGoal: 8_000,
  setSessionLoop: 8_000,
  authorizeMcpServer: 10_000,
  authorizeProviderOAuth: 10_000,
  "contextCompression:compress": 180_000,
  "contextCompression:setConfig": 8_000,
  setApprovalPolicy: 8_000,
  abortCurrentTurn: 8_000,
  reloadPlugins: 10_000,
  followUpSubagent: 600_000, // 子代理 follow-up 是一整轮 task turn，可能运行很久
  recordImageTurn: 30_000,
};

/**
 * sidecar 发过来的原始 envelope —— 不含 main 层注入的身份字段。
 * adapter 收到后补占位，T4 的 IPC forwarder 会用 registry 真实值覆盖。
 */
type RawSidecarEventPayload = Omit<RuntimeEventEnvelope, "handle" | "runtimeInstanceId" | "generation" | "eventSeq">;

type SidecarEventMessage = {
  kind: "event";
  payload: RawSidecarEventPayload;
};

type PendingRequest = {
  resolve: (value: SidecarResponse) => void;
  reject: (error: Error) => void;
};

export class AgentRuntimeAdapter {
  constructor(
    private readonly options: {
      requestTimeoutMsByMethod?: SidecarRequestTimeoutMsByMethod;
      uiPreferencesStore?: UiPreferencesFileStore;
    } = {},
  ) {}

  private child: ChildProcessWithoutNullStreams | null = null;
  private runtimeInstanceId: string | null = null;
  private generation: number = 0;
  private listeners = new Set<RuntimeListener>();
  private statusListeners = new Set<(status: AppStatus) => void>();
  private pendingRequests = new Map<string, PendingRequest>();
  private projectPath: string | null = null;
  private initializing: Promise<void> | null = null;
  private stderrLogPath: string | null = null;
  private stderrLogBytes = 0;
  private status: AppStatus = {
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

  subscribe(listener: RuntimeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** 订阅 status 变化（registry 用，用于同步 active 投影）。 */
  subscribeStatusChange(listener: (status: AppStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  private emitStatusChange(): void {
    for (const listener of this.statusListeners) {
      listener(this.status);
    }
  }

  getStatus(): AppStatus {
    return this.status;
  }

  getRuntimeIdentity(): {
    handle: string | null;
    runtimeInstanceId: string | null;
    generation: number;
  } {
    return {
      handle: null,
      runtimeInstanceId: this.runtimeInstanceId,
      generation: this.generation,
    };
  }

  async initialize(): Promise<void> {
    throw new Error("Provider config is required for runtime bootstrap");
  }

  async initializeWithConfig(
    input: {
      projectId: string;
      projectPath: string;
      restoreSessionFile?: string | null;
      forceNewSession?: boolean;
      composerApprovalPolicy?: "approval" | "yolo";
      builtinSkillToggles?: BuiltinSkillToggles;
      workspaceMode?: SessionWorkspaceMode;
      workspaceCwd?: string;
    },
    runtimeConfig: ResolvedGlobalRuntimeConfig,
  ): Promise<void> {
    // Serialize concurrent initializations to prevent orphaned pending
    // requests. If another call is already in flight, wait for it to finish
    // or fail before proceeding.
    while (this.initializing) {
      try {
        await this.initializing;
      } catch {
        // Previous init failed; we'll retry.
      }
    }

    const done = new Promise<void>((resolve, reject) => {
      this.initializing = new Promise<void>((innerResolve, innerReject) => {
        this.doInitializeWithConfig(input, runtimeConfig)
          .then(() => { resolve(); innerResolve(); })
          .catch((err) => { reject(err); innerReject(err); });
      });
      // The serialization promise is never awaited directly — only assigned
      // and overwritten. Without this, innerReject surfaces as an
      // UnhandledPromiseRejectionWarning whenever doInitializeWithConfig fails.
      this.initializing.catch(() => {});
    });

    try {
      await done;
    } finally {
      this.initializing = null;
    }
  }

  private async doInitializeWithConfig(
    input: {
      projectId: string;
      projectPath: string;
      restoreSessionFile?: string | null;
      forceNewSession?: boolean;
      composerApprovalPolicy?: "approval" | "yolo";
      builtinSkillToggles?: BuiltinSkillToggles;
      workspaceMode?: SessionWorkspaceMode;
      workspaceCwd?: string;
    },
    runtimeConfig: ResolvedGlobalRuntimeConfig,
  ): Promise<void> {
    if (this.child) {
      await this.shutdown();
      this.generation += 1;
    }

    this.status = {
      projectId: input.projectId,
      activeProjectPath: input.projectPath,
      currentAgentId: DEFAULT_AGENT_ID,
      currentSessionId: null,
      lastSessionFile: null,
      restoreTargetSessionFile: input.restoreSessionFile ?? null,
      runtimeState: "idle",
      appPhase: "runtime-initializing",
      pendingApproval: null,
      lastError: null,
      lastSidecarStderr: null,
      retryAttempt: null,
      retryMaxAttempts: null,
      sessionControls: {
        primaryMode: "build",
        goal: { enabled: false, objective: null },
        loop: { enabled: false, prompt: null, limitLabel: null },
        approvalPolicy: input.composerApprovalPolicy ?? "approval",
        activePlanFilePath: null,
      },
      modelOverrides: createEmptySessionModelOverrides(),
    };
    this.emitStatusChange();

    const workspaceMode = input.workspaceMode ?? "shared-write";
    // 代理环境变量只由用户设置决定,不继承外部环境。
    const sidecarEnv = await buildSidecarEnv(process.env);
    const child = spawn(getBunExecutable(), [this.getSidecarEntryPath()], {
      cwd: input.workspaceCwd ?? process.cwd(),
      stdio: ["pipe", "pipe", "pipe"],
      // detached: sidecar 成为新进程组组长,其 spawn 的 node MCP 子进程同组,
      // shutdown/forceKill 经 killProcessTree 对整组发信号,一并回收 MCP 子进程。
      detached: true,
      env: {
        ...sidecarEnv,
        PATH: getMacOsPathWithLocalBin(process.env.PATH),
        CODEWAVE_RESOURCES_PATH: AgentRuntimeAdapter.resolveResourcesPath(),
        // browser-use MCP 服务器(BROWSER_USE_CONFIG_DIR)读取 cdp_url 的受管目录,
        // 由主进程探测 Electron CDP 端点后写入(src/main/index.ts probeElectronCdpEndpoint)。
        // 测试环境的 electron mock 没有 userData 路径,缺省时整体不下发该变量。
        ...(app.getPath("userData")
          ? {
              CODEWAVE_BROWSERUSE_CONFIG_DIR: join(
                app.getPath("userData"),
                "browseruse-config",
              ),
            }
          : {}),
      },
    });

    this.child = child;
    this.openStderrLog();
    child.stderr.on("data", (chunk) => {
      const message = chunk.toString().trim();
      if (message) {
        console.warn(`[sidecar stderr] ${message}`);
        this.status = {
          ...this.status,
          lastSidecarStderr: message,
        };
        this.emitStatusChange();
      }
      this.appendStderrLog(chunk.toString());
    });

    child.once("exit", (code, signal) => {
      const wasCurrent = this.child === child;
      if (wasCurrent) {
        this.child = null;
        const detail = signal
          ? `Sidecar process killed by signal ${signal}`
          : `Sidecar process exited (code=${code ?? "null"})`;
        this.emitError(detail);
      }
    });

    const lineReader = createInterface({ input: child.stdout });
    lineReader.on("line", (line) => {
      this.handleSidecarLine(line);
    });

    const externalSkillProviders = this.options.uiPreferencesStore
      ? await this.options.uiPreferencesStore.getExternalSkillProviders()
      : undefined;

    const response = await this.sendRequest(
      AgentRuntimeAdapter.buildBootstrapProjectRequest(
        { ...input, workspaceMode },
        runtimeConfig,
        externalSkillProviders,
      ),
    );

    if (!response.ok) {
      if (typeof response.error === "string") {
        throw new Error(response.error);
      }
      throw new SidecarError(response.error.reason, response.error.detail);
    }

    if (response.result.runtimeInstanceId) {
      this.runtimeInstanceId = response.result.runtimeInstanceId;
    }

    this.status = {
      projectId: response.result.projectId ?? input.projectId,
      activeProjectPath: input.projectPath,
      currentAgentId: response.result.agentId ?? DEFAULT_AGENT_ID,
      currentSessionId: response.result.sessionId ?? null,
      lastSessionFile: this.status.lastSessionFile,
      restoreTargetSessionFile: null,
      runtimeState: response.result.runtimeState ?? "ready",
      appPhase: "ready",
      pendingApproval: null,
      lastError: null,
      lastSidecarStderr: null,
      retryAttempt: null,
      retryMaxAttempts: null,
      sessionControls: {
        primaryMode: "build",
        goal: { enabled: false, objective: null },
        loop: { enabled: false, prompt: null, limitLabel: null },
        approvalPolicy: input.composerApprovalPolicy ?? "approval",
        activePlanFilePath: null,
      },
      modelOverrides: createEmptySessionModelOverrides(),
    };
  }

  async sendMessage(input: SendMessageInput): Promise<void> {
    if (!this.child) {
      throw new Error("Runtime not initialized");
    }

    const response = await this.sendRequest({
      id: randomUUID(),
      method: "sendPrompt",
      params: {
        agentId: this.status.currentAgentId,
        input: input.input,
        images: input.images,
        thinkingLevel: input.thinkingLevel,
        streamingBehavior: input.streamingBehavior,
      },
    });

    if (!response.ok) {
      throw new Error(typeof response.error === "string" ? response.error : response.error.detail);
    }
  }

  async shutdown(): Promise<void> {
    if (!this.child) {
      return;
    }

    const child = this.child;

    try {
      await this.sendRequest({
        id: randomUUID(),
        method: "shutdownRuntime",
        params: {},
      });
    } catch (err) {
      console.warn("[adapter.shutdown] graceful shutdown failed, force killing sidecar:", err);
    } finally {
      // Clear child reference AFTER the sendRequest (which checks this.child).
      // Reject any orphaned requests from this sidecar so they don't leak
      // into the next bootstrap cycle and cause spurious timeouts.
      if (this.child === child) {
        this.child = null;
        this.rejectAllPending(new Error("Sidecar shutdown"));
      }
      // Always kill the child process. SIGTERM first, then escalate to
      // SIGKILL after a delay to handle sidecars stuck on an unresolved
      // promise (e.g. waiting for a permission that never comes). The 5s
      // window gives the sidecar's gracefulShutdown room to run
      // session.dispose() (which closes MCP server children) before we
      // force-kill — too short and the MCP children become orphans.
      // Signals go to the sidecar's process group via killProcessTree, so the
      // SIGKILL escalation still reaps its node MCP children as a unit.
      if (!child.killed) {
        this.killProcessTree(child, "SIGTERM");
        const escalate = setTimeout(() => {
          this.killProcessTree(child, "SIGKILL");
        }, 5000);
        escalate.unref();
      }
    }
  }

  // Forcefully terminate the sidecar without waiting on the request queue.
  // Used when the sidecar is parked on `await session.prompt()` (e.g. waiting
  // on a permission resolve that will never come) and graceful shutdown would
  // time out. SIGKILL is safe here because we're about to spawn a fresh
  // sidecar with forceNewSession and don't need any state from the dying one.
  // The SIGKILL goes to the sidecar's whole process group (see killProcessTree)
  // so its node MCP children are reclaimed with it.
  forceKill(): void {
    if (!this.child) {
      return;
    }
    const child = this.child;
    this.child = null;
    this.rejectAllPending(new Error("Sidecar force-killed"));
    this.killProcessTree(child, "SIGKILL");
  }

  /** 对 sidecar 所在进程组发信号（连带 MCP 子进程）；组已消失时回退直连子进程。 */
  private killProcessTree(child: ChildProcessWithoutNullStreams, signal: NodeJS.Signals): void {
    if (child.pid != null) {
      try {
        process.kill(-child.pid, signal);
        return;
      } catch {
        // 进程组已不存在 — 回退到直连 kill。
      }
    }
    try {
      child.kill(signal);
    } catch {
      // 已退出，忽略。
    }
  }

  /**
   * sidecar stderr 落盘：诊断权限取消/写锁拒绝等只出现在 stderr 的事件。
   * 每次 spawn 截断重写；超过 5MB 时清空重来，避免无限增长。
   * 测试环境 electron mock 无 userData 路径时整体禁用。
   */
  private openStderrLog(): void {
    this.stderrLogPath = null;
    this.stderrLogBytes = 0;
    try {
      const dataDir = getAppDataDir();
      if (!dataDir) return;
      const logsDir = join(dataDir, "logs");
      mkdirSync(logsDir, { recursive: true });
      const pid = this.child?.pid ?? "unknown";
      this.stderrLogPath = join(logsDir, `sidecar-${pid}.log`);
      writeFileSync(this.stderrLogPath, "");
    } catch {
      this.stderrLogPath = null;
    }
  }

  private appendStderrLog(text: string): void {
    if (!this.stderrLogPath || !text) return;
    try {
      const bytes = Buffer.byteLength(text);
      if (this.stderrLogBytes + bytes > 5 * 1024 * 1024) {
        writeFileSync(this.stderrLogPath, "");
        this.stderrLogBytes = 0;
      }
      appendFileSync(this.stderrLogPath, text);
      this.stderrLogBytes += bytes;
    } catch {
      // 日志落盘失败不影响 runtime。
    }
  }

  async resolveApproval(
    requestId: string,
    decision: ApprovalOptionKind,
    feedback?: string,
  ): Promise<void> {
    if (!this.child) {
      throw new SidecarError("unknown-approval-request", "Runtime not initialized");
    }
    const outcome = { outcome: "selected" as const, optionId: decision };
    console.log("[adapter.resolveApproval] sending", {
      requestId,
      decision,
      hasFeedback: Boolean(feedback?.trim()),
    });
    const response = await this.sendRequest({
      id: randomUUID(),
      method: "resolvePermissionRequest",
      params: { requestId, outcome, ...(feedback?.trim() ? { feedback: feedback.trim() } : {}) },
    });
    console.log("[adapter.resolveApproval] response", response.ok);

    if (!response.ok) {
      if (typeof response.error === "string") {
        throw new Error(response.error);
      }
      throw new SidecarError(response.error.reason, response.error.detail);
    }
  }

  /**
   * L2 write lock：把 main 的 grant/deny 决策回复给 sidecar。
   * token 非 null = grant；token = null + error = deny。
   * 与 resolveApproval 对称，走 SidecarRequest.resolveWriteLock 通道。
   */
  async resolveWriteLock(
    requestId: string,
    token: WriteLockToken | null,
    error?: string,
  ): Promise<void> {
    if (!this.child) {
      throw new Error("Runtime not initialized");
    }
    const response = await this.sendRequest({
      id: randomUUID(),
      method: "resolveWriteLock",
      params: {
        requestId,
        token,
        ...(error ? { error } : {}),
      },
    });
    if (!response.ok) {
      throw new Error(
        typeof response.error === "string" ? response.error : response.error.detail,
      );
    }
  }

  async switchActiveModel(
    activeModelRef: ConfiguredModelRef,
  ): Promise<{ switched: boolean; modelOverrides: SessionModelOverrides }> {
    if (!this.child) {
      return { switched: false, modelOverrides: this.status.modelOverrides };
    }

    const response = await this.sendRequest({
      id: randomUUID(),
      method: "setActiveModelRef",
      params: { activeModelRef },
    });

    if (!response.ok) {
      throw new Error(typeof response.error === "string" ? response.error : response.error.detail);
    }

    const modelOverrides = response.result.modelOverrides ?? createEmptySessionModelOverrides();
    this.status = { ...this.status, modelOverrides };
    return { switched: response.result.switched === true, modelOverrides };
  }

  async switchPlanModel(
    planModelRef: ConfiguredModelRef,
  ): Promise<{ switched: boolean; modelOverrides: SessionModelOverrides }> {
    if (!this.child) {
      return { switched: false, modelOverrides: this.status.modelOverrides };
    }

    const response = await this.sendRequest({
      id: randomUUID(),
      method: "setPlanModelRef",
      params: { planModelRef },
    });

    if (!response.ok) {
      throw new Error(typeof response.error === "string" ? response.error : response.error.detail);
    }

    const modelOverrides = response.result.modelOverrides ?? createEmptySessionModelOverrides();
    this.status = { ...this.status, modelOverrides };
    return { switched: response.result.switched === true, modelOverrides };
  }

  async getComposerCatalog(): Promise<ComposerCatalogResult> {
    if (!this.child) {
      return {
        ok: false,
        reason: "Runtime not initialized",
      };
    }
    const response = await this.sendRequest({
      id: randomUUID(),
      method: "getComposerCatalog",
      params: {},
    });
    if (!response.ok) {
      return {
        ok: false,
        reason:
          typeof response.error === "string"
            ? response.error
            : response.error.detail,
      };
    }
    return {
      ok: true,
      slashCommands: (response.result.slashCommands ?? []) as SlashCatalogItem[],
      roleAgents: (response.result.roleAgents ?? []) as RoleAgentCatalogItem[],
      sessionControls:
        (response.result.sessionControls as SessionControlsState | undefined) ??
        this.status.sessionControls,
    };
  }

  async setSessionMode(
    input: SetSessionModeInput,
  ): Promise<SessionControlsState> {
    if (!this.child) {
      throw new Error("Runtime not initialized");
    }
    const response = await this.sendRequest({
      id: randomUUID(),
      method: "setSessionMode",
      params: input,
    });
    if (!response.ok) {
      throw new Error(
        typeof response.error === "string"
          ? response.error
          : response.error.detail,
      );
    }
    return response.result.sessionControls as SessionControlsState;
  }

  async recordImageTurn(
    input: RecordImageTurnInput,
  ): Promise<RecordImageTurnResult> {
    if (!this.child) {
      return { ok: false, reason: "Runtime not initialized" };
    }
    try {
      const response = await this.sendRequest({
        id: randomUUID(),
        method: "recordImageTurn",
        params: input,
      });
      if (!response.ok) {
        return {
          ok: false,
          reason:
            typeof response.error === "string"
              ? response.error
              : response.error.detail,
        };
      }
      return { ok: true, sessionFile: response.result.sessionFile ?? null };
    } catch (error) {
      return {
        ok: false,
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async setSessionGoal(
    input: SetSessionGoalInput,
  ): Promise<SessionControlsState> {
    if (!this.child) {
      throw new Error("Runtime not initialized");
    }
    const response = await this.sendRequest({
      id: randomUUID(),
      method: "setSessionGoal",
      params: input,
    });
    if (!response.ok) {
      throw new Error(
        typeof response.error === "string"
          ? response.error
          : response.error.detail,
      );
    }
    return response.result.sessionControls as SessionControlsState;
  }

  async setSessionLoop(
    input: SetSessionLoopInput,
  ): Promise<SessionControlsState> {
    if (!this.child) {
      throw new Error("Runtime not initialized");
    }
    const response = await this.sendRequest({
      id: randomUUID(),
      method: "setSessionLoop",
      params: input,
    });
    if (!response.ok) {
      throw new Error(
        typeof response.error === "string"
          ? response.error
          : response.error.detail,
      );
    }
    return response.result.sessionControls as SessionControlsState;
  }

  async setApprovalPolicy(
    input: SetApprovalPolicyInput,
  ): Promise<SessionControlsState> {
    if (!this.child) {
      throw new Error("Runtime not initialized");
    }
    const response = await this.sendRequest({
      id: randomUUID(),
      method: "setApprovalPolicy",
      params: input,
    });
    if (!response.ok) {
      throw new Error(
        typeof response.error === "string"
          ? response.error
          : response.error.detail,
      );
    }
    return response.result.sessionControls as SessionControlsState;
  }

  async abortCurrentTurn(): Promise<void> {
    if (!this.child) {
      throw new Error("Runtime not initialized");
    }
    const response = await this.sendRequest({
      id: randomUUID(),
      method: "abortCurrentTurn",
      params: {},
    });
    if (!response.ok) {
      throw new Error(
        typeof response.error === "string"
          ? response.error
          : response.error.detail,
      );
    }
  }

  async reloadPlugins(): Promise<{ ok: true } | { ok: false; reason: string }> {
    if (!this.child) {
      return { ok: false, reason: "Runtime not initialized" };
    }
    const response = await this.sendRequest({
      id: randomUUID(),
      method: "reloadPlugins",
      params: {},
    });
    if (!response.ok) {
      return {
        ok: false,
        reason:
          typeof response.error === "string"
            ? response.error
            : response.error.detail,
      };
    }
    return { ok: true };
  }

  async authorizeMcpServer(
    input: { serverName: string },
  ): Promise<{ ok: true } | { ok: false; reason: string }> {
    if (!this.child) {
      return { ok: false, reason: "Runtime not initialized" };
    }
    const response = await this.sendRequest({
      id: randomUUID(),
      method: "authorizeMcpServer",
      params: { serverName: input.serverName },
    });
    if (!response.ok) {
      return {
        ok: false,
        reason:
          typeof response.error === "string" ? response.error : response.error.detail,
      };
    }
    return { ok: true };
  }

  async getMcpAuthStates(serverNames: string[]): Promise<GetMcpAuthStatesResult> {
    if (!this.child) {
      return { ok: false, reason: "Runtime not initialized" };
    }
    const response = await this.sendRequest({
      id: randomUUID(),
      method: "getMcpAuthStates",
      params: { serverNames },
    });
    if (!response.ok) {
      return {
        ok: false,
        reason: typeof response.error === "string" ? response.error : response.error.detail,
      };
    }
    return { ok: true, states: response.result.states };
  }

  async authorizeProviderOAuth(
    input: AuthorizeProviderOAuthInput,
  ): Promise<AuthorizeProviderOAuthResult> {
    if (!this.child) {
      return { ok: false, reason: "Runtime not initialized" };
    }
    const response = await this.sendRequest({
      id: randomUUID(),
      method: "authorizeProviderOAuth",
      params: { provider: input.provider },
    });
    if (!response.ok) {
      return {
        ok: false,
        reason:
          typeof response.error === "string" ? response.error : response.error.detail,
      };
    }
    return { ok: true };
  }

  async compressContext(): Promise<{ ok: true } | { ok: false; reason: string }> {
    if (!this.child) {
      return { ok: false, reason: "Runtime not initialized" };
    }
    try {
      const response = await this.sendRequest({
        id: randomUUID(),
        method: "contextCompression:compress",
        params: {},
      });
      if (!response.ok) {
        return {
          ok: false,
          reason:
            typeof response.error === "string" ? response.error : response.error.detail,
        };
      }
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async followUpSubagent(input: {
    subagentId: string;
    message: string;
    parentToolCallId?: string;
  }): Promise<{ ok: true } | { ok: false; reason: string }> {
    if (!this.child) {
      return { ok: false, reason: "Runtime not initialized" };
    }
    try {
      const response = await this.sendRequest({
        id: randomUUID(),
        method: "followUpSubagent",
        params: {
          agentId: this.status.currentAgentId,
          subagentId: input.subagentId,
          message: input.message,
          parentToolCallId: input.parentToolCallId ?? null,
        },
      });
      if (!response.ok) {
        return {
          ok: false,
          reason:
            typeof response.error === "string"
              ? response.error
              : response.error.detail ?? response.error.reason,
        };
      }
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async updateContextCompressionConfig(
    config: ContextCompressionConfig,
  ): Promise<{ ok: true } | { ok: false; reason: string }> {
    if (!this.child) {
      return { ok: false, reason: "Runtime not initialized" };
    }
    const response = await this.sendRequest({
      id: randomUUID(),
      method: "contextCompression:setConfig",
      params: { config },
    });
    if (!response.ok) {
      return {
        ok: false,
        reason:
          typeof response.error === "string" ? response.error : response.error.detail,
      };
    }
    return { ok: true };
  }

  async summarizeSession(input: {
    messages: SessionTranscriptMessage[];
    focus?: string | null;
  }): Promise<{ ok: true; summary: string } | { ok: false; reason: string }> {
    if (!this.child) {
      return { ok: false, reason: "Runtime not initialized" };
    }
    const response = await this.sendRequest({
      id: randomUUID(),
      method: "summarizeSession",
      params: {
        messages: input.messages,
        focus: input.focus ?? null,
      },
    });
    if (!response.ok) {
      return {
        ok: false,
        reason:
          typeof response.error === "string" ? response.error : response.error.detail,
      };
    }
    return { ok: true, summary: response.result.summary ?? "" };
  }

  async injectContext(input: {
    content: string;
    source: string;
    sessionFile: string;
    focus?: string | null;
    injectedAt: number;
  }): Promise<{ ok: true } | { ok: false; reason: string }> {
    if (!this.child) {
      return { ok: false, reason: "Runtime not initialized" };
    }
    const response = await this.sendRequest({
      id: randomUUID(),
      method: "injectContext",
      params: {
        content: input.content,
        source: input.source,
        sessionFile: input.sessionFile,
        focus: input.focus ?? null,
        injectedAt: input.injectedAt,
      },
    });
    if (!response.ok) {
      return {
        ok: false,
        reason:
          typeof response.error === "string" ? response.error : response.error.detail,
      };
    }
    return { ok: true };
  }

  static resolveResourcesPath(): string {
    return app.isPackaged
      ? process.resourcesPath
      : join(process.cwd(), "build");
  }

  static buildBootstrapProjectRequest(
    input: {
      projectId: string;
      projectPath: string;
      restoreSessionFile?: string | null;
      forceNewSession?: boolean;
      composerApprovalPolicy?: "approval" | "yolo";
      builtinSkillToggles?: BuiltinSkillToggles;
      workspaceMode?: SessionWorkspaceMode;
      workspaceCwd?: string;
    },
    runtimeConfig: ResolvedGlobalRuntimeConfig,
    externalSkillProviders?: ExternalSkillProviderToggles,
  ): SidecarRequest {
    return {
      id: randomUUID(),
      method: "bootstrapProject",
      params: {
        projectId: input.projectId,
        projectPath: input.projectPath,
        restoreSessionFile: input.restoreSessionFile ?? null,
        forceNewSession: input.forceNewSession === true,
        approvalPolicy: input.composerApprovalPolicy,
        workspaceMode: input.workspaceMode ?? "shared-write",
        workspaceCwd: input.workspaceCwd ?? input.projectPath,
        runtimeConfig,
        ...(externalSkillProviders !== undefined ? { externalSkillProviders } : {}),
        ...(input.builtinSkillToggles !== undefined
          ? { builtinSkillToggles: input.builtinSkillToggles }
          : {}),
      },
    };
  }

  static parseSidecarMessage(raw: string): SidecarResponse | SidecarEventMessage {
    return JSON.parse(raw) as SidecarResponse | SidecarEventMessage;
  }

  private async sendRequest(request: SidecarRequest): Promise<SidecarResponse> {
    if (!this.child) {
      throw new Error("Runtime process is not available");
    }

    return await new Promise<SidecarResponse>((resolve, reject) => {
      const timeoutMs = this.getRequestTimeoutMs(request.method);
      const timer = setTimeout(() => {
        if (this.pendingRequests.has(request.id)) {
          this.pendingRequests.delete(request.id);
          reject(new Error(`sidecar request timed out: ${request.method} (${request.id})`));
        }
      }, timeoutMs);
      this.pendingRequests.set(request.id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      this.child?.stdin.write(`${JSON.stringify(request)}\n`);
    });
  }

  private getRequestTimeoutMs(method: SidecarRequest["method"]): number {
    return this.options.requestTimeoutMsByMethod?.[method]
      ?? DEFAULT_REQUEST_TIMEOUT_MS_BY_METHOD[method];
  }

  private handleSidecarLine(line: string): void {
    if (!line.trim()) {
      return;
    }

    let message: SidecarResponse | SidecarEventMessage;
    try {
      message = AgentRuntimeAdapter.parseSidecarMessage(line);
    } catch (err) {
      console.error("[adapter.handleSidecarLine] failed to parse sidecar message:", err, "raw:", line.slice(0, 200));
      return;
    }

    if (message.kind === "response") {
      const pending = this.pendingRequests.get(message.id);
      if (!pending) {
        return;
      }

      this.pendingRequests.delete(message.id);
      pending.resolve(message);
      return;
    }

    this.emit(this.applyRuntimeEnvelope(message.payload));
  }

  private applyRuntimeEnvelope(envelope: RawSidecarEventPayload): RuntimeEventEnvelope {
    const envelopeWithIdentity: RuntimeEventEnvelope = {
      ...envelope,
      handle: "", // 占位，T4 forwarder 会用 registry 分配的真实 handle 覆盖
      runtimeInstanceId: this.runtimeInstanceId ?? "",
      generation: this.generation,
      eventSeq: -1, // 占位，T4 forwarder 会用 entry.eventSeqCounter++ 覆盖
    };

    this.status = {
      ...this.status,
      projectId: envelopeWithIdentity.projectId,
      currentAgentId: envelopeWithIdentity.agentId,
      currentSessionId: envelopeWithIdentity.sessionId,
    };

    if (envelopeWithIdentity.event.type === "status") {
      const runtimeState = envelopeWithIdentity.event.runtimeState;
      this.status = {
        ...this.status,
        runtimeState,
        appPhase: getAppPhaseForRuntimeState(runtimeState),
        lastError: runtimeState === "error" ? envelopeWithIdentity.event.detail ?? null : null,
        pendingApproval: runtimeState === "awaiting-approval" ? this.status.pendingApproval : null,
        retryAttempt: envelopeWithIdentity.event.retryAttempt ?? null,
        retryMaxAttempts: envelopeWithIdentity.event.retryMaxAttempts ?? null,
        ...(envelopeWithIdentity.sessionControls ? { sessionControls: envelopeWithIdentity.sessionControls } : {}),
      };
    }

    let emitEnvelope = envelopeWithIdentity;
    if (envelopeWithIdentity.event.type === "approval-requested") {
      const classification = classifyApprovalRequest({
        toolName: envelopeWithIdentity.event.request.toolName,
        rawInput: envelopeWithIdentity.event.request.rawInput,
      });
      const enrichedRequest = {
        ...envelopeWithIdentity.event.request,
        commandClass: classification.commandClass,
        ruleKey: classification.ruleKey,
      };
      this.status = {
        ...this.status,
        appPhase: "awaiting-approval",
        pendingApproval: enrichedRequest,
      };
      emitEnvelope = {
        ...envelopeWithIdentity,
        event: {
          ...envelopeWithIdentity.event,
          request: enrichedRequest,
        },
      };
    }

    if (envelopeWithIdentity.event.type === "session-opened") {
      this.status = {
        ...this.status,
        currentSessionId: envelopeWithIdentity.event.sessionId,
        lastSessionFile: envelopeWithIdentity.event.sessionFile ?? null,
        modelOverrides: envelopeWithIdentity.event.modelOverrides ?? this.status.modelOverrides,
      };
    }

    this.emitStatusChange();
    return emitEnvelope;
  }

  private emit(event: RuntimeEventEnvelope): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  private rejectAllPending(reason: Error): void {
    for (const { reject } of this.pendingRequests.values()) {
      reject(reason);
    }
    this.pendingRequests.clear();
  }

  private emitError(message: string): void {
    console.error(`[adapter.emitError] ${message}`);
    const envelope: RuntimeEventEnvelope = {
      handle: "",
      runtimeInstanceId: this.runtimeInstanceId ?? "",
      generation: this.generation,
      eventSeq: -1,
      projectId: this.status.projectId ?? "uninitialized",
      agentId: this.status.currentAgentId,
      sessionId: this.status.currentSessionId,
      event: {
        type: "status",
        runtimeState: "error",
        detail: message,
      },
    };
    this.status = {
      ...this.status,
      runtimeState: "error",
      appPhase: "runtime-error",
      lastError: message,
    };
    this.emitStatusChange();
    this.emit(envelope);
    this.pendingRequests.forEach(({ reject }) => reject(new Error(message)));
    this.pendingRequests.clear();
  }

  private getSidecarEntryPath(): string {
    const candidates = [
      fileURLToPath(new URL("./sidecar/index.js", import.meta.url)),
      fileURLToPath(new URL("../sidecar/index.js", import.meta.url)),
      fileURLToPath(new URL("../../sidecar/index.js", import.meta.url)),
    ];

    for (const candidate of candidates) {
      if (existsSync(candidate)) {
        return resolveBundledSidecarPath(candidate);
      }
    }

    return resolveBundledSidecarPath(candidates[0]);
  }
}
