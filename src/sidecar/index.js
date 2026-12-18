import "./gemini-auth-fix.js"; // must run before any SDK import: strips Bearer on Gemini requests
import {
  setOpencodeGoBaseUrls,
  setOpencodeGoSessionId,
} from "./opencode-session-header.js";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { createInterface } from "node:readline";
import os from "node:os";
import path from "node:path";
import "./codewave-provider.js"; // side effect: registers codewave MCP + skill providers
import { setBuiltinSkillToggles } from "./codewave-builtin-provider.js";
import {
  clearPluginRootsAndCaches,
  preloadPluginRoots,
} from "@oh-my-pi/pi-coding-agent/discovery/helpers";
import {
  injectOmpExtensionCliRoots,
  clearOmpExtensionCliRoots,
} from "@oh-my-pi/pi-coding-agent/discovery/omp-extension-roots";
import {
  AgentRegistry,
  createAgentSession,
  discoverAuthStorage,
  ModelRegistry,
  SessionManager,
  Settings,
  USER_INTERRUPT_LABEL,
  runSubagentFollowUpTurn,
} from "@oh-my-pi/pi-coding-agent";
import { ArtifactManager } from "@oh-my-pi/pi-coding-agent/session/artifacts";
import {
  SKILL_GATE_EVENT_CHANNEL,
  SKILL_GATE_MODE_EVENT,
  SKILL_GATE_REARM_EVENT,
} from "./skill-gate-extension.ts";
import { SUBAGENT_CONCURRENCY_EVENT } from "./subagent-concurrency-extension.ts";
import { normalizeMaxParallelSubagents } from "../shared/types/provider";
import { runMcpServerAuth, getMcpAuthStates } from "./mcp-auth.js";
import { runProviderOAuthAuthorization } from "./provider-auth.js";
import { resolveProjectPlansDir, resolveActivePlanFilePath } from "./plan-paths.ts";
import {
  isBackgroundTaskResult,
  mapAssistantMessageEvent,
} from "./event-mapping";
import {
  applySidecarApprovalAllowListFromSession,
  applySidecarApprovalSettings,
} from "./approval-settings";
import {
  buildModelLookup,
  buildProviderRegistration,
  getActiveRuntimeModel,
  resolveConfiguredModelRef,
  toRuntimeModelSelector,
} from "./runtime-model-directory";
import { expandRoleAssignments } from "./role-routing";
import { setBrowserAgentRuntime } from "./browser-agent-env.js";
import { applyCompactionModel } from "./compaction-model.js";
import { resolvePlanCompactionOptions, reinstatePlanModeContextAfterCompaction } from "./plan-mode-compaction";
import { continueAfterOutputLimit, findOutputLimitedStop } from "./output-limit-recovery";
import { buildComposerCatalog } from "./composer-catalog";
import { createSessionControlsController } from "./session-controls";
import {
  createSidecarSettings,
} from "./delegation-defaults.js";
import { TaskCallStack } from "./task-call-stack.ts";
import { sendSessionPrompt } from "./send-prompt.js";
import { readProjectDecisionMemory } from "./project-memory-steer.js";
import { getPromptOverrides } from "./prompt-overrides.js";
import {
  createRequestDispatcher,
  injectSessionContext,
  summarizeSessionTranscript,
} from "./session-context.ts";
import { rewritePermissionCancelResult } from "./permission-cancel-reasons.ts";
import {
  createEmptySessionModelOverrides,
  readSessionModelOverrides,
  writeSessionModelOverrides,
} from "./session-model-overrides.js";
import {
  createTurnTimingTracker,
  resolveTurnEndReason,
  TURN_TIMING_ENTRY,
} from "./turn-timing.js";

const DEFAULT_AGENT_ID = "default";

const COMPRESSION_ABORT_REASON = "context-compression";
const ABORT_SETTLE_TIMEOUT_MS = 5000;
const turnTiming = createTurnTimingTracker();

function appendTurnTimingEntry(session, record) {
  try {
    session.sessionManager.appendCustomEntry(TURN_TIMING_ENTRY, record);
  } catch (e) {
    process.stderr.write(
      `[sidecar] turn timing entry failed: ${e instanceof Error ? e.message : String(e)}\n`,
    );
  }
}

// Code Wave 的 marketplace 把插件装到 ~/.omp/plugins/，但 SDK 的 omp-plugins
// provider 默认只扫 ~/.omp/plugins/node_modules/（npm/link 安装）和 CLI
// `--extension` 注入的 root，不扫 marketplace 装的 installPath。这里读
// ~/.omp/plugins/installed_plugins.json，把每个 enabled 插件的 installPath
// 通过 SDK 官方注入 API `injectOmpExtensionCliRoots` 喂给 omp-plugins
// provider，让它们的 skill 走 omp-plugins:user 来源，跟其他 CLI 的目录
// （~/.agents/、~/.claude/、~/.codex/ 等）解耦。
function readOmpMarketplacePluginDirs(home) {
  const registryPath = path.join(home, ".omp", "plugins", "installed_plugins.json");
  if (!existsSync(registryPath)) return [];
  try {
    const raw = readFileSync(registryPath, "utf8");
    const parsed = JSON.parse(raw);
    const plugins = parsed?.plugins;
    if (!plugins || typeof plugins !== "object" || Array.isArray(plugins)) {
      return [];
    }
    const dirs = [];
    for (const entries of Object.values(plugins)) {
      if (!Array.isArray(entries)) continue;
      for (const entry of entries) {
        if (entry && entry.enabled === false) continue;
        const installPath = entry?.installPath;
        if (typeof installPath === "string" && installPath.trim()) {
          dirs.push(installPath);
        }
      }
    }
    return dirs;
  } catch (error) {
    process.stderr.write(
      `[sidecar] read omp installed_plugins.json failed: ${
        error instanceof Error ? error.message : String(error)
      }\n`,
    );
    return [];
  }
}

function injectMarketplacePluginRoots(home, cwd) {
  try {
    const dirs = readOmpMarketplacePluginDirs(home);
    if (dirs.length === 0) return;
    injectOmpExtensionCliRoots(dirs, home, cwd);
  } catch (error) {
    process.stderr.write(
      `[sidecar] injectOmpExtensionCliRoots failed: ${
        error instanceof Error ? error.message : String(error)
      }\n`,
    );
  }
}

const RUNTIME_INSTANCE_ID = randomUUID();
process.stderr.write(`[sidecar] runtimeInstanceId=${RUNTIME_INSTANCE_ID}\n`);
const state = {
  projectId: null,
  projectPath: null,
  authStorage: null,
  modelRegistry: null,
  runtimeConfig: null,
  workspaceMode: "shared-write",
  workspaceCwd: null,
  pendingApprovalRequests: new Map(),
  agents: new Map(),
  sessionControls: {
    primaryMode: "build",
    goal: { enabled: false, objective: null },
    loop: { enabled: false, prompt: null, limitLabel: null },
    approvalPolicy: "approval",
    activePlanFilePath: null,
  },
  activeCompressionBoundaryId: null,
  isCompressing: false,
  outputLimitContinuationUsed: false,
  contextUsage: { usedTokens: 0, totalTokens: 0 },
  contextCompressionConfig: { autoThreshold: 0.8 },
  sessionStartedAt: 0,
  sessionModelOverrides: createEmptySessionModelOverrides(),
};

// subagentId → 该子代理当前压缩边界的事件 ID(auto_compaction_start 配对 end 用)
const subagentCompressionBoundaries = new Map();

const READ_ONLY_BASH_PREFIXES = [
  "cat ",
  "find ",
  "git diff",
  "git show",
  "git status",
  "head ",
  "ls",
  "pwd",
  "rg ",
  "sed -n",
  "tail ",
  "wc ",
];

/**
 * 判定一个工具调用是否是 write 类（需要获取 main 层 write lock）。
 * 与 src/main/runtime/permission-classifier.ts 的分类逻辑等价（sidecar JS 版）。
 */
function classifyCommandClass(toolName, rawInput) {
  if (toolName === "bash") {
    const command =
      rawInput && typeof rawInput === "object" && typeof rawInput.command === "string"
        ? rawInput.command.trim()
        : "";
    return READ_ONLY_BASH_PREFIXES.some((prefix) => command.startsWith(prefix))
      ? "read-shell"
      : "write-shell";
  }
  if (toolName === "edit" || toolName === "move" || toolName === "delete") {
    return "patch-apply";
  }
  return "tool-call";
}

function isWriteCommandClass(commandClass) {
  return (
    commandClass === "write-shell" ||
    commandClass === "patch-apply" ||
    commandClass === "tool-call"
  );
}

function isWriteTool(toolName, rawInput) {
  return isWriteCommandClass(classifyCommandClass(toolName, rawInput));
}

/**
 * L2 write lock：requestId -> { resolve, reject, toolCallId }。
 * 工具执行前 emit write-lock-requested，等 main 回 resolveWriteLock 才 resolve。
 */
const writeLockPending = new Map();

/**
 * 当前 sidecar 持有的 write lock token（null = 未持锁）。
 * 同一 sidecar 同时只持有一个 write lock（sidecar 串行执行工具）。
 */
let activeWriteLockToken = null;
const toolCallWriteLockTokens = new Map();
/**
 * toolCallId -> 取消原因字符串。权限请求因 turn 中止或 write lock 失败被取消时记录，
 * tool_execution_end 映射时用来把误导性的 "Permission request cancelled" 改写为真实原因。
 */
const permissionCancelReasons = new Map(); // toolCallId -> reason string
const mcpConnectionFailures = new Map(); // serverName -> 最近一次连接失败文本

/**
 * 向 main 请求 write lock。返回 Promise<token>；main 拒绝时 reject。
 * 调用者负责把 token 保存在工具调用的局部作用域，执行完后调 releaseWriteLock。
 */
function requestWriteLock(toolCallId, toolName, rawInput) {
  const commandClass = classifyCommandClass(toolName, rawInput);
  if (!isWriteCommandClass(commandClass)) {
    return Promise.resolve(null);
  }

  if (state.workspaceMode === "read-only") {
    return Promise.reject(new Error("Write operations are not available in read-only workspace mode"));
  }
  const requestId = randomUUID();
  return new Promise((resolve, reject) => {
    writeLockPending.set(requestId, { resolve, reject, toolCallId });
    emitEvent({
      projectId: state.projectId,
      agentId: DEFAULT_AGENT_ID,
      sessionId: state.agents.get(DEFAULT_AGENT_ID)?.sessionId ?? null,
      event: {
        type: "write-lock-requested",
        requestId,
        toolCallId,
        commandClass,
      },
    });
  });
}

/**
 * 工具执行完后释放锁。向 main emit write-lock-released。
 */
function releaseWriteLock(token) {
  if (!token) return;
  if (activeWriteLockToken === token) {
    activeWriteLockToken = null;
  }
  emitEvent({
    projectId: state.projectId,
    agentId: DEFAULT_AGENT_ID,
    sessionId: state.agents.get(DEFAULT_AGENT_ID)?.sessionId ?? null,
    event: { type: "write-lock-released", token },
  });
}

function rejectPendingWriteLocks(error) {
  for (const [requestId, pending] of writeLockPending) {
    // 通知 main 撤回该 waiter；已授予的则作为僵尸 owner 释放，
    // 否则 owner 释放时锁会被永远授予一个无人认领的死请求。
    emitEvent({
      projectId: state.projectId,
      agentId: DEFAULT_AGENT_ID,
      sessionId: state.agents.get(DEFAULT_AGENT_ID)?.sessionId ?? null,
      event: { type: "write-lock-cancelled", requestId },
    });
    pending.reject(error);
    writeLockPending.delete(requestId);
  }
}

const lineReader = createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

// summarizeSession (an up-to-60s LLM side request) runs in the background so
// it never blocks the serial request queue behind it; abortCurrentTurn runs
// in the priority lane (immediate, acks early, still orders later writes);
// injectContext and all other session writes stay serialized. Background
// requests are aborted on shutdown/fatal paths via requestDispatcher.abortAll().
const requestDispatcher = createRequestDispatcher({
  handleQueued: (message) => handleMessage(message),
  handleBackground: async (message, signal) => {
    const summary = await summarizeSessionTranscript(
      {
        runtimeConfig: state.runtimeConfig,
        modelRegistry: state.modelRegistry,
        sessionId: state.agents.get(DEFAULT_AGENT_ID)?.sessionId ?? undefined,
        signal,
      },
      {
        messages: message.params?.messages,
        focus: message.params?.focus ?? null,
      },
    );
    return { summary };
  },
  handlePriority: (message) => handleMessage(message),
  respond,
  respondError,
  logError: (error) => {
    process.stderr.write(`[sidecar] request parse error: ${formatError(error)}\n`);
  },
});

// 主进程消亡（stdio 管道 EOF）时自毁。先等在途请求完成，让响应刷出
// stdout 后再退出（避免 exit 截断管道缓冲）；grace 上限防止 sidecar
// parked 在永不返回的 permission 上时永久滞留。gracefulShutdown 会
// dispose 全部 agent session（关闭 MCP 子进程）后 exit，避免 bun+node
// 进程树残留。
const STDIN_EOF_SHUTDOWN_GRACE_MS = 10_000;
lineReader.on("close", () => {
  const grace = new Promise((resolve) => {
    const timer = setTimeout(resolve, STDIN_EOF_SHUTDOWN_GRACE_MS);
    timer.unref();
  });
  void Promise.race([requestDispatcher.whenIdle(), grace]).then(() =>
    gracefulShutdown(),
  );
});

let isShuttingDown = false;
async function gracefulShutdown() {
  if (isShuttingDown) return;
  isShuttingDown = true;
  requestDispatcher.abortAll();
  rejectPendingWriteLocks(new Error("Runtime shutting down"));
  if (activeWriteLockToken) {
    releaseWriteLock(activeWriteLockToken);
    activeWriteLockToken = null;
  }
  for (const token of toolCallWriteLockTokens.values()) {
    releaseWriteLock(token);
  }
  toolCallWriteLockTokens.clear();
  try {
    const agents = [...state.agents.values()];
    if (agents.length > 0) {
      process.stderr.write(
        `[sidecar] graceful shutdown: disposing ${agents.length} agent session(s)\n`,
      );
    }
    const disposeAll = Promise.allSettled(
      agents.map((agent) =>
        agent.session ? agent.session.dispose() : Promise.resolve(),
      ),
    );
    await Promise.race([
      disposeAll,
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ]);
  } catch (error) {
    process.stderr.write(
      `[sidecar] graceful shutdown error: ${
        error instanceof Error ? error.message : String(error)
      }\n`,
    );
  }
  process.exit(0);
}

process.on("SIGTERM", () => {
  void gracefulShutdown();
});
process.on("SIGHUP", () => {
  void gracefulShutdown();
});

process.on("uncaughtException", (err) => {
  requestDispatcher.abortAll();
  try {
    emitEvent({
      projectId: state.projectId,
      agentId: DEFAULT_AGENT_ID,
      sessionId: null,
      event: {
        type: "status",
        runtimeState: "error",
        detail: `Sidecar crashed: ${err.message}`,
      },
    });
  } catch {
    // emitEvent itself may fail if stdout is broken
  }
  process.stderr.write(`[sidecar FATAL] ${err.stack}\n`);
  process.exit(1);
});

process.on("unhandledRejection", (reason) => {
  const detail = reason instanceof Error ? reason.message : String(reason);
  process.stderr.write(`[sidecar UNHANDLED REJECTION] ${detail}\n`);
  try {
    emitEvent({
      projectId: state.projectId,
      agentId: DEFAULT_AGENT_ID,
      sessionId: null,
      event: {
        type: "status",
        runtimeState: "error",
        detail: `Sidecar unhandled rejection: ${detail}`,
      },
    });
  } catch {
    // emitEvent may fail
  }
});
const taskCallStack = new TaskCallStack();

lineReader.on("line", (line) => {
  requestDispatcher.dispatch(line);
});

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(label)), ms),
    ),
  ]);
}
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}


function isTransientError(error) {
  if (!error) return false;
  const msg = typeof error === "string" ? error : error.message || "";
  const code = error.code || "";
  const permanent = /401|403|auth|unauthorized|invalid.?api.?key|not.?found|bad.?request|validation/i;
  if (permanent.test(msg) || permanent.test(code)) return false;
  const transient = /network|timeout|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EPIPE|5\d\d|rate.?limit|too.?many.?requests|service.?unavailable|temporary|server.?error/i;
  return transient.test(msg) || transient.test(code);
}

/**
 * 校验被恢复会话的 cwd 是否仍属于目标项目。
 * SDK 的 setSessionFile 在会话文件 header 带 cwd 时会把管理器的 cwd 劫持为
 * 该历史值（跨项目恢复会话文件时），导致"打开项目B实际工作在项目A"。
 * 在 open 之后立即断言，mismatch 则抛出带 code 的错误，由 bootstrapProject
 * 外层 catch 映射为 restore-failed 拒绝恢复。
 */
function assertRestoredSessionBelongsToProject(sessionManager, expectedCwd) {
	const restoredCwd = path.resolve(sessionManager.getCwd());
	const projectCwd = path.resolve(expectedCwd);
	if (restoredCwd !== projectCwd) {
		throw Object.assign(
			new Error(`session cwd mismatch: restored session belongs to ${restoredCwd} (expected ${projectCwd})`),
			{ code: "restore-cwd-mismatch" },
		);
	}
}
async function handleMessage(message) {
  if (message.method === "bootstrapProject") {
    try {
      const projectPath = message.params.projectPath;
    const runtimeConfig = message.params.runtimeConfig;
    const projectId = message.params.projectId || `project-${randomUUID().slice(0, 8)}`;
    const restoreSessionFile = message.params.restoreSessionFile ?? null;
    const forceNewSession = message.params.forceNewSession === true;
    const approvalPolicy = message.params.approvalPolicy ?? "approval";
    state.workspaceMode = message.params.workspaceMode ?? "shared-write";
    state.workspaceCwd = message.params.workspaceCwd ?? projectPath;

    if (restoreSessionFile && !existsSync(restoreSessionFile)) {
      throw Object.assign(new Error(`Restore session file not found: ${restoreSessionFile}`), {
        code: "ENOENT",
      });
    }

    try {
      injectMarketplacePluginRoots(os.homedir(), projectPath);
      await preloadPluginRoots(os.homedir(), projectPath);
    } catch (error) {
      process.stderr.write(
        `[sidecar] bootstrapProject: preloadPluginRoots failed: ${
          error instanceof Error ? error.message : String(error)
        }\n`,
      );
    }

    process.stderr.write("[sidecar] bootstrapProject: discovering auth storage\n");
    const authStorage = await discoverAuthStorage();
    process.stderr.write("[sidecar] bootstrapProject: auth storage ready\n");

    const modelRegistry = new ModelRegistry(authStorage);

    // OAuth 供应商（openai-codex）的凭据由 SDK AuthStorage 持久化，不向
    // runtime API key 注入任何东西。
    for (const provider of runtimeConfig.providers) {
      if (provider.auth === "oauth" || provider.type === "openai-codex") {
        continue;
      }
      authStorage.setRuntimeApiKey(provider.type, provider.apiKey);
    }

    // openai-codex 用已授权 OAuth 凭据强制在线发现 ChatGPT Codex 模型，这样
    // 下面克隆 catalog model 时能拿到订阅账号实际可用的模型。SDK 17.2.7 的
    // refresh(strategy) 不接受 provider 集合；refreshProvider(providerId,
    // strategy) 是 refresh("online", new Set(["openai-codex"])) 的作用域等价
    // 实现（只强制刷新目标 provider，不会像 refresh("online") 那样挂住其他
    // 不可达的内置端点）。
    const oauthProviders = runtimeConfig.providers.filter(
      (provider) => provider.auth === "oauth" || provider.type === "openai-codex",
    );
    if (oauthProviders.length > 0) {
      process.stderr.write("[sidecar] bootstrapProject: discovering openai-codex OAuth models\n");
      await withTimeout(
        modelRegistry.refreshProvider("openai-codex", "online"),
        45_000,
        "openai-codex model discovery timed out",
      );
    }

    // Skip the first refresh – it operates on built-in provider catalogs that
    // are immediately overridden by the custom registration below. The SDK
    // refresh may make network requests without timeouts, which can hang the
    // entire bootstrap if any built-in endpoint is unreachable.
    process.stderr.write("[sidecar] bootstrapProject: registering providers\n");
    const opencodeSessionBaseUrls = [];
    for (const provider of runtimeConfig.providers) {
      // OAuth 供应商不注入 runtime API key；凭据在 SDK AuthStorage。
      if (!(provider.auth === "oauth" || provider.type === "openai-codex")) {
        authStorage.setRuntimeApiKey(provider.runtimeProviderKey, provider.apiKey);
      }
      try {
        const registration = buildProviderRegistration(provider, modelRegistry);
        modelRegistry.registerProvider(provider.runtimeProviderKey, registration);
        for (const model of registration.models ?? []) {
          if (
            model?.compat?.promptCacheSessionHeader === "x-opencode-session" &&
            typeof model.baseUrl === "string" &&
            model.baseUrl.trim()
          ) {
            opencodeSessionBaseUrls.push(model.baseUrl);
          }
        }
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        const isActive = provider.id === runtimeConfig.activeModelRef?.providerId;
        process.stderr.write(
          `[sidecar] bootstrapProject: registerProvider ${provider.runtimeProviderKey} failed: ${detail}\n`,
        );
        if (isActive) {
          throw error;
        }
      }
    }
    setOpencodeGoBaseUrls(opencodeSessionBaseUrls);

    // Offline strategy: every provider has just been registered explicitly
    // via registerProvider, so we only need bundled catalog data for
    // buildProviderRegistration's `find(provider.type, ...)` lookups. The
    // SDK's default `online-if-uncached` strategy would try to discover
    // models from each provider's remote endpoint, which hangs against
    // custom-baseUrl providers (e.g. 火山) when the endpoint is slow or
    // unreachable.
    process.stderr.write("[sidecar] bootstrapProject: refreshing model registry\n");
    await withTimeout(
      modelRegistry.refresh("offline"),
      45_000,
      "modelRegistry.refresh timed out",
    );
    process.stderr.write("[sidecar] bootstrapProject: model registry ready\n");

    const activeRuntimeModel = getActiveRuntimeModel(runtimeConfig);
    if (!activeRuntimeModel) {
      respondError(message.id, {
        reason: "provider-bootstrap-failed",
        detail: "activeModelRef could not be resolved",
      });
      return;
    }

    const routingResult = expandRoleAssignments({
      activeModel: toRuntimeModelSelector(activeRuntimeModel),
      routing: runtimeConfig.routing,
      resolveRef: (ref) => {
        const resolved = resolveConfiguredModelRef(buildModelLookup(runtimeConfig.providers), ref);
        return resolved ? toRuntimeModelSelector(resolved) : undefined;
      },
    });
    if (!routingResult.ok) {
      respondError(message.id, {
        reason: "provider-bootstrap-failed",
        detail: routingResult.reason,
      });
      return;
    }

    // Browser-use MCP 模型注入：优先解析 browserUse 路由项；未配置或解析失败
    // 时回退 activeRuntimeModel 的 provider 实例，保证零配置可用（直连工具
    // 仍工作，retry_with_browser_use_agent 依赖该三元组）。凭据仅存 sidecar
    // 进程内存，loadMcp 时经 mergeBrowserAgentEnv 合入 browser-use env。
    const modelLookup = buildModelLookup(runtimeConfig.providers);
    const browserUseResolved = resolveConfiguredModelRef(
      modelLookup,
      runtimeConfig.routing?.assignments?.browserUse ?? null,
    );
    const browserUseRuntime = browserUseResolved ?? activeRuntimeModel;
    setBrowserAgentRuntime({
      ...(browserUseRuntime.provider.apiKey
        ? { apiKey: browserUseRuntime.provider.apiKey }
        : {}),
      ...(browserUseRuntime.provider.baseUrl
        ? { baseUrl: browserUseRuntime.provider.baseUrl }
        : {}),
      model: browserUseRuntime.model.modelName,
    });

    state.sessionControls.approvalPolicy = approvalPolicy;

    setBuiltinSkillToggles(message.params.builtinSkillToggles ?? {});

    // Initialize the global Settings singleton so SDK code paths (e.g.
    // auto-generated-guard.ts) that reference the global `settings` proxy
    // do not throw "Settings not initialized". Code Wave uses
    // Settings.isolated() everywhere else — this only seeds the global.
    await Settings.init({ inMemory: true });

    const settings = createSidecarSettings({
      approvalPolicy: state.sessionControls.approvalPolicy,
      roles: routingResult.roles,
      externalSkillProviders: message.params.externalSkillProviders,
      mainAgentOrchestrator: runtimeConfig.mainAgentOrchestrator,
      maxParallelSubagents: runtimeConfig.maxParallelSubagents,
      agentModelOverrides: routingResult.agentModelOverrides,
      autoThreshold: runtimeConfig.contextCompression?.autoThreshold ?? 0.8,
      appendOnlyContext: runtimeConfig.contextCompression?.appendOnlyContext,
      projectMemory: runtimeConfig.projectMemory ?? { enabled: true },
    });

    state.projectId = projectId;
    state.projectPath = projectPath;
    state.authStorage = authStorage;
    state.modelRegistry = modelRegistry;
    state.runtimeConfig = runtimeConfig;
    state.agents.set(DEFAULT_AGENT_ID, {
      agentId: DEFAULT_AGENT_ID,
      session: null,
      sessionPromise: null,
      mcpManager: null,
      sessionId: null,
      sessionFile: null,
      restoreSessionFile,
      forceNewSession,
      settings,
    });
    state.contextCompressionConfig = runtimeConfig.contextCompression ?? { autoThreshold: 0.8 };

    if (message.params.restoreSessionFile && !forceNewSession) {
      // 恢复路径在 bootstrap 阶段先行探测：会话文件若属于其他项目
      // （header cwd 不同），立即拒绝恢复而不是等到首次发消息才暴露。
      const probe = await SessionManager.open(message.params.restoreSessionFile, undefined, undefined, {
        initialCwd: projectPath,
      });
      assertRestoredSessionBelongsToProject(probe, projectPath);
    }

    if (forceNewSession) {
      try {
        await ensureAgentSession(state.agents.get(DEFAULT_AGENT_ID));
      } catch (error) {
        process.stderr.write(
          `[sidecar] initial new-session creation failed: ${
            error instanceof Error ? error.message : String(error)
          }\n`,
        );
      }
    }

    emitEvent({
      projectId,
      agentId: DEFAULT_AGENT_ID,
      sessionId: null,
      event: {
        type: "status",
        runtimeState: "ready",
      },
    });

    respond(message.id, {
      projectId,
      agentId: DEFAULT_AGENT_ID,
      sessionId: null,
      runtimeState: "ready",
      runtimeInstanceId: RUNTIME_INSTANCE_ID,
      modelOverrides: state.sessionModelOverrides,
    });
      return;
    } catch (error) {
      process.stderr.write(
        `[sidecar] bootstrapProject failed: ${error instanceof Error ? error.message : String(error)}\n`,
      );
      respondError(message.id, {
        reason:
          message.params.restoreSessionFile &&
          (error.code === "ENOENT" || String(error).includes("ENOENT") || error.code === "restore-cwd-mismatch")
            ? "restore-failed"
            : "provider-bootstrap-failed",
        detail: error instanceof Error ? error.message : String(error),
      });
      return;
    }
  }

  if (message.method === "sendPrompt") {
    const agent = state.agents.get(message.params.agentId);
    if (!agent || !state.projectId) {
      respondError(message.id, "Runtime not initialized");
      return;
    }
    if (state.isCompressing) {
      respondError(message.id, "Context compression in progress");
      return;
    }

    state.outputLimitContinuationUsed = false;
    turnTiming.reset();

    // Fire-and-forget: acknowledge immediately, retry on transient failure
    respond(message.id, {});

    const MAX_RETRIES = 5;

    // 失败分支（catch）访问不到 try 内的 readyAgent，用 promptSession 传递。
    let promptSession = null;

    void (async () => {
      for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
        try {
          const readyAgent = await ensureAgentSession(agent);
          const session = readyAgent.session;
          promptSession = session;
          const requestedThinking = message.params.thinkingLevel;
          if (
            requestedThinking &&
            requestedThinking !== session.thinkingLevel
          ) {
            session.setThinkingLevel(requestedThinking, false);
          }
          let projectMemorySteer;
          if (
            !agent.projectMemorySteerSent &&
            state.runtimeConfig?.projectMemory?.enabled !== false
          ) {
            // 置位放在发送之前，同一轮重试不会再插第二条。
            agent.projectMemorySteerSent = true;
            const memoryCwd = state.workspaceCwd || state.projectPath;
            if (memoryCwd) {
              try {
                projectMemorySteer = await readProjectDecisionMemory(memoryCwd);
              } catch (error) {
                process.stderr.write(
                  `[sidecar] project memory steer read failed: ${
                    error instanceof Error ? error.message : String(error)
                  }\n`,
                );
              }
            }
          }
          await sendSessionPrompt({
            session,
            primaryMode: state.sessionControls.primaryMode,
            input: message.params.input,
            images: message.params.images,
            mainAgentOrchestrator: state.runtimeConfig?.mainAgentOrchestrator,
            streamingBehavior: message.params.streamingBehavior,
            projectMemorySteer,
          });
          // Success — SDK emits ready via subscription
          return;
        } catch (error) {
          const errorMessage =
            error instanceof Error ? error.message : String(error);
          if (isTransientError(error) && attempt < MAX_RETRIES) {
            emitEvent({
              projectId: state.projectId,
              agentId: agent.agentId,
              sessionId: agent.sessionId,
              event: {
                type: "status",
                runtimeState: "retrying",
                detail: `Prompt execution failed (attempt ${attempt}/${MAX_RETRIES}): ${errorMessage}`,
                retryAttempt: attempt,
                retryMaxAttempts: MAX_RETRIES,
              },
            });
            await sleep(1000 * attempt);
            continue;
          }
          process.stderr.write(
            `[sidecar] session.prompt failed: ${errorMessage}\n`,
          );
          if (promptSession) {
            const rec = turnTiming.onPromptFailure(Date.now());
            if (rec) appendTurnTimingEntry(promptSession, rec);
          }
          emitEvent({
            projectId: state.projectId,
            agentId: agent.agentId,
            sessionId: agent.sessionId,
            event: {
              type: "status",
              runtimeState: "error",
              detail: `Prompt execution failed: ${errorMessage}`,
            },
          });
          return;
        }
      }
    })();

    return;
  }

  if (message.method === "recordImageTurn") {
    const agent = state.agents.get(DEFAULT_AGENT_ID);
    if (!agent || !state.projectId) {
      respondError(message.id, "Runtime not initialized");
      return;
    }
    try {
      const readyAgent = await ensureAgentSession(agent);
      const session = readyAgent.session;
      session.sessionManager.appendCustomEntry("codewave-image-turn", {
        version: 1,
        prompt: message.params.prompt,
        providerId: message.params.providerId,
        images: message.params.images,
      });
      // image-only 会话没有 assistant message，SDK 惰性建文件会跳过写入；
      // ensureOnDisk 强制落盘（forceFileCreation → 全量原子重写，含上面这条 entry）。
      await session.sessionManager.ensureOnDisk();
      respond(message.id, { sessionFile: readyAgent.sessionFile ?? null });
    } catch (error) {
      respondError(message.id, error instanceof Error ? error.message : String(error));
    }
    return;
  }


  if (message.method === "setActiveModelRef") {
    const agent = state.agents.get(DEFAULT_AGENT_ID);
    if (!agent || !state.runtimeConfig) {
      respondError(message.id, "Runtime not initialized");
      return;
    }

    const readyAgent = await ensureAgentSession(agent);
    const lookup = buildModelLookup(state.runtimeConfig.providers);
    const resolved = resolveConfiguredModelRef(lookup, message.params.activeModelRef);
    if (!resolved) {
      respondError(message.id, "Unable to resolve requested active model");
      return;
    }

    const targetModel = applyCompactionModel(
      state.modelRegistry.find(
        resolved.provider.runtimeProviderKey,
        resolved.model.modelName,
      ),
      agent.settings,
    );
    if (!targetModel) {
      respondError(message.id, "Requested model is not registered in the runtime");
      return;
    }

    // Snapshot for rollback
    const prevBuildOverride = state.sessionModelOverrides.build;
    const switchResult = await readyAgent.session.setModel(targetModel, "default");
    readyAgent.session.setThinkingLevel(resolved.model.defaultThinkingLevel, false);

    // Update in-memory override + merged config
    state.sessionModelOverrides = {
      ...state.sessionModelOverrides,
      build: message.params.activeModelRef,
    };
    state.runtimeConfig = {
      ...state.runtimeConfig,
      activeModelRef: message.params.activeModelRef,
    };

    // Persist to session JSONL
    try {
      writeSessionModelOverrides(readyAgent.session.sessionManager, state.sessionModelOverrides);
    } catch (persistError) {
      // Rollback in-memory state
      state.sessionModelOverrides = {
        ...state.sessionModelOverrides,
        build: prevBuildOverride,
      };
      state.runtimeConfig = {
        ...state.runtimeConfig,
        activeModelRef: prevBuildOverride ?? state.runtimeConfig.activeModelRef,
      };
      // Try to switch back to the previous model
      if (prevBuildOverride) {
        const prevResolved = resolveConfiguredModelRef(lookup, prevBuildOverride);
        if (prevResolved) {
          const prevModel = state.modelRegistry.find(
            prevResolved.provider.runtimeProviderKey,
            prevResolved.model.modelName,
          );
          if (prevModel) {
            await readyAgent.session.setModel(prevModel, "default");
          }
        }
      }
      respondError(message.id, {
        reason: "persist-failed",
        detail: persistError instanceof Error ? persistError.message : String(persistError),
      });
      return;
    }

    respond(message.id, {
      switched: switchResult.switched,
      runtimeState: "ready",
      modelOverrides: state.sessionModelOverrides,
    });
    return;
  }

  if (message.method === "setPlanModelRef") {
    const agent = state.agents.get(DEFAULT_AGENT_ID);
    if (!agent || !state.runtimeConfig) {
      respondError(message.id, "Runtime not initialized");
      return;
    }

    const readyAgent = await ensureAgentSession(agent);
    const lookup = buildModelLookup(state.runtimeConfig.providers);
    const resolved = resolveConfiguredModelRef(
      lookup,
      message.params.planModelRef,
    );
    if (!resolved) {
      respondError(message.id, "Unable to resolve requested plan model");
      return;
    }

    const targetModel = state.modelRegistry.find(
      resolved.provider.runtimeProviderKey,
      resolved.model.modelName,
    );
    if (!targetModel) {
      respondError(
        message.id,
        "Requested plan model is not registered in the runtime",
      );
      return;
    }

    // Snapshot for rollback
    const prevPlanOverride = state.sessionModelOverrides.plan;
    const switchResult = await readyAgent.session.setModel(targetModel, "plan");
    readyAgent.session.setThinkingLevel(resolved.model.defaultThinkingLevel, false);

    // Update in-memory override + merged config
    state.sessionModelOverrides = {
      ...state.sessionModelOverrides,
      plan: message.params.planModelRef,
    };
    state.runtimeConfig = {
      ...state.runtimeConfig,
      routing: {
        ...state.runtimeConfig.routing,
        assignments: {
          ...state.runtimeConfig.routing.assignments,
          plan: message.params.planModelRef,
        },
      },
    };

    // Persist to session JSONL
    try {
      writeSessionModelOverrides(readyAgent.session.sessionManager, state.sessionModelOverrides);
    } catch (persistError) {
      // Rollback in-memory state
      state.sessionModelOverrides = {
        ...state.sessionModelOverrides,
        plan: prevPlanOverride,
      };
      state.runtimeConfig = {
        ...state.runtimeConfig,
        routing: {
          ...state.runtimeConfig.routing,
          assignments: { ...state.runtimeConfig.routing.assignments },
        },
      };
      if (prevPlanOverride) {
        state.runtimeConfig.routing.assignments.plan = prevPlanOverride;
      } else {
        delete state.runtimeConfig.routing.assignments.plan;
      }
      // Try to switch back to the previous plan model
      if (prevPlanOverride) {
        const prevResolved = resolveConfiguredModelRef(lookup, prevPlanOverride);
        if (prevResolved) {
          const prevModel = state.modelRegistry.find(
            prevResolved.provider.runtimeProviderKey,
            prevResolved.model.modelName,
          );
          if (prevModel) {
            await readyAgent.session.setModel(prevModel, "plan");
          }
        }
      }
      respondError(message.id, {
        reason: "persist-failed",
        detail: persistError instanceof Error ? persistError.message : String(persistError),
      });
      return;
    }

    respond(message.id, {
      switched: switchResult.switched,
      runtimeState: "ready",
      modelOverrides: state.sessionModelOverrides,
    });
    return;
  }

  if (message.method === "resolvePermissionRequest") {
    const pending = state.pendingApprovalRequests.get(message.params.requestId);
    if (!pending) {
      respondError(message.id, {
        reason: "unknown-approval-request",
        detail: message.params.requestId,
      });
      return;
    }

    state.pendingApprovalRequests.delete(message.params.requestId);
    const feedback = message.params.feedback?.trim();
    if (feedback) {
      try {
        await injectApprovalFeedback(pending, message.params.outcome, feedback);
      } catch (error) {
        process.stderr.write(
          `[sidecar] injectApprovalFeedback failed: ${
            error instanceof Error ? error.message : String(error)
          }\n`,
        );
      }
    }
    pending.resolve(message.params.outcome);
    respond(message.id, {});
    return;
  }

  if (message.method === "resolveWriteLock") {
    const pending = writeLockPending.get(message.params.requestId);
    if (!pending) {
      respond(message.id, {});
      return;
    }
    writeLockPending.delete(message.params.requestId);
    if (message.params.token) {
      activeWriteLockToken = message.params.token;
      pending.resolve(message.params.token);
    } else {
      pending.reject(new Error(message.params.error ?? "write-lock-denied"));
    }
    respond(message.id, {});
    return;
  }

  if (message.method === "getComposerCatalog") {
    const agent = state.agents.get(DEFAULT_AGENT_ID);
    if (!agent) {
      respond(message.id, {
        slashCommands: [],
        roleAgents: [],
        sessionControls: state.sessionControls,
      });
      return;
    }
    const readyAgent = await ensureAgentSession(agent);
    const catalog = await buildComposerCatalog({
      session: readyAgent.session,
      cwd: state.projectPath ?? readyAgent.session.sessionManager.getCwd(),
    });
    respond(message.id, {
      slashCommands: catalog.slashCommands,
      roleAgents: catalog.roleAgents,
      sessionControls: state.sessionControls,
    });
    return;
  }

  if (message.method === "setSessionMode") {
    const agent = state.agents.get(DEFAULT_AGENT_ID);
    if (!agent) {
      respondError(message.id, "Runtime not initialized");
      return;
    }

    const readyAgent = await ensureAgentSession(agent);
    const controller = getControlsController(readyAgent.session);
    const next = await controller.setPrimaryMode(message.params);
    respond(message.id, { sessionControls: next });
    return;
  }

  if (message.method === "setSessionGoal") {
    const agent = state.agents.get(DEFAULT_AGENT_ID);
    if (!agent) {
      respondError(message.id, "Runtime not initialized");
      return;
    }
    const readyAgent = await ensureAgentSession(agent);
    const controller = getControlsController(readyAgent.session);
    try {
      const next = await controller.setGoal(message.params);
      respond(message.id, { sessionControls: next });
    } catch (error) {
      process.stderr.write(
        `[sidecar] setSessionGoal failed: ${error instanceof Error ? error.message : String(error)}\n`,
      );
      respondError(message.id, error instanceof Error ? error.message : String(error));
    }
    return;
  }

  if (message.method === "setSessionLoop") {
    const agent = state.agents.get(DEFAULT_AGENT_ID);
    if (!agent) {
      respondError(message.id, "Runtime not initialized");
      return;
    }
    const readyAgent = await ensureAgentSession(agent);
    const controller = getControlsController(readyAgent.session);
    try {
      const next = await controller.setLoop(message.params);
      respond(message.id, { sessionControls: next });
    } catch (error) {
      process.stderr.write(
        `[sidecar] setSessionLoop failed: ${error instanceof Error ? error.message : String(error)}\n`,
      );
      respondError(message.id, error instanceof Error ? error.message : String(error));
    }
    return;
  }

  if (message.method === "setApprovalPolicy") {
    const agent = state.agents.get(DEFAULT_AGENT_ID);
    if (!agent) {
      respondError(message.id, "Runtime not initialized");
      return;
    }
    const readyAgent = await ensureAgentSession(agent);
    const controller = getControlsController(readyAgent.session);
    const next = await controller.setApprovalPolicy(message.params);
    respond(message.id, { sessionControls: next });
    return;
  }

  if (message.method === "abortCurrentTurn") {
    const agent = state.agents.get(DEFAULT_AGENT_ID);
    if (!agent) {
      respondError(message.id, "Runtime not initialized");
      return;
    }
    rejectPendingWriteLocks(new Error("Turn aborted"));
    let readyAgent;
    try {
      readyAgent = await ensureAgentSession(agent);
    } catch (error) {
      respondError(message.id, formatError(error));
      return;
    }
    // 先应答再等收尾：session.abort() 在首个 await 前就已发出中止信号，
    // 但会继续等 agent idle / 压缩清理，长轮次下远超主进程 8s 超时。
    const settled = readyAgent.session.abort({ reason: USER_INTERRUPT_LABEL });
    respond(message.id, {});
    await settled.catch((error) => {
      process.stderr.write(
        `[sidecar] abort settle failed: ${formatError(error)}\n`,
      );
    });
    return;
  }

  if (message.method === "getMcpAuthStates") {
    const { serverNames } = message.params;
    const agent = state.agents.get(DEFAULT_AGENT_ID);
    if (!agent || !state.projectPath || !state.authStorage) {
      respondError(message.id, "Runtime not initialized");
      return;
    }
    const readyAgent = await ensureAgentSession(agent);
    trackMcpConnectionFailures(readyAgent.mcpManager);
    respond(message.id, {
      states: await getMcpAuthStates(serverNames, {
        cwd: state.projectPath,
        authStorage: state.authStorage,
        mcpManager: readyAgent.mcpManager,
        lastFailures: mcpConnectionFailures,
      }),
    });
    return;
  }

  if (message.method === "authorizeMcpServer") {
    const { serverName } = message.params;
    const agent = state.agents.get(DEFAULT_AGENT_ID);
    if (!agent || !state.projectPath || !state.authStorage) {
      respondError(message.id, "Runtime not initialized");
      return;
    }

    respond(message.id, { ok: true, result: { started: true } });

    void (async () => {
      try {
        process.stderr.write(
          `[sidecar] authorizeMcpServer: starting serverName=${serverName}\n`,
        );
        const readyAgent = await ensureAgentSession(agent);
        process.stderr.write(
          `[sidecar] authorizeMcpServer: agent ready mcpManager=${!!readyAgent.mcpManager} session=${!!readyAgent.session}\n`,
        );
        trackMcpConnectionFailures(readyAgent.mcpManager);
        await runMcpServerAuth(serverName, {
          cwd: state.projectPath,
          authStorage: state.authStorage,
          mcpManager: readyAgent.mcpManager,
          session: readyAgent.session,
          emit: (event) =>
            emitEvent({
              projectId: state.projectId,
              agentId: DEFAULT_AGENT_ID,
              sessionId: readyAgent.sessionId ?? null,
              event,
            }),
        });
        process.stderr.write(
          `[sidecar] authorizeMcpServer: completed successfully serverName=${serverName}\n`,
        );
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        const stack = error instanceof Error ? error.stack ?? "" : "";
        process.stderr.write(
          `[sidecar] authorizeMcpServer FAILED serverName=${serverName}: ${detail}\n${stack}\n`,
        );
        emitEvent({
          projectId: state.projectId,
          agentId: DEFAULT_AGENT_ID,
          sessionId: agent.sessionId ?? null,
          event: {
            type: "mcp-auth-status",
            serverName,
            state: "error",
            detail,
          },
        });
      }
    })();
    return;
  }

  if (message.method === "authorizeProviderOAuth") {
    const { provider } = message.params ?? {};
    if (!state.authStorage) {
      respondError(message.id, "Runtime not initialized");
      return;
    }
    // 当前唯一支持的 OAuth 供应商是 openai-codex；provider-auth.js 直接调
    // SDK 的浏览器登录函数（不顶层导入 registry，避免 Vite 解析 SDK .md）。
    if (provider !== "openai-codex") {
      respondError(
        message.id,
        `Unsupported OAuth provider: ${typeof provider === "string" ? provider : "<missing>"}`,
      );
      return;
    }

    // 先立即 respond started，再异步执行授权（行为与 authorizeMcpServer 一致）。
    respond(message.id, { ok: true, result: { started: true } });

    void (async () => {
      try {
        process.stderr.write(
          `[sidecar] providers:authorize-oauth: starting provider=${provider}\n`,
        );
        await runProviderOAuthAuthorization(provider, {
          authStorage: state.authStorage,
          emit: (event) =>
            emitEvent({
              projectId: state.projectId,
              agentId: DEFAULT_AGENT_ID,
              sessionId: null,
              event,
            }),
        });
        process.stderr.write(
          `[sidecar] providers:authorize-oauth: completed successfully provider=${provider}\n`,
        );
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        process.stderr.write(
          `[sidecar] providers:authorize-oauth FAILED provider=${provider}: ${detail}\n`,
        );
        emitEvent({
          projectId: state.projectId,
          agentId: DEFAULT_AGENT_ID,
          sessionId: null,
          event: {
            type: "provider-auth-status",
            provider,
            state: "error",
            detail,
          },
        });
      }
    })();
    return;
  }

  if (message.method === "reloadPlugins") {
    try {
      clearPluginRootsAndCaches();
      clearOmpExtensionCliRoots();
      if (state.projectPath) {
        injectMarketplacePluginRoots(os.homedir(), state.projectPath);
        await preloadPluginRoots(os.homedir(), state.projectPath);
      }
      respond(message.id, {});
    } catch (error) {
      process.stderr.write(
        `[sidecar] reloadPlugins failed: ${error instanceof Error ? error.message : String(error)}\n`,
      );
      respondError(message.id, error instanceof Error ? error.message : String(error));
    }
    return;
  }

  if (message.method === "shutdownRuntime") {
    respond(message.id, {});
    await gracefulShutdown();
    return;
  }

  if (message.method === "contextCompression:compress") {
    // performCompression 在首个 await 前同步置 state.isCompressing = true，
    // 处理器返回后 sendPrompt 等仍会被 isCompressing 拦截。
    void (async () => {
      const result = await performCompression();
      if (result.ok) {
        respond(message.id, {});
      } else {
        respondError(message.id, result.reason);
      }
    })();
    return;
  }

  if (message.method === "contextCompression:setConfig") {
    state.contextCompressionConfig = message.params.config ?? {
      autoThreshold: 0.8,
    };
    if (state.runtimeConfig) {
      state.runtimeConfig = {
        ...state.runtimeConfig,
        contextCompression: state.contextCompressionConfig,
      };
    }
    const agent = state.agents.get(DEFAULT_AGENT_ID);
    if (agent?.session?.settings) {
      agent.session.settings.override("compaction.thresholdPercent", Math.round(message.params.config.autoThreshold * 100));
      // The session already exists, so bootstrap-time injection may have set
      // "on" earlier; explicitly override back to "auto" when disabled so no
      // stale append-only mode lingers.
      agent.session.settings.override("provider.appendOnlyContext", message.params.config.appendOnlyContext ? "on" : "auto");
    }
    respond(message.id, {});
    return;
  }

  if (message.method === "injectContext") {
    const agent = state.agents.get(DEFAULT_AGENT_ID);
    if (!agent || !state.projectId) {
      respondError(message.id, "Runtime not initialized");
      return;
    }
    try {
      // Injection must work even with no current session: ensureAgentSession
      // creates one so the summary lands in a fresh session, never in some
      // other historical session.
      const readyAgent = await ensureAgentSession(agent);
      await injectSessionContext(
        readyAgent.session,
        { isCompressing: state.isCompressing },
        {
          content: message.params.content,
          source: message.params.source,
          sessionFile: message.params.sessionFile,
          focus: message.params.focus ?? null,
          injectedAt: message.params.injectedAt,
        },
      );
      updateContextUsage();
      respond(message.id, { ok: true });
    } catch (error) {
      respondError(message.id, error instanceof Error ? error.message : String(error));
    }
    return;
  }

  if (message.method === "followUpSubagent") {
    const agent = state.agents.get(message.params.agentId);
    if (!agent || !state.projectId) {
      respondError(message.id, "Runtime not initialized");
      return;
    }
    const subagentId = message.params.subagentId;
    const followUpMessage = message.params.message;
    if (typeof subagentId !== "string" || subagentId.trim().length === 0) {
      respondError(message.id, { reason: "subagentId is required" });
      return;
    }
    if (typeof followUpMessage !== "string" || followUpMessage.trim().length === 0) {
      respondError(message.id, { reason: "message is required" });
      return;
    }
    // 子代理改动文件协议：follow-up 绕过 task 工具，无法走 extension 的
    // tool_call 输入改写，必须在此把同一份契约追加进消息，保证每轮最终
    // 结果都带固定 <code-wave-changed-files> 区块。已带标记则不重复追加。
    const changedFilesContract = getPromptOverrides().subagentChangedFiles?.contract;
    const messageWithContract =
      changedFilesContract && !followUpMessage.includes("<code-wave-changed-files>")
        ? `${followUpMessage}\n\n${changedFilesContract}`
        : followUpMessage;

    // 与 sendPrompt 一致：不阻塞请求队列（handleQueued 串行），整轮 turn
    // 完成后再 respond —— renderer 的 invoke 会等待到子代理 yield。
    void (async () => {
      try {
        // 主会话必须先就绪才能拿到 eventBus，把 follow-up 轮的 lifecycle/
        // progress/event 转发给 renderer（Phase 1 通道已接）。
        const readyAgent = await ensureAgentSession(agent);
        const ref = AgentRegistry.global().get(subagentId);
        if (!ref) {
          respondError(message.id, { reason: "Subagent not found or already disposed" });
          return;
        }
        if (ref.status === "aborted") {
          respondError(message.id, { reason: "Subagent is aborted and cannot be continued" });
          return;
        }
        if (ref.status === "running") {
          respondError(message.id, { reason: "Subagent is currently running" });
          return;
        }

        process.stderr.write(
          `[sidecar] followUpSubagent: continue ${subagentId} (status=${ref.status})\n`,
        );
        // runSubagentFollowUpTurn 对 options.agent 只读取 name/source（驱动
        // progress 标签与 lifecycle/progress/result 的 agent/agentSource 字段），
        // 会话本身由 AgentLifecycleManager 按 registry ref + sessionFile 恢复，
        // 无需完整 AgentDefinition。name 用 registry displayName（即原 spawn 的
        // agent 名）；source 仅作展示用，原 spawn 的真实来源无法从 AgentRef 取回。
        const result = await runSubagentFollowUpTurn({
          id: subagentId,
          agent: { name: ref.displayName, source: "user" },
          message: messageWithContract,
          eventBus: readyAgent.eventBus ?? undefined,
          parentToolCallId: message.params.parentToolCallId ?? undefined,
          onProgress: undefined, // 进度走 eventBus 通道（Phase 1 已接），无需单独回调
        });
        process.stderr.write(
          `[sidecar] followUpSubagent: ${subagentId} finished (exit=${result.exitCode}, aborted=${result.aborted ?? false})\n`,
        );
        respond(message.id, { ok: true });
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        process.stderr.write(`[sidecar] followUpSubagent failed: ${errorMessage}\n`);
        respondError(message.id, { reason: errorMessage });
      }
    })();

    return;
  }

  respondError(message.id, `Unknown method: ${message.method}`);
}

function formatError(error) {
  if (error instanceof Error) {
    return error.stack ?? error.message;
  }

  return String(error);
}

/**
 * Merge session model overrides into a copy of the global runtime config.
 * Does NOT mutate the input. Invalid overrides fall back to the global value.
 */
function buildSessionRuntimeConfig(globalRuntimeConfig, sessionModelOverrides) {
  const lookup = buildModelLookup(globalRuntimeConfig.providers);
  const merged = {
    ...globalRuntimeConfig,
    routing: {
      ...globalRuntimeConfig.routing,
      assignments: { ...globalRuntimeConfig.routing.assignments },
    },
  };
  // Apply build override if it resolves to a real provider/model
  if (sessionModelOverrides.build) {
    const resolved = resolveConfiguredModelRef(lookup, sessionModelOverrides.build);
    if (resolved) {
      merged.activeModelRef = sessionModelOverrides.build;
    } else {
      process.stderr.write(
        `[sidecar] build override ${JSON.stringify(sessionModelOverrides.build)} not found in provider/model directory, keeping global default\n`,
      );
    }
  }
  // Apply plan override if it resolves
  if (sessionModelOverrides.plan) {
    const resolved = resolveConfiguredModelRef(lookup, sessionModelOverrides.plan);
    if (resolved) {
      merged.routing.assignments.plan = sessionModelOverrides.plan;
    } else {
      process.stderr.write(
        `[sidecar] plan override ${JSON.stringify(sessionModelOverrides.plan)} not found in provider/model directory, keeping global default\n`,
      );
    }
  }
  return merged;
}

/** 幂等地为 mcpManager 挂连接状态监听，维护 mcpConnectionFailures（getMcpAuthStates 的「被拒」判据）。 */
const mcpFailureTrackedManagers = new WeakSet();
function trackMcpConnectionFailures(mcpManager) {
  if (!mcpManager || mcpFailureTrackedManagers.has(mcpManager)) return;
  mcpFailureTrackedManagers.add(mcpManager);
  mcpManager.addConnectionStatusListener((event) => {
    if (event.type === "failed") mcpConnectionFailures.set(event.serverName, event.error);
    else if (event.type === "connected") mcpConnectionFailures.delete(event.serverName);
  });
}

async function ensureAgentSession(agent) {
  if (agent.session) {
    return agent;
  }
  if (agent.sessionPromise) {
    return agent.sessionPromise;
  }

  if (!state.projectPath || !state.authStorage || !state.modelRegistry) {
    throw new Error("Runtime not initialized");
  }

  agent.sessionPromise = (async () => {
    let sessionManager;

    // 恢复历史会话：open 后立即校验会话 cwd 仍属于本项目，防止 SDK 劫持
    if (agent.restoreSessionFile && !agent.forceNewSession) {
      sessionManager = await SessionManager.open(agent.restoreSessionFile, undefined, undefined, {
        initialCwd: state.projectPath,
      });
      assertRestoredSessionBelongsToProject(sessionManager, state.projectPath);
    } else if (agent.forceNewSession) {
      // 打开项目的默认路径：直接绑定项目目录新建，绝不经过 continueRecent。
      // （SDK setSessionFile 会把 cwd/sessionDir 劫持为被继续会话文件的 cwd，
      //   曾导致打开项目B实际工作在项目A）
      sessionManager = await SessionManager.create(
        state.workspaceCwd,
        SessionManager.getDefaultSessionDir(state.projectPath),
      );
      // Stamp the session start so resolveActivePlanFilePath only picks
      // up plan files created during THIS session, not stale files left
      // behind by a previous session in the shared .plans/local/ dir.
      state.sessionStartedAt = Date.now();
    } else {
      sessionManager = await SessionManager.continueRecent(state.projectPath);
      // continueRecent 可能继续到其他项目的会话文件（其 header cwd 会劫持本管理器）；
      // 一旦发现 cwd 偏离项目目录，立即改为绑定项目目录新建。
      if (path.resolve(sessionManager.getCwd()) !== path.resolve(state.projectPath)) {
        sessionManager = await SessionManager.create(state.projectPath, undefined);
        // Stamp the session start so resolveActivePlanFilePath only picks
        // up plan files created during THIS session, not stale files left
        // behind by a previous session in the shared .plans/local/ dir.
        state.sessionStartedAt = Date.now();
      }
    }

    // Keep local:// plan artifacts (e.g. PLAN.md) in the project instead of
    // the global ~/.omp/agent/sessions/... directory.
    const projectPlansDir = resolveProjectPlansDir(state.workspaceCwd);
    await mkdir(projectPlansDir, { recursive: true });
    sessionManager.adoptArtifactManager(new ArtifactManager(projectPlansDir));

    // Read session-level model overrides from JSONL custom entries
    state.sessionModelOverrides = readSessionModelOverrides(sessionManager);
    // Merge overrides into runtime config for this session
    state.runtimeConfig = buildSessionRuntimeConfig(
      state.runtimeConfig,
      state.sessionModelOverrides,
    );

    const activeRuntimeModel =
      state.runtimeConfig && getActiveRuntimeModel(state.runtimeConfig);
    if (!activeRuntimeModel) {
      throw new Error("No active model configured");
    }

    const selectedModel = applyCompactionModel(
      state.modelRegistry.find(
        activeRuntimeModel.provider.runtimeProviderKey,
        activeRuntimeModel.model.modelName,
      ),
      agent.settings,
    );
    if (!selectedModel) {
      throw new Error(
        `No configured model found for ${activeRuntimeModel.provider.runtimeProviderKey}/${activeRuntimeModel.model.modelName}`,
      );
    }

    const promptOverrides = getPromptOverrides();
    // 记忆抽取/合并在 createAgentSession 内部就会发后台请求，先把对话用的
    // session id 装上，让 OpenCode Go 补头和对话走同一个值。
    setOpencodeGoSessionId(sessionManager.getSessionId());
    const { session, mcpManager, eventBus } = await createAgentSession({
      agentId: "Main",
      cwd: state.workspaceCwd,
      authStorage: state.authStorage,
      modelRegistry: state.modelRegistry,
      sessionManager,
      hasUI: false,
      model: selectedModel,
      settings: agent.settings,
      thinkingLevel: activeRuntimeModel.model.defaultThinkingLevel,
      ...(promptOverrides.default?.appendSystemPrompt && {
        appendSystemPrompt: promptOverrides.default.appendSystemPrompt,
      }),
      // SDK 17 在 createAgentSession 内部用 additionalExtensionPaths 建立
      // invocation-scoped OMP extension roots，会话期间的 skill discovery
      // 只看 scope 内的目录，bootstrap 阶段 injectOmpExtensionCliRoots
      // 注入的 marketplace 插件根会被忽略。这里把 marketplace 插件根
      // 一起放进 scope，让 omp-plugins provider 在会话里继续发现它们的
      // skills/（与 16.x 行为一致）。目录路径只会作为 package root 扫描
      // skills/hooks/commands 等子目录，不参与扩展模块加载。
      additionalExtensionPaths: [
        ...readOmpMarketplacePluginDirs(os.homedir()),
        new URL("./agent-comms-protocol.ts", import.meta.url).pathname,
        new URL("./skill-gate-extension.ts", import.meta.url).pathname,
        new URL("./subagent-concurrency-extension.ts", import.meta.url).pathname,
      ],
    });

    agent.session = session;
    agent.mcpManager = mcpManager ?? null;
    agent.sessionId = session.sessionId;
    setOpencodeGoSessionId(session.sessionId);
    agent.sessionFile = session.sessionFile ?? null;
    agent.eventBus = eventBus ?? null;

    // Auto-allow every non-ACP tool registered in this session so wrapper.ts
    // (always-ask mode) doesn't prompt-and-deadlock on hasUI:false. Covers
    // task/browser/eval/ssh/image-gen/etc. and any future SDK additions.
    applySidecarApprovalAllowListFromSession(agent.settings, session);

    // SDK 默认把 MCP 工具走 "discovery" 路径：注册到 registry 但不加入主代理
    // 的 active tools 集合（LLM 系统提示里的 function table 来自 active 集合，
    // 不是 registry 全集）。discovery 模式期望 LLM 通过 tool-discovery 按需
    // 搜索工具，但 Code Wave 作为宿主希望 MCP 工具直接出现在主代理函数表里。
    // refreshMCPTools(activateAll=true) 在 auto discovery 模式下不会把工具加进
    // active 集合，所以这里显式合并到 active 集合并重建系统提示。
    //
    // 另外：MCP server 是异步连接的，session 创建瞬间 mcpManager.getTools()
    // 可能还是空（figma 这种 http server 要握手）。所以除了 bootstrap 时尝试
    // 一次外，还要监听 mcpManager 的 tools-changed 事件——server 真正连上时
    // 再触发一次 refresh+activate。
    if (mcpManager) {
      const activateAllMcpTools = async (reason) => {
        if (!agent.session) return;
        const tools = mcpManager.getTools();
        if (tools.length === 0) {
          process.stderr.write(`[sidecar] mcp activate (${reason}): no tools yet\n`);
          return;
        }
        const names = tools.map((t) => t.name);
        process.stderr.write(
          `[sidecar] activating ${tools.length} MCP tools (${reason})\n`,
        );
        try {
          await agent.session.refreshMCPTools(tools);
          const merged = Array.from(
            new Set([...agent.session.getActiveToolNames(), ...names]),
          );
          await agent.session.setActiveToolsByName(merged);
          // MCP 工具激活后也要刷新 approval allow list —— 否则 wrapper.ts 仍按
          // always-ask 把 mcp__*_ 调用路由到 clientBridge.requestPermission，即
          // 使 yolo 模式也会弹审批（applySidecarApprovalAllowListFromSession 在
          // session 创建时跑过一次，但那时 figma 还没连上，allow list 不含它）。
          applySidecarApprovalAllowListFromSession(agent.settings, agent.session);
          process.stderr.write(
            `[sidecar] active tools after merge (${reason}): ${merged.length} (mcp=${names.length})\n`,
          );
        } catch (error) {
          process.stderr.write(
            `[sidecar] mcp activate (${reason}) failed: ${
              error instanceof Error ? error.message : String(error)
            }\n`,
          );
        }
      };

      process.stderr.write(
        `[sidecar] session bootstrap: mcpTools.length=${mcpManager.getTools().length} mcpManager=${
          mcpManager.constructor?.name ?? "unknown"
        }\n`,
      );
      await activateAllMcpTools("bootstrap");

      mcpManager.setOnToolsChanged(() => {
        void activateAllMcpTools("tools-changed");
      });
    } else {
      process.stderr.write(`[sidecar] session bootstrap: mcpManager is null\n`);
    }

    session.setClientBridge({
      capabilities: { requestPermission: true },
      deferAgentInitiatedTurns: true,
      requestPermission: (toolCall, options, signal) =>
        requestPermissionFromMain(agent, toolCall, options, signal),
    });

    // --- Subagent EventBus subscriptions ---
    // The SDK emits subagent events on EventBus channels, not through the
    // session subscription. These channels provide real-time subagent
    // lifecycle, progress, and raw event data that other tools (Cursor,
    // Claude Code, Codex) use to render subagent conversation UIs.

    // Track subagentId → parentToolCallId mapping for EventBus events
    const subagentParentMap = new Map();

    // Subscribe to subagent lifecycle events via EventBus
    eventBus.on("task:subagent:lifecycle", (payload) => {
      // Track the parent mapping for event routing
      if (payload.status === "started" && payload.parentToolCallId) {
        subagentParentMap.set(payload.id, payload.parentToolCallId);
      }

      // Emit lifecycle event to renderer
      emitEvent({
        projectId: state.projectId,
        agentId: agent.agentId,
        sessionId: agent.sessionId,
        event: {
          type: "subagent-lifecycle",
          subagentId: payload.id,
          status: payload.status,
          agent: payload.agent,
          agentSource: payload.agentSource,
          parentToolCallId: payload.parentToolCallId,
          sessionFile: payload.sessionFile,
          description: payload.description,
          index: payload.index,
        },
      });

      // Clean up mapping on terminal status
      if (
        payload.status === "completed" ||
        payload.status === "failed" ||
        payload.status === "aborted"
      ) {
        subagentParentMap.delete(payload.id);
        subagentCompressionBoundaries.delete(payload.id);
      }
    });

    // Subscribe to raw subagent events (tool calls, messages, thinking) via EventBus.
    // Skip agent_start/agent_end — those are lifecycle events handled by the
    // lifecycle channel; passing them through mapSessionEvent would emit spurious
    // status:streaming / status:ready events for the main agent.
    // NOTE: subagent events intentionally do NOT touch the main agent's
    // taskCallStack. Their parent linkage comes from subagentParentMap, and
    // routing them through the stack would corrupt it (nested task calls inside
    // a subagent would push/pop on the wrong stack).
    eventBus.on("task:subagent:event", (payload) => {
      if (payload.event.type === "agent_start" || payload.event.type === "agent_end") return;

      const mapped = mapSessionEvent(agent.agentId, agent.sessionId, payload.event, payload.id);
      if (!mapped) return;

      const parentId = subagentParentMap.get(payload.id);
      if (parentId) {
        emitEvent({ ...mapped, parentToolCallId: parentId, subagentId: payload.id });
      }
    });
    // 子代理进度事件通道：SDK 在子代理关键节点（意图、工具调用、完成/失败）通过
    // EventBus 推送聚合进度快照，且 SDK 侧已按 150ms 合并节流（executor.ts 的
    // PROGRESS_COALESCE_MS），此处只做字段平铺转发。recentTools/recentOutput
    // 体积大且本通道不做消费，不转发。parentToolCallId 直接取自 payload，
    // 无需查 subagentParentMap。
    eventBus.on("task:subagent:progress", (payload) => {
      const progress = payload.progress;
      emitEvent({
        projectId: state.projectId,
        agentId: agent.agentId,
        sessionId: agent.sessionId,
        event: {
          type: "subagent-progress",
          subagentId: progress.id,
          agent: progress.agent,
          agentSource: progress.agentSource,
          parentToolCallId: payload.parentToolCallId,
          sessionFile: payload.sessionFile,
          index: progress.index,
          task: progress.task,
          status: progress.status,
          lastIntent: progress.lastIntent,
          currentTool: progress.currentTool,
          currentToolArgs: progress.currentToolArgs,
          toolCount: progress.toolCount,
          requests: progress.requests,
          tokens: progress.tokens,
          contextTokens: progress.contextTokens,
          contextWindow: progress.contextWindow,
          detached: payload.detached,
        },
      });
    });
    // 主代理 skill-gate 事件通过 sidecar eventBus 自定义通道到达；子代理状态由
    // 其独立 session ledger 记录，打开子代理记录时由 transcript parser 还原。
    // 注意：createAgentSession 在返回前同步触发 session_start，因此该 listener
    // 注册晚于 session_start 期间的 discovered/required 事件，不承诺实时转发那些
    // 事件；extension 会先把它们写入 ledger，后续恢复/回放时可见。listener 之后
    // 的 before_agent_start、tool_call、tool_result 阶段产生的 loaded/denied/stale
    // 事件必须实时转发。
    eventBus.on(SKILL_GATE_EVENT_CHANNEL, (payload) => {
      if (!payload || typeof payload !== "object" || !("type" in payload)) return;
      emitEvent({
        projectId: state.projectId,
        agentId: agent.agentId,
        sessionId: agent.sessionId,
        event: payload,
      });
    });

    // Arm the main-session concurrency reminder (subagent sessions load the
    // same extension but never receive this event, so they stay silent).
    eventBus.emit(SUBAGENT_CONCURRENCY_EVENT, {
      max: normalizeMaxParallelSubagents(
        state.runtimeConfig?.maxParallelSubagents,
      ),
    });
    // --- End subagent EventBus subscriptions ---


    let pendingTaskCalls = 0;
    let drainInFlight = false;

    session.subscribe((event) => {
      const now = Date.now();
      turnTiming.observe(event, now);
      if (event.type === "agent_start") turnTiming.onAgentStart();
      if (event.type === "tool_execution_start" && event.toolName === "task") {
        pendingTaskCalls++;
      }
      if (event.type === "tool_execution_end" && event.toolName === "task") {
        pendingTaskCalls--;
      }
      if (event.type === "tool_execution_end") {
        const token = toolCallWriteLockTokens.get(event.toolCallId);
        if (token) {
          toolCallWriteLockTokens.delete(event.toolCallId);
          releaseWriteLock(token);
        }
      }
      if (pendingTaskCalls === 0 && !drainInFlight) {
        drainInFlight = true;
        session.drainAsyncJobDeliveriesForAcp().finally(() => {
          drainInFlight = false;
        }).catch((err) => {
          process.stderr.write(
            `[sidecar] drainAsyncJobDeliveriesForAcp failed: ${err instanceof Error ? err.message : String(err)}\n`,
          );
        });
      }

      const raw = mapSessionEvent(agent.agentId, agent.sessionId, event);
      if (!raw) {
        return;
      }
      // Apply the main agent's task-call stack here (not inside mapSessionEvent)
      // so subagent EventBus events — which carry their own parent linkage via
      // subagentParentMap — never push/pop on this shared stack and corrupt it.
      const mapped = taskCallStack.apply(raw, event);

      // When the main agent transitions to ready in plan mode, resolve the
      // actual plan file path from the .plans/local/ directory. The LLM may
      // have created the plan at a custom slug (e.g. local://auth-plan.md)
      // rather than the default path, so this keeps the UI in sync.
      if (
        mapped.event.type === "status" &&
        mapped.event.runtimeState === "ready" &&
        state.sessionControls.primaryMode === "plan"
      ) {
        const resolved = resolveActivePlanFilePath(state.workspaceCwd, state.sessionStartedAt);
        if (resolved) {
          state.sessionControls = {
            ...state.sessionControls,
            activePlanFilePath: resolved,
          };
          mapped.sessionControls = state.sessionControls;
        }
      }

      // 终态前已触发 output-limit 续跑：本次 agent_end 不是回合收尾。
      const continuesAfterOutputLimit =
        event.type === "agent_end" &&
        !state.outputLimitContinuationUsed &&
        !isShuttingDown &&
        findOutputLimitedStop(event);
      if (continuesAfterOutputLimit && mapped.event.type === "status") {
        mapped.event = { ...mapped.event, turnEnd: { reason: "completed", final: false } };
      }

      emitEvent(mapped);

      const rec = turnTiming.onAgentEnd(event, now);
      if (rec) appendTurnTimingEntry(session, rec);

      if (continuesAfterOutputLimit) {
        state.outputLimitContinuationUsed = true;
        process.stderr.write("[sidecar] output limit reached (stopReason=length); continuing once\n");
        continueAfterOutputLimit(session, { timeoutMs: ABORT_SETTLE_TIMEOUT_MS })
          .then((started) => {
            if (!started) {
              process.stderr.write("[sidecar] output limit continuation skipped: session busy\n");
            }
          })
          .catch((error) => {
            process.stderr.write(
              `[sidecar] output limit continuation failed: ${
                error instanceof Error ? error.message : String(error)
              }\n`,
            );
          });
      }
    });

    emitEvent({
      projectId: state.projectId,
      agentId: agent.agentId,
      sessionId: agent.sessionId,
      event: {
        type: "session-opened",
        sessionId: agent.sessionId,
        sessionFile: agent.sessionFile ?? undefined,
        modelOverrides: state.sessionModelOverrides,
      },
    });
    emitEvent({
      projectId: state.projectId,
      agentId: agent.agentId,
      sessionId: agent.sessionId,
      event: {
        type: "status",
        runtimeState: "ready",
      },
    });

    return agent;
  })();

  try {
    return await agent.sessionPromise;
  } finally {
    agent.sessionPromise = null;
  }
}


function mapSessionEvent(agentId, sessionId, event, subagentId) {
  if (!state.projectId) {
    return null;
  }

  const ctx = {
    projectId: state.projectId,
    agentId,
    sessionId,
  };

  let mapped = null;

  if (event.type === "message_update" && event.assistantMessageEvent) {
    mapped = mapAssistantMessageEvent(ctx, event.assistantMessageEvent);
    updateContextUsage();
  } else if (event.type === "agent_start") {
    mapped = {
      projectId: state.projectId,
      agentId,
      sessionId,
      event: { type: "status", runtimeState: "streaming" },
    };
  } else if (event.type === "agent_end") {
    mapped = {
      projectId: state.projectId,
      agentId,
      sessionId,
      event: {
        type: "status",
        runtimeState: "ready",
        turnEnd: {
          reason: resolveTurnEndReason(event),
          final: event.isTerminal !== false,
        },
      },
    };
    updateContextUsage();
  } else if (event.type === "tool_execution_start") {
    mapped = {
      projectId: state.projectId,
      agentId,
      sessionId,
      event: {
        type: "tool-start",
        toolName: event.toolName,
        toolCallId: event.toolCallId,
        args: event.args ?? null,
        intent: event.intent,
      },
    };
  } else if (event.type === "tool_execution_end") {
    if (event.isError) {
      warnIfNoUiFailure(event.toolName, event.result);
    }
    let result = event.result ?? null;
    if (event.isError) {
      result =
        rewritePermissionCancelResult(
          event.toolCallId,
          true,
          extractResultText(event.result),
          permissionCancelReasons,
        ) ?? result;
    }
    mapped = {
      projectId: state.projectId,
      agentId,
      sessionId,
      event: {
        type: "tool-end",
        toolName: event.toolName,
        toolCallId: event.toolCallId,
        isError: Boolean(event.isError),
        result,
        background:
          isBackgroundTaskResult(event.toolName, event.result) || undefined,
      },
    };
    updateContextUsage();
  } else if (event.type === "auto_compaction_start") {
    if (subagentId) {
      const boundaryId = randomUUID();
      subagentCompressionBoundaries.set(subagentId, boundaryId);
      mapped = {
        projectId: state.projectId,
        agentId,
        sessionId,
        event: { type: "compression-boundary", boundaryId, status: "compressing" },
      };
    } else {
      state.isCompressing = true;
      emitCompressionBoundary("compressing");
      emitContextUsage();
    }
  } else if (event.type === "auto_compaction_end") {
    if (subagentId) {
      const boundaryId = subagentCompressionBoundaries.get(subagentId) ?? randomUUID();
      subagentCompressionBoundaries.delete(subagentId);
      if (event.aborted) {
        mapped = {
          projectId: state.projectId,
          agentId,
          sessionId,
          event: {
            type: "compression-boundary",
            boundaryId,
            status: "failed",
            errorMessage: event.errorMessage ?? "compaction aborted",
          },
        };
      } else {
        mapped = {
          projectId: state.projectId,
          agentId,
          sessionId,
          event: { type: "compression-boundary", boundaryId, status: "completed" },
        };
      }
    } else {
      state.isCompressing = false;
      if (event.aborted) {
        emitCompressionBoundary("failed", event.errorMessage ?? "compaction aborted");
      } else if (event.skipped) {
        state.activeCompressionBoundaryId = null;
      } else {
        emitCompressionBoundary("completed");
        // 自动压缩成功后重注入 plan 模式上下文，防止模型从模式盲的摘要恢复后
        // 忘记 plan 模式。no-op when plan mode is off（SDK 侧状态守卫）。
        const agent = state.agents.get(agentId);
        if (agent?.session) {
          reinstatePlanModeContextAfterCompaction(agent.session).catch((error) => {
            process.stderr.write(`[sidecar] plan-mode context reinstate failed: ${error}\n`);
          });
        }
      }
      state.activeCompressionBoundaryId = null;
      updateContextUsage();
    }
  }

  if (!mapped) {
    return null;
  }

  return mapped;
}

function warnIfNoUiFailure(toolName, result) {
  const text = extractResultText(result);
  if (!text || !text.includes("no interactive UI available")) return;
  process.stderr.write(
    `[sidecar] Tool "${toolName}" hit "no interactive UI available". ` +
      `It was registered after session bootstrap and missed the allow-list scan. ` +
      `Re-open the session to re-scan, or add it explicitly in approval-settings.ts.\n`,
  );
}

function extractResultText(result) {
  if (!result) return "";
  if (typeof result === "string") return result;
  if (Array.isArray(result)) {
    return result
      .map((block) => {
        if (!block || typeof block !== "object") return "";
        const content = block.content;
        if (content && typeof content === "object" && typeof content.text === "string") {
          return content.text;
        }
        if (typeof block.text === "string") return block.text;
        return "";
      })
      .join(" ");
  }
  if (typeof result === "object") {
    if (typeof result.text === "string") return result.text;
    // AgentToolResult 形状：{ content: [{type:"text",text}], details }。
    if (Array.isArray(result.content)) {
      return result.content
        .map((block) =>
          block && typeof block === "object" && typeof block.text === "string"
            ? block.text
            : "",
        )
        .join(" ");
    }
  }
  return "";
}

function requestPermissionFromMain(agent, toolCall, options, signal) {
  const toolName = toolCall.toolName;
  const rawInput = toolCall.rawInput;
  const toolCallId = toolCall.toolCallId;
  const needsWriteLock = isWriteTool(toolName, rawInput);
  const approvalPromise =
    state.sessionControls.approvalPolicy === "yolo"
      ? Promise.resolve({ outcome: "selected", optionId: "allow_once" })
      : requestApprovalFromMain(agent, toolCall, options, signal);

  return approvalPromise.then((outcome) => {
    const approved =
      outcome?.outcome === "selected" &&
      (outcome.optionId === "allow_once" || outcome.optionId === "allow_always");
    if (!approved || !needsWriteLock) {
      return outcome;
    }

    return requestWriteLock(toolCallId, toolName, rawInput)
      .then((token) => {
        toolCallWriteLockTokens.set(toolCallId, token);
        return outcome;
      })
      .catch((error) => {
        const reason = error instanceof Error ? error.message : String(error);
        permissionCancelReasons.set(toolCallId, reason);
        process.stderr.write(
          `[sidecar] write lock denied for ${toolName}: ${reason}\n`,
        );
        process.stderr.write(
          `[sidecar] permission cancelled tool=${toolName} toolCallId=${toolCallId} reason=${reason}\n`,
        );
        return { outcome: "cancelled", reason };
      });
  });
}

function requestApprovalFromMain(agent, toolCall, options, signal) {
  const requestId = randomUUID();

  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const toolCallId = toolCall.toolCallId;
      permissionCancelReasons.set(toolCallId, "turn-aborted");
      process.stderr.write(
        `[sidecar] permission cancelled tool=${toolCall.toolName} toolCallId=${toolCallId} reason=turn-aborted\n`,
      );
      resolve({ outcome: "cancelled", reason: "turn-aborted" });
      return;
    }

    const onAbort = () => {
      state.pendingApprovalRequests.delete(requestId);
      const toolCallId = toolCall.toolCallId;
      permissionCancelReasons.set(toolCallId, "turn-aborted");
      process.stderr.write(
        `[sidecar] permission cancelled tool=${toolCall.toolName} toolCallId=${toolCallId} reason=turn-aborted\n`,
      );
      resolve({ outcome: "cancelled", reason: "turn-aborted" });
    };

    signal?.addEventListener("abort", onAbort, { once: true });
    const request = {
      requestId,
      toolCallId: toolCall.toolCallId,
      toolName: toolCall.toolName,
      title: toolCall.title,
      projectId: state.projectId,
      agentId: agent.agentId,
      sessionId: agent.sessionId,
      rawInput: toolCall.rawInput,
      content: toolCall.content,
      locations: toolCall.locations,
    };
    state.pendingApprovalRequests.set(requestId, {
      resolve: (outcome) => {
        signal?.removeEventListener("abort", onAbort);
        resolve(outcome);
      },
      reject,
      agentId: agent.agentId,
      request,
    });

    emitEvent({
      projectId: state.projectId,
      agentId: agent.agentId,
      sessionId: agent.sessionId,
      event: {
        type: "approval-requested",
        request,
      },
    });
  });
}

function buildApprovalFeedbackMessage(request, outcome, feedback) {
  const decision = outcome?.outcome === "selected" ? outcome.optionId : "cancelled";
  const approved = decision === "allow_once" || decision === "allow_always";
  const rejected = decision === "reject_once" || decision === "reject_always";
  const target = request?.title || request?.toolName || "the requested tool call";

  if (approved) {
    return [
      `The user approved "${target}" with additional guidance:`,
      feedback,
      "Treat this as a hard user constraint for the rest of this turn and any follow-up tool use.",
    ].join("\n");
  }

  if (rejected) {
    return [
      `The user rejected "${target}" and added this feedback:`,
      feedback,
      "Respect the rejection, do not retry the same tool call unchanged, and adapt your approach.",
    ].join("\n");
  }

  return [
    `The user added feedback while responding to "${target}":`,
    feedback,
  ].join("\n");
}

async function injectApprovalFeedback(pending, outcome, feedback) {
  const trimmedFeedback = feedback?.trim();
  if (!trimmedFeedback) {
    return;
  }

  const agent = state.agents.get(pending.agentId);
  if (!agent) {
    return;
  }

  const readyAgent = await ensureAgentSession(agent);
  await readyAgent.session.sendCustomMessage(
    {
      customType: "codewave-tool-approval-feedback",
      content: buildApprovalFeedbackMessage(pending.request, outcome, trimmedFeedback),
      display: false,
      attribution: "user",
      details: {
        requestId: pending.request.requestId,
        decision: outcome?.outcome === "selected" ? outcome.optionId : outcome?.outcome,
      },
    },
    readyAgent.session.isStreaming ? { deliverAs: "steer" } : undefined,
  );
}

function getControlsController(session) {
  return createSessionControlsController({
    session,
    getState: () => state.sessionControls,
    setState: (next) => {
      state.sessionControls = next;
    },
    resolvePlanFilePath: () =>
      state.sessionControls.activePlanFilePath ?? "local://PLAN.md",
    runtimeConfig: state.runtimeConfig,
    modelRegistry: state.modelRegistry,
    onApprovalPolicyChange: async (policy) => {
      applySidecarApprovalSettings(session.settings, { policy });
      applySidecarApprovalAllowListFromSession(session.settings, session);
      // 重设同一 bridge 触发 SDK refreshAcpPermissionGates：已包装工具的权限门
      // 随策略即时生效（yolo 卸掉 ACP 包装，approval 重新包装）。
      if (session.clientBridge) {
        session.setClientBridge(session.clientBridge);
      }
    },
    onLoopChange: async (loop) => {
      state.sessionControls = {
        ...state.sessionControls,
        loop,
      };
    },
    onPrimaryModeChange: (mode) => {
      const agent = state.agents.get(DEFAULT_AGENT_ID);
      agent?.eventBus?.emit(SKILL_GATE_MODE_EVENT, { primaryMode: mode });
    },
    onModeTransitionToBuild: () => {
      const agent = state.agents.get(DEFAULT_AGENT_ID);
      agent?.eventBus?.emit(SKILL_GATE_REARM_EVENT, {});
    },
    onPlanApprovalRequested: ({ planFilePath, title }) => {
      emitEvent({
        projectId: state.projectId,
        agentId: DEFAULT_AGENT_ID,
        sessionId: state.agents.get(DEFAULT_AGENT_ID)?.sessionId ?? null,
        event: {
          type: "plan-approval-requested",
          planFilePath,
          title,
        },
      });
    },
  });
}

function respond(id, result) {
  process.stdout.write(
    `${JSON.stringify({ kind: "response", id, ok: true, result })}\n`,
  );
}

function respondError(id, error) {
  process.stdout.write(
    `${JSON.stringify({ kind: "response", id, ok: false, error })}\n`,
  );
}

function emitEvent(payload) {
  process.stdout.write(
    `${JSON.stringify({ kind: "event", payload })}\n`,
  );
}

function emitContextUsage() {
  emitEvent({
    projectId: state.projectId,
    agentId: DEFAULT_AGENT_ID,
    sessionId: state.agents.get(DEFAULT_AGENT_ID)?.sessionId ?? null,
    event: {
      type: "context-usage",
      usedTokens: state.contextUsage.usedTokens,
      totalTokens: state.contextUsage.totalTokens,
      compressing: state.isCompressing,
    },
  });
}

function emitCompressionBoundary(status, errorMessage) {
  if (status === "compressing") {
    state.activeCompressionBoundaryId = randomUUID();
  }
  if (!state.activeCompressionBoundaryId) return;
  emitEvent({
    projectId: state.projectId,
    agentId: DEFAULT_AGENT_ID,
    sessionId: state.agents.get(DEFAULT_AGENT_ID)?.sessionId ?? null,
    event: {
      type: "compression-boundary",
      boundaryId: state.activeCompressionBoundaryId,
      status,
      ...(errorMessage ? { errorMessage } : {}),
    },
  });
}

function runtimeStateIsStreaming() {
  const agent = state.agents.get(DEFAULT_AGENT_ID);
  return agent?.session?.isStreaming === true;
}

function waitForAbortSettled(agent, timeoutMs = ABORT_SETTLE_TIMEOUT_MS) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
  });
  return Promise.race([
    agent.session.waitForIdle().finally(() => clearTimeout(timer)),
    timeout,
  ]);
}


function updateContextUsage() {
  const agent = state.agents.get(DEFAULT_AGENT_ID);
  if (!agent?.session) return;

  try {
    const raw = agent.session.getContextUsage?.() ?? { tokens: 0, contextWindow: 0 };
    state.contextUsage = { usedTokens: raw.tokens ?? 0, totalTokens: raw.contextWindow ?? 0 };
    emitContextUsage();
  } catch {
    // Session may not support context usage query yet — silently ignore
  }
}


async function performCompression() {
  if (state.isCompressing) return { ok: false, reason: "already-compressing" };
  const agent = state.agents.get(DEFAULT_AGENT_ID);
  if (!agent?.session) return { ok: false, reason: "runtime-not-ready" };
  if ((agent.session.messages?.length ?? 0) === 0) return { ok: false, reason: "empty-history" };

  state.isCompressing = true;
  emitContextUsage();
  emitCompressionBoundary("compressing");
  try {
    if (runtimeStateIsStreaming()) {
      await agent.session.abort({ reason: COMPRESSION_ABORT_REASON });
      await waitForAbortSettled(agent);
    }
    await agent.session.compact(
      undefined,
      resolvePlanCompactionOptions(
        state.sessionControls.primaryMode,
        state.sessionControls.activePlanFilePath,
      ),
    );
    emitCompressionBoundary("completed");
    try {
      await reinstatePlanModeContextAfterCompaction(agent.session);
    } catch (error) {
      process.stderr.write(`[sidecar] plan-mode context reinstate failed: ${error instanceof Error ? error.message : String(error)}\n`);
    }
    updateContextUsage();
    return { ok: true };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    process.stderr.write(`[sidecar] compaction failed: ${reason}\n`);
    emitCompressionBoundary("failed", reason);
    return { ok: false, reason };
  } finally {
    state.isCompressing = false;
    emitContextUsage();
    state.activeCompressionBoundaryId = null;
  }
}


