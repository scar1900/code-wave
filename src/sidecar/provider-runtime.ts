import { OPENAI_COMPAT_DISCOVERY_DEFAULT_CONTEXT_WINDOW } from "@oh-my-pi/pi-catalog/provider-models/openai-compat";

export const OPENAI_COMPATIBLE_PROVIDER = "openai-compatible";

export function isOpenAiCompatibleProvider(provider: string): boolean {
  return provider === OPENAI_COMPATIBLE_PROVIDER;
}

export function normalizeProviderBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, "");
}
export type OpenAiCompatibleCompat = {
  supportsStrictMode: boolean;
  toolSchemaFlavor?: "moonshot-mfjs";
  /** Header 名，SDK 会用 session 派生的值注入到请求（用于 prompt cache / routing）。 */
  promptCacheSessionHeader?: string;
};

// 与上游 catalog 的 strict 白名单判定对齐（detectStrictModeSupport）：
// 只有确认支持 OpenAI strict 工具 schema 的 host 才开启 strict。
const STRICT_MODE_HOSTS = [
  "api.openai.com",
  "api.cerebras.ai",
  "api.together.xyz",
  "api.deepseek.com",
  "api.githubcopilot.com",
];
const STRICT_MODE_HOST_SUFFIXES = [".openai.azure.com", "openrouter.ai"];
// 与 catalog 的 moonshotNative host markers 对齐：Kimi/Moonshot 原生
// host 对 tools.function.parameters 校验更严格的 MFJS 子集，不支持
// strict 模式；模型面对全字段 required 的 schema 会给可空字段填占位符
// 字符串（如 task:"placeholder"），导致 todo init 反复失败。
const MOONSHOT_HOSTS = ["api.kimi.com", "api.moonshot.ai", "api.moonshot.cn"];

export function resolveOpenAiCompatibleCompat(baseUrl: string): OpenAiCompatibleCompat {
  const normalized = normalizeProviderBaseUrl(baseUrl);
  let hostname = "";
  try {
    hostname = new URL(normalized).hostname.toLowerCase();
  } catch {
    hostname = "";
  }
  if (!hostname) {
    return { supportsStrictMode: false };
  }
  if (MOONSHOT_HOSTS.some((host) => hostname.endsWith(host))) {
    return { supportsStrictMode: false, toolSchemaFlavor: "moonshot-mfjs" };
  }
  if (STRICT_MODE_HOSTS.includes(hostname) || STRICT_MODE_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) {
    return { supportsStrictMode: true };
  }
  return { supportsStrictMode: false };
}

/**
 * OpenAI 兼容模型的本地输出预算，也是请求里 max_tokens 的上限。SDK 发请求时取
 * min(该值, 端点钳制)：通用端点钳制到 64000，智谱 / Z.ai 的 GLM-5.2+ 与 Kimi K3
 * 原生端点直接采用模型值，所以这两个端点能拿到完整的 131072。
 * 旧的 16384 会把深度推理模型整段 reasoning 截断成 stopReason="length"，进而触发
 * SDK 的"不完整回复"恢复压缩。
 */
export const OPENAI_COMPATIBLE_MAX_TOKENS = 131072;

/** 输出预算占上下文窗口的最大比例：100% − 最高的自动压缩阈值 80%。 */
export const OPENAI_COMPATIBLE_MAX_TOKENS_WINDOW_RATIO = 0.2;

/** 旧默认值，作为下限保留：小窗口模型的请求与调高前完全一致。 */
export const OPENAI_COMPATIBLE_MIN_MAX_TOKENS = 16384;

/**
 * 输出预算不超过"自动压缩阈值之上"的那部分窗口。SDK 发请求前不按剩余窗口钳制
 * max_tokens，而 OpenAI 风格端点会把它计入上下文长度校验；预算过大时长会话在压缩
 * 触发之前就会 400。
 */
export function resolveOpenAiCompatibleMaxTokens(contextSize: number): number {
  if (!Number.isFinite(contextSize) || contextSize <= 0) {
    return OPENAI_COMPATIBLE_MAX_TOKENS;
  }
  return Math.max(
    OPENAI_COMPATIBLE_MIN_MAX_TOKENS,
    Math.min(
      OPENAI_COMPATIBLE_MAX_TOKENS,
      Math.floor(contextSize * OPENAI_COMPATIBLE_MAX_TOKENS_WINDOW_RATIO),
    ),
  );
}

export function normalizeOpenAiCompatibleBaseUrl(baseUrl: string): string {
  const normalized = normalizeProviderBaseUrl(baseUrl);
  return normalized.replace(
    /\/(?:v\d+\/)?(?:chat\/completions|completions|responses|models)$/i,
    "",
  );
}

export function getOpenAiCompatibleModelsEndpoints(baseUrl: string): string[] {
  const normalized = normalizeOpenAiCompatibleBaseUrl(baseUrl);
  if (!normalized) {
    throw new Error("Base URL is required for OpenAI-compatible providers.");
  }

  const candidates = normalized.endsWith("/v1")
    ? [`${normalized}/models`, `${normalized.slice(0, -3)}/models`]
    : [`${normalized}/v1/models`, `${normalized}/models`];

  return [...new Set(candidates.map((candidate) => candidate.replace(/([^:]\/)\/+/g, "$1")))];
}

export function createOpenAiCompatibleModelDefinition(
  provider: string,
  modelId: string,
  baseUrl: string,
  contextSize: number,
  supportsImage = false,
) {
  const normalizedModelId = modelId.trim();
  const normalizedBaseUrl = normalizeProviderBaseUrl(baseUrl);

  return {
    id: normalizedModelId,
    provider,
    name: normalizedModelId,
    api: "openai-completions" as const,
    baseUrl: normalizedBaseUrl,
    reasoning: true,
    input: supportsImage ? (["text", "image"] as const) : (["text"] as const),
    supportsTools: true,
    cost: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
    },
    contextWindow: contextSize,
    maxTokens: resolveOpenAiCompatibleMaxTokens(contextSize),
    compat: resolveOpenAiCompatibleCompat(normalizedBaseUrl),
  };
}

export type ApiRoutedApi = "openai-completions" | "openai-responses" | "anthropic-messages";

/**
 * 仅 opencode-go 兜底：bundled catalog 无同 api 模板时按持久化 api 合成定义。
 * openai 系与 createOpenAiCompatibleModelDefinition 同形状；anthropic-messages
 * 省略 compat（bundled anthropic 条目同样没有 compat 字段），maxTokens 默认
 * 65536 对齐 bundled anthropic 条目（qwen3.7-max）。
 */
export function createApiRoutedModelDefinition(
  provider: string,
  modelId: string,
  api: ApiRoutedApi,
  baseUrl: string,
  contextSize: number,
  supportsImage = false,
  maxTokens?: number,
  extraCompat?: { promptCacheSessionHeader?: string },
) {
  const normalizedModelId = modelId.trim();
  const normalizedBaseUrl = normalizeProviderBaseUrl(baseUrl);

  return {
    id: normalizedModelId,
    provider,
    name: normalizedModelId,
    api,
    baseUrl: normalizedBaseUrl,
    reasoning: true,
    input: supportsImage ? (["text", "image"] as const) : (["text"] as const),
    supportsTools: true,
    cost: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
    },
    contextWindow: contextSize,
    maxTokens: maxTokens ?? (api === "anthropic-messages" ? 65536 : resolveOpenAiCompatibleMaxTokens(contextSize)),
    ...(api === "anthropic-messages"
      ? {}
      : { compat: { ...resolveOpenAiCompatibleCompat(normalizedBaseUrl), ...(extraCompat ?? {}) } }),
  };
}

export function applyConfiguredModelFallback<
  TModel extends { id: string; name?: string },
>(
  configuredModelId: string,
  exactModel: TModel | undefined,
  providerFallbackModel: TModel | undefined,
): TModel | undefined {
  if (exactModel) {
    return exactModel;
  }

  if (!providerFallbackModel) {
    return undefined;
  }

  const normalizedModelId = configuredModelId.trim();
  if (!normalizedModelId) {
    return providerFallbackModel;
  }

  return {
    ...providerFallbackModel,
    id: normalizedModelId,
    name: normalizedModelId,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function parsePositiveSafeInteger(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? value : undefined;
  }

  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    return undefined;
  }

  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

export function resolveDiscoveredModelContextSize(
  metadata: unknown,
  catalogContextSize?: unknown,
): number {
  const metadataFields = [
    "contextWindow",
    "context_length",
    "context_window",
    "max_context_length",
    "max_model_len",
    "max_input_tokens",
  ];

  if (isPlainObject(metadata)) {
    for (const field of metadataFields) {
      const contextSize = parsePositiveSafeInteger(metadata[field]);
      if (contextSize !== undefined) {
        return contextSize;
      }
    }
  }

  return (
    parsePositiveSafeInteger(catalogContextSize) ??
    OPENAI_COMPAT_DISCOVERY_DEFAULT_CONTEXT_WINDOW
  );
}
