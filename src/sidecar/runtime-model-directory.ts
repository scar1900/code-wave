import { ModelRegistry } from "@oh-my-pi/pi-coding-agent";
import { getBundledModel, getBundledModels } from "@oh-my-pi/pi-catalog/models";
import type { Model } from "@oh-my-pi/pi-ai"; // type-only，避免运行时顶层拉入 pi-ai registry
import type { OAuthCredentials, OAuthLoginCallbacks } from "@oh-my-pi/pi-ai/registry/oauth/types";
import type {
  ConfiguredModelRecord,
  ConfiguredModelRef,
  ResolvedGlobalRuntimeConfig,
  ResolvedProviderInstance,
} from "@shared/types/provider";
import {
  applyConfiguredModelFallback,
  createApiRoutedModelDefinition,
  createOpenAiCompatibleModelDefinition,
} from "./provider-runtime";

// openai-codex 的最小 OAuth provider definition。SDK 的 ProviderDefinition
// 约定 heavy OAuth 模块必须经 lazy thunk 动态加载（见
// @oh-my-pi/pi-ai/src/registry/openai-codex.ts），这里按相同模式在本地定义：
// login/refreshToken 只在真正被调用时才 import
// "@oh-my-pi/pi-ai/registry/oauth/openai-codex"，因此测试环境不会顶层解析
// pi-ai registry（其 eager 依赖会触发 Vite 解析 .md 失败）。
const OPENAI_CODEX_OAUTH_NAME = "ChatGPT Plus/Pro (Codex Subscription)";

function createCodexOAuthProviderDefinition(providerType: string) {
  if (providerType !== "openai-codex") {
    throw new Error(
      `Unsupported OAuth provider "${providerType}": only "openai-codex" has a sidecar OAuth registration`,
    );
  }
  return {
    id: "openai-codex",
    name: OPENAI_CODEX_OAUTH_NAME,
    login: async (callbacks: OAuthLoginCallbacks) => {
      // Static import cannot work: pulling the oauth module eagerly would drag
      // the pi-ai registry graph into every importer of this file (Vite test
      // env then fails parsing .md dialects). Lazy thunk matches SDK
      // ProviderDefinition contract.
      const { loginOpenAICodex } = await import("@oh-my-pi/pi-ai/registry/oauth/openai-codex");
      return loginOpenAICodex(callbacks);
    },
    refreshToken: async (credentials: OAuthCredentials) => {
      const { refreshOpenAICodexToken } = await import("@oh-my-pi/pi-ai/registry/oauth/openai-codex");
      return refreshOpenAICodexToken(credentials.refresh);
    },
  };
}

export type ResolvedRuntimeModel = {
  provider: ResolvedProviderInstance;
  model: ResolvedProviderInstance["models"][number];
};

export function buildModelLookup(providers: readonly ResolvedProviderInstance[]) {
  return new Map(
    providers.map((provider) => [
      provider.id,
      {
        provider,
        models: new Map(provider.models.map((model) => [model.id, model])),
      },
    ]),
  );
}

export function resolveConfiguredModelRef(
  lookup: ReturnType<typeof buildModelLookup>,
  ref: ConfiguredModelRef | null,
): ResolvedRuntimeModel | null {
  if (!ref) return null;
  const providerEntry = lookup.get(ref.providerId);
  const model = providerEntry?.models.get(ref.modelId);
  if (!providerEntry || !model) return null;
  return { provider: providerEntry.provider, model };
}

export function toRuntimeModelSelector(input: ResolvedRuntimeModel): string {
  return `${input.provider.runtimeProviderKey}/${input.model.modelName}`;
}

export function getActiveRuntimeModel(snapshot: ResolvedGlobalRuntimeConfig): ResolvedRuntimeModel | null {
  return resolveConfiguredModelRef(buildModelLookup(snapshot.providers), snapshot.activeModelRef);
}

function findCatalogModelTemplate(modelRegistry: ModelRegistry, providerType: string, modelName: string) {
  const exact = modelRegistry.find(providerType, modelName);
  if (exact) return exact;
  const available =
    typeof modelRegistry.getAvailable === "function" ? modelRegistry.getAvailable() : [];
  return available.find((entry) => entry.provider === providerType);
}

function toRegisteredCatalogModel(
  catalogModel: Model,
  provider: ResolvedProviderInstance,
  model: ConfiguredModelRecord,
  isOAuthProvider: boolean,
) {
  return {
    ...catalogModel,
    provider: provider.runtimeProviderKey,
    id: model.modelName,
    name: model.modelName,
    contextWindow: model.contextSize,
    // openai-codex 的 baseUrl 为空，保留 catalog model 的端点。
    baseUrl: isOAuthProvider ? catalogModel.baseUrl : provider.baseUrl || catalogModel.baseUrl,
    ...(model.supportsImage === true ? { input: ["text", "image"] as const } : {}),
    ...(provider.type === "opencode-go" && catalogModel.api !== "anthropic-messages"
      ? {
          compat: {
            ...catalogModel.compat,
            promptCacheSessionHeader: "x-opencode-session",
          },
        }
      : {}),
  };
}

function toOpencodeGoModelDefinition(
  provider: ResolvedProviderInstance,
  model: ConfiguredModelRecord,
  isOAuthProvider: boolean,
) {
  const api = model.api!;
  const exact = getBundledModel("opencode-go" as Parameters<typeof getBundledModel>[0], model.modelName);
  if (exact && exact.api === api) {
    return toRegisteredCatalogModel(exact, provider, model, isOAuthProvider);
  }
  const template = getBundledModels("opencode-go" as Parameters<typeof getBundledModels>[0])
    .find((entry) => entry.api === api);
  if (template) {
    const cloned = toRegisteredCatalogModel(template, provider, model, isOAuthProvider);
    return typeof model.maxTokens === "number" ? { ...cloned, maxTokens: model.maxTokens } : cloned;
  }
  if (api === "openai-completions" || api === "openai-responses" || api === "anthropic-messages") {
    return createApiRoutedModelDefinition(
      provider.runtimeProviderKey,
      model.modelName,
      api,
      provider.baseUrl,
      model.contextSize,
      model.supportsImage === true,
      model.maxTokens,
      { promptCacheSessionHeader: "x-opencode-session" },
    );
  }
  throw new Error(
    `OpenCode Go model ${model.modelName} has unsupported api "${api}" and no bundled template`,
  );
}

export function buildProviderRegistration(
  provider: ResolvedProviderInstance,
  modelRegistry: ModelRegistry,
) {
  // OAuth 供应商（openai-codex）凭据由 SDK AuthStorage 持久化，registration
  // 不携带 apiKey；SDK runtime-register 校验要求 models 带 apiKey 或 oauth，
  // 因此用局部 lazy definition 的 login/refreshToken 传 oauth 块（不手写
  // token，也不在顶层拉入 pi-ai registry）。
  const isOAuthProvider = provider.auth === "oauth" || provider.type === "openai-codex";

  const models = provider.models.map((model) => {
    if (provider.type === "openai-compatible") {
      return createOpenAiCompatibleModelDefinition(
        provider.runtimeProviderKey,
        model.modelName,
        provider.baseUrl,
        model.contextSize,
        model.supportsImage === true,
      );
    }

    if (provider.type === "opencode-go" && model.api) {
      return toOpencodeGoModelDefinition(provider, model, isOAuthProvider);
    }

    const catalogTemplate = findCatalogModelTemplate(modelRegistry, provider.type, model.modelName);
    const catalogModel = applyConfiguredModelFallback(
      model.modelName,
      catalogTemplate?.id === model.modelName ? catalogTemplate : undefined,
      catalogTemplate,
    );
    if (catalogModel) {
      return toRegisteredCatalogModel(
        catalogModel,
        provider,
        model,
        isOAuthProvider,
      );
    }

    // opencode-go 等动态权威 catalog 会发现 bundled snapshot 里没有的模型
    // （例如 qwen3.8-flash）。在线 refresh 会挂住不可达端点，所以 bootstrap
    // 只走 offline。找不到 catalog 条目时用配置里的 baseUrl 合成
    // OpenAI-compatible 定义，而不是让整个 runtime 起不来。
    if (!isOAuthProvider && provider.baseUrl.trim()) {
      if (provider.type === "opencode-go") {
        return createApiRoutedModelDefinition(
          provider.runtimeProviderKey,
          model.modelName,
          "openai-completions",
          provider.baseUrl,
          model.contextSize,
          model.supportsImage === true,
          undefined,
          { promptCacheSessionHeader: "x-opencode-session" },
        );
      }
      return createOpenAiCompatibleModelDefinition(
        provider.runtimeProviderKey,
        model.modelName,
        provider.baseUrl,
        model.contextSize,
        model.supportsImage === true,
      );
    }

    throw new Error(`Unable to clone catalog model ${provider.type}/${model.modelName}`);
  });

  if (isOAuthProvider) {
    // 局部 definition 只支持 openai-codex；其他 provider 若带 auth=oauth 会
    // 在这里抛出清晰错误。
    const oauthDefinition = createCodexOAuthProviderDefinition(provider.type);
    return {
      baseUrl: provider.baseUrl,
      api: models[0]?.api ?? "openai-completions",
      authHeader: true,
      // 复用 SDK 的 login/refreshToken 实现（lazy thunk，不手写假 token）。
      // 该条目注册在 runtime provider key 下；AuthStorage.login 优先内置
      // definition，因此交互式授权仍走 canonical "openai-codex" 流程，此条目
      // 仅用于满足 runtime-register 校验并让按 runtime key 查找 OAuth
      // provider 的 SDK 路径可用。
      oauth: {
        name: provider.label || oauthDefinition.name || provider.type,
        login: oauthDefinition.login,
        refreshToken: oauthDefinition.refreshToken,
      },
      models,
    };
  }

  return {
    baseUrl: provider.baseUrl,
    api: models[0]?.api ?? "openai-completions",
    apiKey: provider.apiKey,
    authHeader: true,
    models,
  };
}
