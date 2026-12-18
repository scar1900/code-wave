export type SupportedProvider =
  | "alibaba-coding-plan"
  | "anthropic"
  | "deepseek"
  | "google"
  | "kimi-code"
  | "minimax-code-cn"
  | "opencode-go"
  | "openai"
  | "openai-codex"
  | "openai-compatible"
  | "openrouter"
  | "xai"
  | "xiaomi-token-plan-cn"
  | "zhipu-coding-plan";

export type ThinkingLevel =
  | "off"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh";

export type ContextCompressionConfig = {
  autoThreshold: 0.6 | 0.7 | 0.8;
  appendOnlyContext?: boolean;
};

/** Sharpshooter 项目决策记忆开关；新会话装配时生效。 */
export type ProjectMemoryConfig = {
  enabled: boolean;
};

// Global model directory types (Task 1)

export type ConfiguredModelRecord = {
  id: string;
  modelName: string;
  modelLabel: string;
  contextSize: number;
  defaultThinkingLevel: ThinkingLevel;
  supportsImage?: boolean;
  /** 仅 opencode-go：模型端点类型（发现时由在线目录解析）。 */
  api?: string;
  /** 仅 opencode-go：模型最大输出 tokens（发现时的目录值）。 */
  maxTokens?: number;
};

export type ProviderInstanceRecord = {
  id: string;
  type: SupportedProvider;
  label: string;
  baseUrl: string;
  credentialAccount: string;
  models: ConfiguredModelRecord[];
};

export type ConfiguredModelRef = {
  providerId: string;
  modelId: string;
};

export type VisibleRouteGroup =
  | "default"
  | "smol"
  | "slow"
  | "plan"
  | "task"
  | "reviewer"
  | "browserUse";

export type GlobalModelRoutingConfig = {
  assignments: Partial<Record<VisibleRouteGroup, ConfiguredModelRef>>;
};

export type BuiltinSkillToggles = Record<string, boolean>;

/** Default max concurrent subagents spawned via the task tool. */
export const MAX_PARALLEL_SUBAGENTS_DEFAULT = 3;
export const MAX_PARALLEL_SUBAGENTS_MIN = 1;
export const MAX_PARALLEL_SUBAGENTS_MAX = 16;

/**
 * Normalize a user/config value for max parallel subagents.
 * Missing/invalid → default 3; out of range → clamp to 1–16.
 */
export function normalizeMaxParallelSubagents(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return MAX_PARALLEL_SUBAGENTS_DEFAULT;
  }
  const floored = Math.floor(value);
  if (floored < MAX_PARALLEL_SUBAGENTS_MIN) {
    return MAX_PARALLEL_SUBAGENTS_MIN;
  }
  if (floored > MAX_PARALLEL_SUBAGENTS_MAX) {
    return MAX_PARALLEL_SUBAGENTS_MAX;
  }
  return floored;
}

export type GlobalRuntimeConfigDocument = {
  version: 2;
  providers: ProviderInstanceRecord[];
  activeModelRef: ConfiguredModelRef | null;
  routing: GlobalModelRoutingConfig;
  mainAgentOrchestrator: boolean;
  /** Max concurrent subagents (task.maxConcurrency). Default 3. */
  maxParallelSubagents: number;
  contextCompression: ContextCompressionConfig;
  projectMemory: ProjectMemoryConfig;
  builtinSkillToggles?: Record<string, BuiltinSkillToggles>;
};

export type ProviderInstanceDraft = {
  id: string;
  type: SupportedProvider;
  label: string;
  baseUrl: string;
  apiKey?: string;
  models: ConfiguredModelRecord[];
};

export type GlobalModelDirectoryState = {
  ok: true;
  providers: Array<
    Omit<ProviderInstanceRecord, "credentialAccount"> & {
      hasStoredApiKey: boolean;
      /** OAuth 供应商（openai-codex）是否已有持久化 OAuth 凭据。 */
      hasOAuth: boolean;
    }
  >;
  activeModelRef: ConfiguredModelRef | null;
  routing: GlobalModelRoutingConfig;
  mainAgentOrchestrator: boolean;
  maxParallelSubagents: number;
  isConfigured: boolean;
};

export type SaveGlobalModelDirectoryInput = {
  providers: ProviderInstanceDraft[];
  activeModelRef: ConfiguredModelRef | null;
  routing: GlobalModelRoutingConfig;
  mainAgentOrchestrator: boolean;
  maxParallelSubagents: number;
};

export type ResolvedProviderInstance = {
  id: string;
  runtimeProviderKey: string;
  type: SupportedProvider;
  label: string;
  baseUrl: string;
  /** OAuth 供应商（如 openai-codex）没有 API key，由 SDK AuthStorage 持久化凭据。 */
  apiKey?: string;
  /** OAuth 供应商标记；API key 供应商不设置。 */
  auth?: "oauth";
  models: readonly ConfiguredModelRecord[];
};

export type ResolvedGlobalRuntimeConfig = {
  providers: ResolvedProviderInstance[];
  activeModelRef: ConfiguredModelRef;
  routing: GlobalModelRoutingConfig;
  mainAgentOrchestrator: boolean;
  maxParallelSubagents: number;
  contextCompression: ContextCompressionConfig;
  projectMemory: ProjectMemoryConfig;
};

/**
 * Per-session model overrides. `null` means "no manual override — inherit the
 * global default". The structure always carries both `build` and `plan`; we
 * never use `undefined` to represent business state.
 */
export type SessionModelOverrides = {
  build: ConfiguredModelRef | null;
  plan: ConfiguredModelRef | null;
};

export function createEmptySessionModelOverrides(): SessionModelOverrides {
  return { build: null, plan: null };
}

/**
 * Resolve the effective model ref for a given mode from a global model
 * directory plus optional session overrides.
 *
 * - build: `overrides?.build ?? directory.activeModelRef`
 * - plan:  `overrides?.plan ?? directory.routing.assignments.plan ?? (overrides?.build ?? directory.activeModelRef)`
 *
 * Returns only the ref; does NOT validate whether the ref still exists in the
 * provider/model directory. Callers must handle resolution failure with the
 * existing "keep current / fall back to first available model" strategy.
 */
export function resolveSessionModelRef(
  directory: Pick<GlobalModelDirectoryState, "activeModelRef" | "routing">,
  overrides: SessionModelOverrides | null | undefined,
  mode: "build" | "plan",
): ConfiguredModelRef | null {
  if (mode === "build") {
    return overrides?.build ?? directory.activeModelRef;
  }
  // plan
  return (
    overrides?.plan ??
    directory.routing.assignments.plan ??
    overrides?.build ??
    directory.activeModelRef
  );
}

export function createCredentialAccountKey(
  providerType: SupportedProvider,
  providerInstanceId: string,
): string {
  return `${providerType}:${providerInstanceId}`;
}

// Legacy routing shape retained for runtime-config-store project-scoped helpers.

export type ModelRouteRole = "smol" | "slow" | "plan";

export type ModelRouteEntry = {
  modelId: string;
  displayName: string;
  contextSize: number;
  thinkingLevel: ThinkingLevel;
};

export type ModelRoutingConfig = {
  enabled: boolean;
  roles: Partial<Record<ModelRouteRole, ModelRouteEntry>>;
};

export type ProviderModelOption = {
  id: string;
  label: string;
  contextSize: number;
  supportsImage?: boolean;
  api?: string;
  maxTokens?: number;
};
