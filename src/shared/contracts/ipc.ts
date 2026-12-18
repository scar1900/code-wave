import type {
  BuiltinSkillToggles,
  ConfiguredModelRef,
  ContextCompressionConfig,
  GlobalModelDirectoryState,
  ProviderModelOption,
  ProjectMemoryConfig,
  SaveGlobalModelDirectoryInput,
  SessionModelOverrides,
  SupportedProvider,
  ThinkingLevel,
} from "@shared/types/provider";
import type { Locale } from "@shared/types/locale";
import type { ExternalSkillProviderToggles } from "@shared/contracts/skill-providers";

export type MarketplaceSourceType = "github" | "git" | "url" | "local";

export type MarketplaceListItem = {
  name: string;
  sourceType: MarketplaceSourceType;
  sourceUri: string;
  isDefault?: boolean;
};

export type MarketplacePluginAuthor = {
  name: string;
  email?: string;
};

export type MarketplacePluginItem = {
  id: string; // "name@marketplace"
  name: string;
  marketplace: string;
  description?: string;
  version?: string;
  author?: MarketplacePluginAuthor;
  homepage?: string;
  repository?: string;
  license?: string;
  keywords?: string[];
  category?: string;
  tags?: string[];
  mcpServers?: string[];
  mcpServerAuth?: Record<string, "authorized" | "unauthorized">;
  installed: boolean;
  enabled?: boolean; // 仅 installed=true 时有效
};

export type ListMarketplacesResult =
  | { ok: true; marketplaces: MarketplaceListItem[] }
  | { ok: false; reason: string };

export type ListMarketplacePluginsResult =
  | { ok: true; plugins: MarketplacePluginItem[] }
  | { ok: false; reason: string };

export type InstallMarketplacePluginInput = { pluginId: string };
export type UninstallMarketplacePluginInput = { pluginId: string; projectPath?: string };
export type SetMarketplacePluginEnabledInput = { pluginId: string; enabled: boolean };
export type AuthorizeMarketplacePluginInput = { pluginId: string; serverName: string };
export type AddMarketplaceInput = { source: string };
export type RemoveMarketplaceInput = { name: string };

export type RefreshMarketplacesResult =
  | { ok: true; updated: string[] }
  | { ok: false; reason: string };

export type McpServerEntry = {
  name: string;
  enabled: boolean;
  type: string;
  command?: string;
  url?: string;
};

export type GetMcpServersResult =
  | { ok: true; servers: McpServerEntry[] }
  | { ok: false; reason: string };

export type SetMcpServerEnabledInput = {
  serverName: string;
  enabled: boolean;
};

export type SetMcpServerEnabledResult =
  | { ok: true }
  | { ok: false; reason: string };

/** 远程 MCP 服务器的 OAuth 状态。不在此映射里的服务器不需要（或不支持）OAuth 授权 UI。 */
export type McpServerAuthState = "unauthorized" | "authorized" | "expired";

export type GetMcpAuthStatesInput = { serverNames: string[] };

export type GetMcpAuthStatesResult =
  | { ok: true; states: Record<string, McpServerAuthState> }
  | { ok: false; reason: string };

export type AuthorizeMcpServerInput = { serverName: string };

export type AuthorizeMcpServerResult =
  | { ok: true }
  | { ok: false; reason: string };

// ============================================================================
// Skill Gate (project skill auto-load + hard gate before side-effect tools)
//
// These literal unions are the single source of truth for skill-gate phases,
// origins and deny reasons across the sidecar evaluator, the runtime event
// contract, the session transcript parser and the renderer timeline.
// Consumers (src/sidecar/skill-gate-policy.ts, skill-gate-extension.ts) MUST
// import these types from here — never redefine the literal strings.
// ============================================================================

/** How a required skill was declared. */
export type SkillGateOrigin = "always-apply" | "project-instruction";

/**
 * Lifecycle phase of a skill under the gate.
 * - `discovered`: skill is visible via discovery (metadata only, never enters the main timeline).
 * - `required`: declared as a blocking precondition for side-effect tools.
 * - `loaded`: SKILL.md body was read by the host (trusted tool result) for the current loop.
 * - `denied`: a side-effect tool was blocked because the skill was not loaded.
 * - `stale`: the on-disk SKILL.md hash no longer matches the loaded evidence.
 */
export type SkillGatePhase = "discovered" | "required" | "loaded" | "denied" | "stale";

/** Structured deny reason returned when the gate blocks a tool call. */
export type SkillGateDenyCode = "SKILL_REQUIRED" | "SKILL_MISSING" | "SKILL_STALE";
export type RuntimeState =
  | "idle"
  | "ready"
  | "streaming"
  | "retrying"
  | "awaiting-approval"
  | "error";

/** 回合收尾原因：完成 / 手动停止 / 出错。sidecar、会话计时条目与时间线共用。 */
export type TurnEndReason = "completed" | "aborted" | "error";
export type ProjectId = string;
export type AgentId = string;

/**
 * 不透明、不可猜、不可复用的运行时句柄。
 * 由 main 在创建 runtime 时生成（crypto.randomUUID 派生），
 * renderer 持有，所有副作用命令必须回传。
 */
export type RuntimeHandle = string;

/**
 * 进程级唯一 ID，一个 sidecar 进程一个。
 * 即使两个 handle 指向同一项目，runtimeInstanceId 也不同。
 */
export type RuntimeInstanceId = string;

/**
 * 同一 handle 的 sidecar 被重启后 generation +1。
 * 旧 generation 的所有事件、响应、审批决策一律拒绝。
 */
export type RuntimeGeneration = number;

export const DEFAULT_AGENT_ID = "default";

export type AppPhase =
  | "project-unselected"
  | "provider-not-configured"
  | "runtime-initializing"
  | "session-restoring"
  | "ready"
  | "streaming"
  | "retrying"
  | "awaiting-approval"
  | "restore-failed"
  | "runtime-error";

export type PermissionCommandClass =
  | "read-shell"
  | "write-shell"
  | "patch-apply"
  | "tool-call";

export type ApprovalOptionKind =
  | "allow_once"
  | "allow_always"
  | "reject_once"
  | "reject_always";

export type PermissionDecision = "allow" | "deny";

export type ApprovalRequest = {
  // —— 完整作用域（main 注入）——
  handle: RuntimeHandle;
  generation: RuntimeGeneration;
  // —— 现有 ——
  requestId: string;
  toolCallId: string;
  toolName: string;
  commandClass: PermissionCommandClass;
  ruleKey: string;
  title: string;
  projectId: ProjectId;
  agentId: AgentId;
  sessionId: string | null;
  rawInput?: unknown;
  content?: Array<{ type: "content"; content: { type: "text"; text: string } }>;
  locations?: { path: string; line?: number }[];
};

export type RecentProjectRecord = {
  projectId: string;
  projectPath: string;
  lastOpenedAt: string;
  lastSessionId?: string;
};

export type SessionTitleSource = "first-user-message" | "fallback" | "custom";

export type SessionListItem = {
  sessionId: string;
  sessionFile: string;
  updatedAt: string;
  createdAt?: string;
  title: string;
  titleSource: SessionTitleSource;
  isCurrent: boolean;
};

export type ListProjectSessionsInput = {
  projectPath: string;
  projectId: string;
  currentSessionFile?: string | null;
};

export type ListProjectSessionsResult =
  | { ok: true; sessions: SessionListItem[] }
  | { ok: false; reason: string };

export type SessionTranscriptMessage = {
  role: "user" | "assistant";
  text: string;
};

export type ReadSessionTranscriptInput = {
  sessionFile: string;
};

export type ReadSessionTranscriptResult =
  | { ok: true; messages: SessionTranscriptMessage[] }
  | { ok: false; reason: string };

export type ReadSessionTranscriptEventsInput = {
  sessionFile: string;
};

export type ReadSessionTranscriptEventsResult =
  | { ok: true; events: RuntimeEventEnvelope[] }
  | { ok: false; reason: string };

export type RenameSessionInput = { sessionFile: string; title: string };

export type RenameSessionResult =
  | { ok: true }
  | { ok: false; reason: string };

export type InjectSessionInput = {
  sessionFile: string;
  focus?: string | null;
  injectedAt: number;
};

export type InjectSessionResult =
  | { ok: true; summary: string; sessionTitle: string }
  | { ok: false; reason: string };

export type InjectedSession = {
  id: string;
  sessionFile: string;
  sessionTitle: string;
  focus: string | null;
  summary: string;
  injectedAt: number;
  status: "injecting" | "injected" | "error";
  error?: string;
};

export type ReadSubagentTranscriptInput = {
  subagentId: string;
  parentToolCallId: string;
};

export type ReadSubagentTranscriptResult =
  | { ok: true; events: RuntimeEventEnvelope[] }
  | { ok: false; reason: string };

export type FollowUpSubagentInput = {
  handle: RuntimeHandle;
  subagentId: string;
  message: string;
  parentToolCallId?: string;
};

export type FollowUpSubagentResult =
  | { ok: true }
  | { ok: false; reason: string };

export type RestoreProjectSessionInput = {
  projectPath: string;
  projectId: string;
  sessionFile: string;
};

export type RestoreProjectSessionResult =
  | { ok: true; sessionFile: string }
  | {
      ok: false;
      reason: "missing-session-file" | "provider-not-configured" | "restore-failed" | "runtime-error" | "max-parallel-reached";
      detail?: string;
    };

export type OpenProjectResult =
  | { ok: true; projectPath: string }
  | { ok: false; reason: "cancelled" };

export type InitializeRuntimeInput = {
  projectPath: string;
  projectId: string;
  restoreSessionFile?: string | null;
  forceNewSession?: boolean;
};

export type InitializeRuntimeResult =
  | { ok: true; restoreStatus: "restored" | "fresh" }
  | {
      ok: false;
      reason:
        | "provider-not-configured"
        | "provider-bootstrap-failed"
        | "restore-failed";
      detail?: string;
    };

export type SlashCommandToken = {
  kind: "slash-command";
  id: string;
  commandName: string;
  displayLabel: string;
  source: "builtin" | "skill" | "extension" | "custom" | "mcp_prompt" | "file";
  inlineHint?: string;
};

export type SkillToken = {
  kind: "skill";
  id: string;
  commandName: string;
  displayLabel: string;
  filePath?: string;
};

export type AgentRoleToken = {
  kind: "agent-role";
  id: string;
  name: string;
  tokenType: "role" | "agent";
  source: "runtime-role" | "bundled-agent" | "user-agent" | "project-agent";
  description?: string;
};

export type ComposerSegment =
  | { kind: "text"; id: string; text: string }
  | SlashCommandToken
  | SkillToken
  | AgentRoleToken;

export type SlashCatalogItem = {
  name: string;
  aliases?: string[];
  description?: string;
  source: "builtin" | "skill" | "extension" | "custom" | "mcp_prompt" | "file";
  inlineHint?: string;
  subcommands?: Array<{ name: string; description?: string; usage?: string }>;
  availability: "available" | "disabled";
  disabledReason?: string;
  path?: string;
};

export type RoleAgentCatalogItem = {
  name: string;
  kind: "role" | "agent";
  source: "runtime-role" | "bundled-agent" | "user-agent" | "project-agent";
  description?: string;
  availability: "available" | "disabled";
  disabledReason?: string;
};

export type PrimarySessionMode = "build" | "plan";
export type ApprovalPolicyUi = "approval" | "yolo";

export type SessionControlsState = {
  primaryMode: PrimarySessionMode;
  goal: {
    enabled: boolean;
    objective: string | null;
    tokenBudget?: number;
  };
  loop: {
    enabled: boolean;
    prompt: string | null;
    limitLabel: string | null;
  };
  approvalPolicy: ApprovalPolicyUi;
  activePlanFilePath: string | null;
};

export type ComposerCatalogResult =
  | {
      ok: true;
      slashCommands: SlashCatalogItem[];
      roleAgents: RoleAgentCatalogItem[];
      sessionControls: SessionControlsState;
    }
  | { ok: false; reason: string };

export type SetSessionModeInput = {
  primaryMode: PrimarySessionMode;
};

export type SetSessionGoalInput = {
  enabled: boolean;
  objective?: string;
  tokenBudget?: number;
};

export type SetSessionLoopInput = {
  enabled: boolean;
  prompt?: string;
  limitLabel?: string | null;
};

export type SetApprovalPolicyInput = {
  policy: ApprovalPolicyUi;
};

export type AppStatus = {
  projectId: ProjectId | null;
  activeProjectPath: string | null;
  currentAgentId: AgentId;
  currentSessionId: string | null;
  lastSessionFile: string | null;
  restoreTargetSessionFile: string | null;
  runtimeState: RuntimeState;
  appPhase: AppPhase;
  pendingApproval: ApprovalRequest | null;
  lastError: string | null;
  lastSidecarStderr: string | null;
  retryAttempt: number | null;
  retryMaxAttempts: number | null;
  sessionControls: SessionControlsState;
  modelOverrides: SessionModelOverrides;
};
/**
 * Write lock token —— main 在 grant 时生成，sidecar 回传 token 字符串即可。
 * 不透明字符串；sidecar 不解析其内部结构。
 */
export type WriteLockToken = string;

/**
 * Write lock request id —— sidecar 在 emit `write-lock-requested` 时生成。
 * main 用它匹配 `resolveWriteLock` 的回复。
 */
export type WriteLockRequestId = string;

export type RuntimeEvent =
  | { type: "status"; runtimeState: RuntimeState; detail?: string; retryAttempt?: number; retryMaxAttempts?: number; turnEnd?: { reason: TurnEndReason; final: boolean } }
  | { type: "text-delta"; delta: string; contentIndex?: number }
  | { type: "user-message"; text: string }
  | { type: "image-generated"; b64: string; mimeType: string; cachedPath: string }
  | { type: "thinking-start"; contentIndex: number }
  | { type: "thinking-delta"; contentIndex: number; delta: string }
  | { type: "thinking-end"; contentIndex: number }
  | { type: "session-opened"; sessionId: string; sessionFile?: string; modelOverrides: SessionModelOverrides }
  | {
      type: "tool-start";
      toolName: string;
      toolCallId: string;
      args: unknown;
      intent?: string;
      contentIndex?: number;
    }
  | {
      type: "tool-end";
      toolName: string;
      toolCallId: string;
      isError: boolean;
      result?: unknown;
      /** true = 工具已返回但其后台工作仍在进行（task 异步注册，SDK
       *  details.async.state === "running"）。消费端不得据此设子代理终态。 */
      background?: boolean;
    }
  | {
      type: "approval-requested";
      request: ApprovalRequest;
    }
  | {
      type: "mcp-auth-status";
      serverName: string;
      state: "started" | "browser-open" | "exchanging" | "success" | "error";
      url?: string;
      detail?: string;
    }
  | {
      type: "provider-auth-status";
      provider: SupportedProvider;
      state: "started" | "browser-open" | "exchanging" | "success" | "error";
      url?: string;
      detail?: string;
    }
  | {
      type: "context-usage";
      usedTokens: number;
      totalTokens: number;
      compressing?: boolean;
    }
  | {
      type: "subagent-lifecycle";
      subagentId: string;
      status: "started" | "completed" | "failed" | "aborted";
      agent: string;
      agentSource?: string;
      parentToolCallId?: string;
      sessionFile?: string;
      description?: string;
      index: number;
    }
  | {
      type: "subagent-progress";
      subagentId: string;
      agent: string;
      agentSource?: string;
      parentToolCallId?: string;
      sessionFile?: string;
      index: number;
      task?: string;
      status: "pending" | "running" | "completed" | "failed" | "aborted";
      lastIntent?: string;
      currentTool?: string;
      currentToolArgs?: string;
      toolCount: number;
      requests: number;
      tokens: number;
      contextTokens?: number;
      contextWindow?: number;
      detached?: boolean;
    }
  | {
      type: "subagent-follow-up";
      subagentId: string;
      message: string;
      parentToolCallId?: string;
    }
  | {
      type: "plan-approval-requested";
      planFilePath: string;
      title: string;
    }
  // Only used to restore persisted custom messages from a session
  // transcript; the sidecar never broadcasts this live.
  | { type: "session-context-injected"; injectedSession: InjectedSession }
  | {
      type: "compression-boundary";
      boundaryId: string;
      status: "compressing" | "completed" | "failed";
      errorMessage?: string;
    }
  // —— L2 write lock —— main 在 forwarder 里拦截，不 forward 给 renderer。
  | {
      type: "write-lock-requested";
      requestId: WriteLockRequestId;
      toolCallId: string;
      commandClass: PermissionCommandClass;
    }
  | { type: "write-lock-released"; token: WriteLockToken }
  | { type: "write-lock-cancelled"; requestId: WriteLockRequestId }
  | {
      type: "skill-state";
      phase: SkillGatePhase;
      skillName: string;
      origin?: SkillGateOrigin;
      sourcePath?: string;
      contentHash?: string;
      denyCode?: SkillGateDenyCode;
      toolName?: string;
      message?: string;
    };

/**
 * 业务字段 —— sidecar 和持久化层构造的 raw envelope。
 * main 的 IPC forwarder 在转发给 renderer 前注入 `RuntimeEventEnvelope` 的 4 个身份字段。
 */
export type RuntimeEventEnvelopeCore = {
  projectId: ProjectId;
  agentId: AgentId;
  sessionId: string | null;
  event: RuntimeEvent;
  parentToolCallId?: string;
  /** 子代理原始事件的唯一注册表 ID（SDK AgentRegistry 分配）。
   *  仅 task:subagent:event 通道转发的事件携带，用于在 renderer 路由到唯一子代理卡片。
   *  lifecycle/progress 事件的身份在 event.subagentId 内，顶层不重复携带。 */
  subagentId?: string;
};

export type RuntimeEventEnvelope = {  // —— 可信身份（main 注入，renderer 不信任自己算出来的值）——
  handle: RuntimeHandle;
  runtimeInstanceId: RuntimeInstanceId;
  generation: RuntimeGeneration;
  eventSeq: number;                    // 该 handle 内单调递增
  /** 事件发生时间（epoch ms）。live 由 main 注入；历史回放由会话条目 timestamp 填充。 */
  at?: number;
  // —— 业务字段（与 RuntimeEventEnvelopeCore 相同）——
  projectId: ProjectId;
  agentId: AgentId;
  sessionId: string | null;
  event: RuntimeEvent;
  parentToolCallId?: string;
  subagentId?: string;
  sessionControls?: SessionControlsState;
};

export type SendMessageResult =
  | { ok: true }
  | { ok: false; reason: string };

export type AttachmentCategory = "file" | "folder" | "image-inline" | "image-ref";

export const IMAGE_SIZE_LIMIT = 5 * 1024 * 1024;

export type AttachmentStat = {
  // Clipboard pixels have no backing file.
  path: string | null;
  basename: string;
  category: AttachmentCategory;
  mime?: string;
  sizeBytes: number;
  imageData?: string;
};

export type Attachment = AttachmentStat & { id: string };

export type ImageContent = {
  type: "image";
  data: string;
  mimeType: string;
};

export type PickAttachmentsInput = {
  multiple?: boolean;
  includeDirs?: boolean;
};

export type PickAttachmentsResult =
  | { ok: true; paths: string[] }
  | { ok: false; reason: string };

export type StatAttachmentsInput = {
  paths: string[];
};

export type StatAttachmentsResult =
  | { ok: true; stats: AttachmentStat[]; failedPaths?: string[] }
  | { ok: false; reason: string };

export type SendMessageInput = {
  input: string;
  images?: ImageContent[];
  thinkingLevel?: ThinkingLevel;
  streamingBehavior?: StreamingBehavior;
};

export type StreamingBehavior = "steer" | "followUp";

export type GenerateImageInput = {
  prompt: string;
  providerId: string;
  /** 当前选中的模型 ID，作为生图首选模型；上游不支持（400）时回退到内置默认模型链 */
  model?: string;
  /** 生图参考图（base64 图片数据），有值时走 /images/edits multipart 上传，无值时走 /images/generations */
  referenceImages?: ImageContent[];
};
export type GeneratedImage = {
  /** 无协议前缀的 base64 数据，渲染层拼成 `data:image/png;base64,{b64}` */
  b64: string;
  mimeType: string;
  /** 主进程落盘的缓存绝对路径，右键下载时优先从此复制 */
  cachedPath: string;
};
export type GenerateImageResult =
  | { ok: true; images: GeneratedImage[] }
  | { ok: false; reason: string };

/** main → sidecar：把一次生图 turn 记入会话转录（custom 条目，不进 LLM 上下文）。 */
export type RecordImageTurnInput = {
  prompt: string;
  providerId: string;
  images: Array<{ cachedPath: string; mimeType: string }>;
};
export type RecordImageTurnResult =
  | { ok: true; sessionFile: string | null }
  | { ok: false; reason: string };
export type SaveImageInput = {
  /** 主进程缓存路径；若存在则直接 copyFile，无需再传 b64 */
  cachedPath?: string;
  /** 当 cachedPath 缺失或复制失败时的回退源 */
  b64?: string;
  mimeType: string;
  suggestedName?: string;
};
export type SaveImageResult =
  | { ok: true; savedPath: string }
  | { ok: false; reason: string };

export type SetActiveModelRefInput = {
  activeModelRef: ConfiguredModelRef;
};

export type SetActiveModelRefResult =
  | { ok: true; switchedRuntime: boolean; modelOverrides: SessionModelOverrides }
  | { ok: false; reason: string };

export type SetPlanModelRefInput = {
  planModelRef: ConfiguredModelRef;
};

export type SetPlanModelRefResult =
  | { ok: true; switchedRuntime: boolean; modelOverrides: SessionModelOverrides }
  | { ok: false; reason: string };

export type ListProviderModelsInput = {
  providerId: string;
  provider: SupportedProvider;
  apiKey?: string;
  baseUrl: string;
};

/**
 * 启动 provider OAuth 授权（如 openai-codex 的 ChatGPT 订阅登录）。
 * 返回 ok 表示授权流程已开始；后续状态通过 `provider-auth-status` runtime event 推送。
 */
export type AuthorizeProviderOAuthInput = {
  provider: SupportedProvider;
};

export type AuthorizeProviderOAuthResult =
  | { ok: true }
  | { ok: false; reason: string };

export type GetCurrentGitBranchInput = {
  projectPath: string;
};

export type GetCurrentGitBranchResult =
  | {
      ok: true;
      branchName: string;
      isDetached: boolean;
      commitSha: string | null;
    }
  | {
      ok: false;
      reason: "not-a-git-repository" | "branch-unavailable";
      detail: string;
    };

export type GetProjectGitDiffInput = { projectPath: string };
export type CheckIsFileIgnoredInput = {
  projectPath: string;
  filePath: string;
};
export type CheckIsFileIgnoredResult =
  | { ok: true; isIgnored: boolean }
  | { ok: false; reason: "no-active-project" | "invalid-directory" |
      "not-a-git-repository" | "git-execution-failed"; detail: string };
export type GitDiffLine = {
  kind: "context" | "addition" | "deletion" | "meta";
  content: string;
  oldLine: number | null;
  newLine: number | null;
};
export type GitDiffHunk = {
  header: string;
  oldStart: number;
  newStart: number;
  lines: GitDiffLine[];
};
export type GitDiffFile = {
  oldPath: string | null;
  newPath: string | null;
  status: "modified" | "added" | "deleted" | "renamed";
  additions: number;
  deletions: number;
  hunks: GitDiffHunk[];
};
export type ProjectGitDiff = {
  branch: string | null;
  files: GitDiffFile[];
  additions: number;
  deletions: number;
};
export type GetProjectGitDiffResult =
  | { ok: true; diff: ProjectGitDiff }
  | { ok: false; reason: "no-active-project" | "invalid-directory" |
      "not-a-git-repository" | "git-execution-failed"; detail: string };

export type ReadProjectTextFileInput = { projectPath: string; filePath: string };
export type ReadProjectTextFileResult =
  | { ok: true; content: string }
  | { ok: false; reason: "missing-file" | "directory" | "binary" |
      "unsupported-encoding" | "oversized" | "permission-or-read-failure" |
      "outside-project" | "invalid-path"; detail: string };
export type ListProjectFilesInput = { projectPath: string };
export type ListProjectFilesResult =
  | { ok: true; files: string[] }
  | { ok: false; reason: string };
export type ShowProjectFileInFinderInput = { projectPath: string; filePath: string };
export type ShowProjectFileInFinderResult =
  | { ok: true }
  | { ok: false; reason: "invalid-path" | "missing-file" | "directory" | "outside-project" | "permission-or-read-failure"; detail: string };
export type InjectProjectFileInput = { projectPath: string; filePath: string };
export type InjectProjectFileResult =
  | { ok: true }
  | { ok: false; reason: string; detail?: string };

// ============================================================================
// Web Preview (右侧扩展栏 HTML/Web 预览 + 共享 Chrome DevTools 会话)
// ============================================================================

/** 预览来源：本地 HTML 文件或远程 Web URL */
export type PreviewSource =
  | { kind: "local-html"; projectPath: string; filePath: string }
  | { kind: "web-url"; url: string };

/** 预览页面的导航状态；页面本体由原生 WebContentsView 直接显示 */
export type PreviewSnapshot = {
  previewId: string;
  url: string;
  title: string;
  canGoBack: boolean;
  canGoForward: boolean;
  loading: boolean;
};

/** 预览页面上某个元素的结构化描述（元素拾取器用） */
export type PreviewElementDescription = {
  text: string;
  selector: string;
  tagName: string;
  url: string;
};

/** 通用结果包装：ok 分支交叉合并调用方字段，fail 分支携带 reason */
export type PreviewResult<T> = ({ ok: true } & T) | { ok: false; reason: string; detail?: string };

/** 预览页面控制台错误/异常条目 */
export type PreviewConsoleEntry = { level: "error" | "exception"; text: string; url?: string; line?: number };

/** 预览页面网络请求失败条目 */
export type PreviewNetworkFailure = { method: string; url: string; errorText?: string; status?: number };

/** 预览浏览器广播给 renderer 的事件 */
export type WebPreviewEvent =
  | { type: "snapshot-updated"; preview: PreviewSnapshot }
  | { type: "element-picked"; previewId: string; description: PreviewElementDescription }
  | { type: "console"; previewId: string; entry: PreviewConsoleEntry }
  | { type: "network-failure"; previewId: string; failure: PreviewNetworkFailure }
  | { type: "closed"; previewId: string }
  | { type: "fullscreen-changed"; previewId: string; fullscreen: boolean }
  | { type: "find-requested"; previewId: string }
  | {
      type: "found-in-page";
      previewId: string;
      activeMatchOrdinal: number;
      matches: number;
    };

export type SetWebPreviewBoundsInput = {
  previewId: string;
  bounds: { x: number; y: number; width: number; height: number };
};
export type SetWebPreviewActiveInput = {
  previewId: string;
  active: boolean;
  elementPickerEnabled: boolean;
};
export type SetWebPreviewFullscreenInput = {
  previewId: string;
  fullscreen: boolean;
};
export type FindInWebPreviewInput = {
  previewId: string;
  text: string;
  forward?: boolean;
  findNext?: boolean;
};

export type OpenWebPreviewResult = PreviewResult<{ preview: PreviewSnapshot }>;
export type NavigateWebPreviewResult = PreviewResult<{ preview: PreviewSnapshot }>;
export type ControlWebPreviewResult = PreviewResult<{ preview: PreviewSnapshot }>;
export type GetWebPreviewDiagnosticsResult = PreviewResult<{ consoleEntries: PreviewConsoleEntry[]; networkFailures: PreviewNetworkFailure[] }>;

/** 预览浏览器进程状态 */
export type PreviewBrowserStatus =
  | { state: "not-started" }
  | { state: "running"; port: number }
  | { state: "unavailable"; reason: string; detail?: string };

export type GetPreviewBrowserStatusResult = PreviewResult<{
  status: PreviewBrowserStatus;
  electronCdpUrl: string | null;
  uvxAvailable: boolean;
}>;
export type InstallPreviewMcpPresetResult = PreviewResult<{ server: string }>;

export interface CodeWaveApi {
  openProjectDirectory(): Promise<OpenProjectResult>;
  getAppStatus(): Promise<AppStatus>;
  getCurrentGitBranch(input: GetCurrentGitBranchInput): Promise<GetCurrentGitBranchResult>;
  initializeRuntime(input: InitializeRuntimeInput): Promise<InitializeRuntimeResult>;
  startNewSession(): Promise<{ ok: true } | { ok: false; reason: string }>;
  sendMessage(handle: RuntimeHandle, input: SendMessageInput): Promise<SendMessageResult>;
  getPathForFile(file: File): string;
  getPastedFilePaths(): string[];
  pickAttachments(input: PickAttachmentsInput): Promise<PickAttachmentsResult>;
  statAttachments(input: StatAttachmentsInput): Promise<StatAttachmentsResult>;
  subscribeRuntimeEvents(listener: (event: RuntimeEventEnvelope) => void): () => void;
  subscribeActiveHandleChanged(
    listener: (payload: {
      handle: RuntimeHandle | null;
      status?: RuntimeStatusSnapshot;
    }) => void,
  ): () => void;
  getModelDirectory(): Promise<GlobalModelDirectoryState>;
  saveModelDirectory(
    input: SaveGlobalModelDirectoryInput,
  ): Promise<GlobalModelDirectoryState | { ok: false; reason: string }>;
  setActiveModelRef(handle: RuntimeHandle, input: SetActiveModelRefInput): Promise<SetActiveModelRefResult>;
  setPlanModelRef(handle: RuntimeHandle, input: SetPlanModelRefInput): Promise<SetPlanModelRefResult>;
  listProviderModels(input: ListProviderModelsInput): Promise<ProviderModelOption[]>;
  authorizeProviderOAuth(input: AuthorizeProviderOAuthInput): Promise<AuthorizeProviderOAuthResult>;
  openRecentProject(projectPath: string): Promise<{ ok: true; projectPath: string }>;
  getRecentProjects(): Promise<RecentProjectRecord[]>;
  getArchivedProjects(): Promise<RecentProjectRecord[]>;
  archiveRecentProject(projectPath: string): Promise<{ ok: true } | { ok: false; reason: string }>;
  unarchiveRecentProject(projectPath: string): Promise<{ ok: true } | { ok: false; reason: string }>;
  resolveApproval(handle: RuntimeHandle, input: {
    requestId: string;
    decision: ApprovalOptionKind;
    feedback?: string;
  }): Promise<{ ok: true } | { ok: false; reason: string }>;
  listProjectSessions(input: ListProjectSessionsInput): Promise<ListProjectSessionsResult>;
  restoreProjectSession(input: RestoreProjectSessionInput): Promise<RestoreProjectSessionResult>;
  readSessionTranscript(input: ReadSessionTranscriptInput): Promise<ReadSessionTranscriptResult>;
  readSessionTranscriptEvents(
    input: ReadSessionTranscriptEventsInput,
  ): Promise<ReadSessionTranscriptEventsResult>;
  renameSession(input: RenameSessionInput): Promise<RenameSessionResult>;
  injectSession(input: InjectSessionInput): Promise<InjectSessionResult>;
  getUiPreferences(): Promise<
    | {
        ok: true;
        locale: Locale;
        lastView: "chat" | "settings" | "marketplace";
        lastProjectId?: string;
        composerApprovalPolicy?: ApprovalPolicyUi;
        /** 用户代理设置;空串 = 直连。 */
        proxyUrl: string;
      }
    | { ok: false; reason: string }
  >;
  setUiPreferences(input: {
    locale?: Locale;
    lastView?: "chat" | "settings" | "marketplace";
    lastProjectId?: string;
    composerApprovalPolicy?: ApprovalPolicyUi;
    /** undefined = 不修改;空串 = 清除/直连;非空必须以 http:// 或 https:// 开头。 */
    proxyUrl?: string;
  }): Promise<{ ok: true } | { ok: false; reason: string }>;
  getComposerCatalog(): Promise<ComposerCatalogResult>;
  setSessionMode(handle: RuntimeHandle, input: SetSessionModeInput): Promise<{ ok: true; sessionControls: SessionControlsState } | { ok: false; reason: string }>;
  setSessionGoal(handle: RuntimeHandle, input: SetSessionGoalInput): Promise<{ ok: true; sessionControls: SessionControlsState } | { ok: false; reason: string }>;
  setSessionLoop(handle: RuntimeHandle, input: SetSessionLoopInput): Promise<{ ok: true; sessionControls: SessionControlsState } | { ok: false; reason: string }>;
  setApprovalPolicy(handle: RuntimeHandle, input: SetApprovalPolicyInput): Promise<{ ok: true; sessionControls: SessionControlsState } | { ok: false; reason: string }>;
  abortCurrentTurn(handle: RuntimeHandle): Promise<{ ok: true } | { ok: false; reason: string }>;
  getExternalSkillProviders(): Promise<
    | { ok: true; toggles: ExternalSkillProviderToggles }
    | { ok: false; reason: string }
  >;
  setExternalSkillProviders(input: {
    toggles: Partial<ExternalSkillProviderToggles>;
  }): Promise<
    | { ok: true; toggles: ExternalSkillProviderToggles }
    | { ok: false; reason: string }
  >;
  listMarketplaces(): Promise<ListMarketplacesResult>;
  listMarketplacePlugins(): Promise<ListMarketplacePluginsResult>;
  installMarketplacePlugin(
    input: InstallMarketplacePluginInput,
  ): Promise<{ ok: true } | { ok: false; reason: string }>;
  uninstallMarketplacePlugin(
    input: UninstallMarketplacePluginInput,
  ): Promise<{ ok: true } | { ok: false; reason: string }>;
  setMarketplacePluginEnabled(
    input: SetMarketplacePluginEnabledInput,
  ): Promise<{ ok: true } | { ok: false; reason: string }>;
  authorizeMarketplacePlugin(
    input: AuthorizeMarketplacePluginInput,
  ): Promise<{ ok: true } | { ok: false; reason: string }>;
  addMarketplace(
    input: AddMarketplaceInput,
  ): Promise<{ ok: true } | { ok: false; reason: string }>;
  removeMarketplace(
    input: RemoveMarketplaceInput,
  ): Promise<{ ok: true } | { ok: false; reason: string }>;
  refreshMarketplaces(): Promise<RefreshMarketplacesResult>;
  reloadPlugins(handle: RuntimeHandle): Promise<{ ok: true } | { ok: false; reason: string }>;
  relaunchApp(): Promise<{ ok: true }>;
  getMcpServers(): Promise<GetMcpServersResult>;
  setMcpServerEnabled(input: SetMcpServerEnabledInput): Promise<SetMcpServerEnabledResult>;
  getMcpAuthStates(input: GetMcpAuthStatesInput): Promise<GetMcpAuthStatesResult>;
  authorizeMcpServer(input: AuthorizeMcpServerInput): Promise<AuthorizeMcpServerResult>;
  openExternal(url: string): Promise<void>;
  getContextCompressionConfig(projectPath: string): Promise<ContextCompressionConfig>;
  setContextCompressionConfig(
    projectPath: string,
    config: ContextCompressionConfig,
  ): Promise<{ ok: true } | { ok: false; reason: string }>;
  getProjectMemoryConfig(projectPath: string): Promise<ProjectMemoryConfig>;
  setProjectMemoryConfig(
    projectPath: string,
    config: ProjectMemoryConfig,
  ): Promise<{ ok: true } | { ok: false; reason: string }>;
  compressContext(handle: RuntimeHandle): Promise<{ ok: true } | { ok: false; reason: string }>;
  readSubagentTranscript(
    input: ReadSubagentTranscriptInput,
  ): Promise<ReadSubagentTranscriptResult>;
  followUpSubagent(input: FollowUpSubagentInput): Promise<FollowUpSubagentResult>;
  getBuiltinSkillToggles: (projectPath: string) => Promise<
    | { ok: true; toggles: BuiltinSkillToggles }
    | { ok: false; reason: string }
  >;
  setBuiltinSkillToggles: (
    projectPath: string,
    input: { toggles: Partial<BuiltinSkillToggles> },
  ) => Promise<
    | { ok: true; toggles: BuiltinSkillToggles }
    | { ok: false; reason: string }
  >;
  getProjectGitDiff(input: GetProjectGitDiffInput): Promise<GetProjectGitDiffResult>;
  checkIsFileIgnored(input: CheckIsFileIgnoredInput): Promise<CheckIsFileIgnoredResult>;
  readProjectTextFile(input: ReadProjectTextFileInput): Promise<ReadProjectTextFileResult>;
  setActiveRuntime(handle: RuntimeHandle): Promise<{ ok: true } | { ok: false; reason: string }>;
  generateImage(input: GenerateImageInput): Promise<GenerateImageResult>;
  saveImageAsset(input: SaveImageInput): Promise<SaveImageResult>;
  listRuntimeStatuses(): Promise<RuntimeStatusEntry[]>;
  /** L3: 新建会话（带 workspace mode） */
  startNewSessionWithMode(input: RuntimeNewSessionInput): Promise<{ ok: true } | { ok: false; reason: string }>;
  /** L3: 关闭并收口 runtime */
  finalizeRuntime(input: RuntimeFinalizeInput): Promise<RuntimeFinalizeResult>;
  /** L3: 列出待合并的 isolation records */
  listPendingIsolationRecords(input: ListPendingIsolationRecordsInput): Promise<ListPendingIsolationRecordsResult>;
  listProjectFiles(input: ListProjectFilesInput): Promise<ListProjectFilesResult>;
  showProjectFileInFinder(input: ShowProjectFileInFinderInput): Promise<ShowProjectFileInFinderResult>;
  injectProjectFile(input: InjectProjectFileInput): Promise<InjectProjectFileResult>;
  /** L3: 合并 isolation records */
  mergeIsolationRecords(input: MergeIsolationRecordsInput): Promise<MergeIsolationRecordsResult>;
  /** Web Preview：打开本地 HTML 或 Web URL 预览 */
  openWebPreview(input: PreviewSource): Promise<OpenWebPreviewResult>;
  navigateWebPreview(input: { previewId: string; url: string }): Promise<NavigateWebPreviewResult>;
  setWebPreviewActive(input: SetWebPreviewActiveInput): Promise<PreviewResult<object>>;
  setWebPreviewFullscreen(input: SetWebPreviewFullscreenInput): Promise<PreviewResult<object>>;
  controlWebPreview(input: { previewId: string; action: "back" | "forward" | "reload" }): Promise<ControlWebPreviewResult>;
  setWebPreviewBounds(input: SetWebPreviewBoundsInput): Promise<PreviewResult<object>>;
  findInWebPreview(input: FindInWebPreviewInput): Promise<PreviewResult<object>>;
  stopFindInWebPreview(input: { previewId: string }): Promise<PreviewResult<object>>;
  getWebPreviewDiagnostics(input: { previewId: string }): Promise<GetWebPreviewDiagnosticsResult>;
  getPreviewBrowserStatus(): Promise<GetPreviewBrowserStatusResult>;
  closeWebPreview(input: { previewId: string }): Promise<PreviewResult<object>>;
  installPreviewMcpPreset(input: { preset: "chrome-devtools" | "playwright" }): Promise<InstallPreviewMcpPresetResult>;
  subscribeWebPreviewEvents(listener: (event: WebPreviewEvent) => void): () => void;
}

/**
 * L2：单个存活 runtime 的实时状态快照。
 * main 在 listRuntimeStatuses 时返回；renderer 用它驱动 SessionList 的活跃区/loading 标记。
 */
/** Narrow status snapshot carried in runtimeActiveHandleChanged broadcasts.
 *  Only includes fields setActiveSession actually consumes. */
export type RuntimeStatusSnapshot = {
  runtimeState: RuntimeState;
  appPhase: AppPhase;
  projectId?: ProjectId;
  sessionId?: string | null;
  modelOverrides: SessionModelOverrides;
  /** Carried so the renderer can reconcile the global composer policy with the runtime's actual policy. */
  approvalPolicy?: "approval" | "yolo";
};

export type RuntimeStatusEntry = {
  handle: RuntimeHandle;
  runtimeState: RuntimeState;
  appPhase: AppPhase;
  lifecycle: RuntimeLifecycleLite;
  projectId: ProjectId;
  sessionId: string | null;
  sessionFile: string | null;
  sessionTitle: string | null;
  modelOverrides: SessionModelOverrides;
  /** L3: workspace metadata（不暴露 baseline / absolute cwd / patch 内容） */
  workspaceMode: SessionWorkspaceMode;
  isolationMetadata: IsolationMetadata | null;
};

// ============================================================================
// L3: 多会话并行编码 —— workspace mode / isolation / merge contract
// ============================================================================

/** 会话工作区模式 */
export type SessionWorkspaceMode = "shared-write" | "isolated-write" | "read-only";

/** SDK isolation 后端信息 */
export type IsolationBackendInfo = {
  backend: string;
  fellBack: boolean;
  fallbackReason: string | null;
};

/** Isolation 变更状态 */
export type IsolationChangeState =
  | { state: "none" }
  | { state: "finalizing" }
  | { state: "pending-merge"; branchName?: string; nestedPatchCount: number }
  | { state: "no-changes" }
  | { state: "recoverable-error"; reason: string };

/** 单个 runtime 的隔离元数据（不暴露 baseline / absolute cwd / patch 内容） */
export type IsolationMetadata = {
  workspaceMode: SessionWorkspaceMode;
  backendInfo: IsolationBackendInfo | null;
  changeState: IsolationChangeState;
  taskId: string | null;
  description: string | null;
};

/** runtime:new-session 的输入 */
export type RuntimeNewSessionInput = {
  workspaceMode: SessionWorkspaceMode;
};

/** 关闭并收口单个 runtime */
export type RuntimeFinalizeInput = {
  handle: RuntimeHandle;
};

/** 收口结果 */
export type RuntimeFinalizeResult =
  | { ok: true; changeState: IsolationChangeState }
  | { ok: false; reason: string };

/** 待合并的 isolation record 摘要 */
export type PendingIsolationRecord = {
  taskId: string;
  description: string | null;
  branchName: string;
  nestedPatchCount: number;
  backend: string;
  workspaceMode: SessionWorkspaceMode;
  createdAt: string;
  sessionTitle: string | null;
};

/** 列出待合并的 isolation records */
export type ListPendingIsolationRecordsInput = {
  projectPath: string;
};

export type ListPendingIsolationRecordsResult =
  | { ok: true; records: PendingIsolationRecord[] }
  | { ok: false; reason: string };

/** 合并指定的 isolation records */
export type MergeIsolationRecordsInput = {
  projectPath: string;
  taskIds: string[];
};

/** 合并结果 —— 判别联合，保留 SDK 的所有分支 */
export type MergeIsolationRecordsResult =
  | { ok: true; merged: string[]; state: "merged" }
  | { ok: false; reason: string; state: "failed" | "conflict" | "stashConflict"; detail?: string };

/**
 * 与 main 的 RuntimeLifecycle 对应的轻量字符串字面量联合。
 * 避免把 main 内部类型暴露到 shared。
 */
export type RuntimeLifecycleLite =
  | "creating"
  | "bootstrapping"
  | "ready"
  | "streaming"
  | "awaiting-approval"
  | "draining"
  | "disposed"
  | "error";

export const IPC_CHANNELS = {
  appGetStatus: "app:get-status",
  chatSendMessage: "chat:send-message",
  attachmentsPastePaths: "attachments:paste-paths",
  attachmentsPick: "attachments:pick",
  attachmentsStat: "attachments:stat",
  projectOpen: "project:open",
  projectOpenRecent: "project:open-recent",
  projectGetGitBranch: "project:get-git-branch",
  projectsRecentList: "projects:list-recent",
  projectsListArchived: "projects:list-archived",
  projectsArchive: "projects:archive",
  projectsUnarchive: "projects:unarchive",
  modelsGetDirectory: "models:get-directory",
  modelsSaveDirectory: "models:save-directory",
  modelsSetActiveModel: "models:set-active-model",
  modelsSetPlanModel: "models:set-plan-model",
  providersListModels: "providers:list-models",
  providersAuthorizeOAuth: "providers:authorize-oauth",
  runtimeResolveApproval: "runtime:resolve-approval",
  runtimeEvent: "runtime:event",
  runtimeActiveHandleChanged: "runtime:active-handle-changed",
  runtimeInitialize: "runtime:initialize",
  runtimeNewSession: "runtime:new-session",
  runtimeSetActive: "runtime:set-active",
  runtimeListStatuses: "runtime:list-statuses",
  sessionsListProject: "sessions:list-project",
  sessionsReadTranscript: "sessions:read-transcript",
  sessionsReadTranscriptEvents: "sessions:read-transcript-events",
  sessionsRename: "sessions:rename",
  sessionsInject: "sessions:inject",
  sessionsRestore: "sessions:restore",
  uiPreferencesGet: "ui-preferences:get",
  uiPreferencesSet: "ui-preferences:set",
  composerGetCatalog: "composer:get-catalog",
  runtimeSetSessionMode: "runtime:set-session-mode",
  runtimeSetSessionGoal: "runtime:set-session-goal",
  runtimeSetSessionLoop: "runtime:set-session-loop",
  runtimeSetApprovalPolicy: "runtime:set-approval-policy",
  runtimeAbortCurrentTurn: "runtime:abort-current-turn",
  externalSkillProvidersGet: "external-skill-providers:get",
  externalSkillProvidersSet: "external-skill-providers:set",
  marketplaceList: "marketplace:list",
  marketplaceListPlugins: "marketplace:list-plugins",
  marketplaceInstallPlugin: "marketplace:install-plugin",
  marketplaceUninstallPlugin: "marketplace:uninstall-plugin",
  marketplaceSetPluginEnabled: "marketplace:set-plugin-enabled",
  marketplaceAuthorizePlugin: "marketplace:authorize-plugin",
  marketplaceAdd: "marketplace:add",
  marketplaceRemove: "marketplace:remove",
  marketplaceRefresh: "marketplace:refresh",
  runtimeReloadPlugins: "runtime:reload-plugins",
  appRelaunch: "app:relaunch",
  mcpGetServers: "mcp:get-servers",
  mcpSetServerEnabled: "mcp:set-server-enabled",
  mcpGetAuthStates: "mcp:get-auth-states",
  mcpAuthorizeServer: "mcp:authorize-server",
  shellOpenExternal: "shell:open-external",
  contextCompressionGetConfig: "context-compression:get-config",
  contextCompressionSetConfig: "context-compression:set-config",
  contextCompressionCompress: "context-compression:compress",
  projectMemoryGetConfig: "project-memory:get-config",
  projectMemorySetConfig: "project-memory:set-config",
  readSubagentTranscript: "runtime:read-subagent-transcript",
  followUpSubagent: "runtime:follow-up-subagent",
  builtinSkillTogglesGet: "builtin-skill-toggles:get",
  builtinSkillTogglesSet: "builtin-skill-toggles:set",
  projectGetGitDiff: "project:get-git-diff",
  projectCheckIsFileIgnored: "project:check-is-file-ignored",
  projectReadTextFile: "project:read-text-file",
  imagesGenerate: "images:generate",
  imagesSave: "images:save",
  /** L3: workspace / isolation / merge */
  runtimeNewSessionWithMode: "runtime:new-session-with-mode",
  runtimeFinalize: "runtime:finalize",
  isolationListPending: "isolation:list-pending",
  isolationMerge: "isolation:merge",
  projectListFiles: 'project:list-files',
  projectShowFileInFinder: "project:show-file-in-finder",
  projectInjectFile: "project:inject-file",
  /** Web Preview (右侧扩展栏 HTML/Web 预览 + 共享 Chrome DevTools 会话) */
  webPreviewOpen: "web-preview:open",
  webPreviewNavigate: "web-preview:navigate",
  webPreviewControl: "web-preview:control",
  webPreviewSetBounds: "web-preview:set-bounds",
  webPreviewSetActive: "web-preview:set-active",
  webPreviewClose: "web-preview:close",
  webPreviewFind: "web-preview:find",
  webPreviewStopFind: "web-preview:stop-find",
  webPreviewSetFullscreen: "web-preview:set-fullscreen",
  webPreviewElementClick: "web-preview:element-click",
  webPreviewGetDiagnostics: "web-preview:get-diagnostics",
  webPreviewEvent: "web-preview:event",
  webPreviewSetPicker: "web-preview:set-picker",
  previewBrowserGetStatus: "preview-browser:get-status",
  previewInstallMcpPreset: "preview:install-mcp-preset",
} as const;
