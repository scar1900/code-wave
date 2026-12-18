import {
  createCredentialAccountKey,
  normalizeMaxParallelSubagents,
  type ConfiguredModelRef,
  type GlobalModelDirectoryState,
  type GlobalRuntimeConfigDocument,
  type ProviderModelOption,
  type ResolvedGlobalRuntimeConfig,
  type ResolvedProviderInstance,
  type SaveGlobalModelDirectoryInput,
  type SupportedProvider,
} from "@shared/types/provider";
import type { ListProviderModelsInput } from "@shared/contracts/ipc";
import type { CredentialStore } from "@main/platform/credentials/credential-store";
import {
  discoverProviderModels,
  type DiscoverProviderModelsInput,
} from "./provider-model-discovery";
import { RuntimeConfigStore } from "./runtime-config-store";

export const KEYCHAIN_SERVICE = "dev.code-wave.providers";

type ListModelsInput = ListProviderModelsInput;

const OPENAI_CODEX_PROVIDER: SupportedProvider = "openai-codex";

export class ProviderManager {
  constructor(
    private readonly configStore: Pick<
      RuntimeConfigStore,
      "getGlobalConfig" | "saveGlobalConfig"
    >,
    private readonly credentialStore: CredentialStore,
    private readonly modelDiscovery: (
      input: DiscoverProviderModelsInput,
    ) => Promise<ProviderModelOption[]> = discoverProviderModels,
    /**
     * 查询 provider 是否已有持久化 OAuth 凭据（openai-codex 的凭据由 SDK
     * AuthStorage 持久化，不在 keychain）。由装配处（register-ipc options）注入；
     * 未接线时默认视为未授权。
     */
    private hasOAuthCredential: (
      provider: SupportedProvider,
    ) => Promise<boolean> = async () => false,
  ) {}

  /** 装配处可在构造后注入 OAuth 凭据查询实现（sidecar auth helper）。 */
  setHasOAuthCredential(
    hasOAuthCredential: (provider: SupportedProvider) => Promise<boolean>,
  ): void {
    this.hasOAuthCredential = hasOAuthCredential;
  }

  async getGlobalModelDirectory(): Promise<GlobalModelDirectoryState> {
    const config = await this.configStore.getGlobalConfig();

    return {
      ok: true,
      providers: await Promise.all(
        config.providers.map(async (provider) => ({
          id: provider.id,
          type: provider.type,
          label: provider.label,
          baseUrl: provider.baseUrl,
          models: provider.models,
          hasStoredApiKey: Boolean(
            await this.credentialStore.readPassword({
              service: KEYCHAIN_SERVICE,
              account: provider.credentialAccount,
            }),
          ),
          hasOAuth:
            provider.type === OPENAI_CODEX_PROVIDER
              ? await this.hasOAuthCredential(provider.type)
              : false,
        })),
      ),
      activeModelRef: config.activeModelRef,
      routing: config.routing,
      mainAgentOrchestrator: config.mainAgentOrchestrator,
      maxParallelSubagents: config.maxParallelSubagents,
      isConfigured: config.activeModelRef !== null,
    };
  }

  async getResolvedGlobalRuntimeConfig(): Promise<ResolvedGlobalRuntimeConfig | null> {
    const config = await this.configStore.getGlobalConfig();
    if (!config.activeModelRef) return null;

    const providers: ResolvedProviderInstance[] = [];
    for (const provider of config.providers) {
      if (provider.type === OPENAI_CODEX_PROVIDER) {
        // OAuth 供应商：凭据由 SDK AuthStorage 持久化，无 keychain API key、
        // 无 base URL。
        providers.push({
          id: provider.id,
          runtimeProviderKey: `cw:${provider.id}`,
          type: provider.type,
          label: provider.label,
          baseUrl: "",
          apiKey: undefined,
          auth: "oauth",
          models: provider.models,
        });
        continue;
      }
      const apiKey = await this.credentialStore.readPassword({
        service: KEYCHAIN_SERVICE,
        account: provider.credentialAccount,
      });
      if (!apiKey) continue;
      providers.push({
        id: provider.id,
        runtimeProviderKey: `cw:${provider.id}`,
        type: provider.type,
        label: provider.label,
        baseUrl: provider.baseUrl,
        apiKey,
        models: provider.models,
      });
    }

    const activeExists = providers.some(
      (provider) =>
        provider.id === config.activeModelRef?.providerId &&
        provider.models.some(
          (model) => model.id === config.activeModelRef?.modelId,
        ),
    );

    return activeExists
      ? {
          providers,
          activeModelRef: config.activeModelRef,
          routing: config.routing,
          mainAgentOrchestrator: config.mainAgentOrchestrator,
          maxParallelSubagents: config.maxParallelSubagents,
          contextCompression: config.contextCompression,
          projectMemory: config.projectMemory ?? { enabled: true },
        }
      : null;
  }

  async saveGlobalModelDirectory(
    input: SaveGlobalModelDirectoryInput,
  ): Promise<GlobalModelDirectoryState | { ok: false; reason: string }> {
    const providers = input.providers.map((provider) => ({
      id: provider.id,
      type: provider.type,
      label: provider.label.trim(),
      // OAuth 供应商固定为空 base URL，配置里不存任何端点。
      baseUrl:
        provider.type === OPENAI_CODEX_PROVIDER
          ? ""
          : provider.baseUrl.trim(),
      credentialAccount: createCredentialAccountKey(provider.type, provider.id),
      models: provider.models,
    }));

    const existing = await this.configStore.getGlobalConfig();
    const nextConfig: GlobalRuntimeConfigDocument = {
      version: 2 as const,
      providers,
      activeModelRef: input.activeModelRef,
      routing: input.routing,
      mainAgentOrchestrator: input.mainAgentOrchestrator,
      maxParallelSubagents: normalizeMaxParallelSubagents(
        input.maxParallelSubagents,
      ),
      contextCompression: existing.contextCompression,
      projectMemory: existing.projectMemory ?? { enabled: true },
      ...(existing.builtinSkillToggles
        ? { builtinSkillToggles: existing.builtinSkillToggles }
        : {}),
    };

    try {
      validateGlobalModelDirectory(nextConfig);
    } catch (error) {
      return {
        ok: false,
        reason: error instanceof Error ? error.message : String(error),
      };
    }

    for (const provider of input.providers) {
      // OAuth 供应商的凭据由 SDK AuthStorage 管理，绝不写入 keychain。
      if (provider.type === OPENAI_CODEX_PROVIDER) {
        continue;
      }
      const trimmedApiKey = provider.apiKey?.trim();
      if (!trimmedApiKey) {
        continue;
      }
      const account = createCredentialAccountKey(provider.type, provider.id);
      await this.credentialStore.savePassword({
        service: KEYCHAIN_SERVICE,
        account,
        password: trimmedApiKey,
      });
    }

    await this.configStore.saveGlobalConfig(nextConfig);
    return await this.getGlobalModelDirectory();
  }

  async setActiveModelRef(
    activeModelRef: ConfiguredModelRef,
  ): Promise<
    | { ok: true; activeModelRef: ConfiguredModelRef }
    | { ok: false; reason: string }
  > {
    const config = await this.configStore.getGlobalConfig();
    const exists = config.providers.some(
      (provider) =>
        provider.id === activeModelRef.providerId &&
        provider.models.some((model) => model.id === activeModelRef.modelId),
    );

    if (!exists) {
      return { ok: false, reason: "active-model-not-found" };
    }

    await this.configStore.saveGlobalConfig({
      ...config,
      activeModelRef,
    });

    return { ok: true, activeModelRef };
  }

  async listModels(input: ListModelsInput): Promise<ProviderModelOption[]> {
    // OAuth 供应商不需要 API key：凭据在 sidecar AuthStorage，model helper
    // 用已授权 OAuth 凭据发现模型。
    if (input.provider === OPENAI_CODEX_PROVIDER) {
      return await this.modelDiscovery({
        provider: input.provider,
        apiKey: input.apiKey?.trim() || undefined,
        baseUrl: input.baseUrl.trim(),
      });
    }

    const inputKey = input.apiKey?.trim() ?? "";
    let resolvedKey = inputKey;

    if (!resolvedKey) {
      const config = await this.configStore.getGlobalConfig();
      const record = config.providers.find(
        (provider) =>
          provider.id === input.providerId && provider.type === input.provider,
      );
      const storedKey = record
        ? await this.credentialStore.readPassword({
            service: KEYCHAIN_SERVICE,
            account: record.credentialAccount,
          })
        : undefined;

      if (!storedKey) {
        throw new Error("Provider API key is required to discover models.");
      }
      resolvedKey = storedKey;
    }

    return await this.modelDiscovery({
      provider: input.provider,
      apiKey: resolvedKey,
      baseUrl: input.baseUrl.trim(),
    });
  }
}

function validateGlobalModelDirectory(config: GlobalRuntimeConfigDocument): void {
  const providerIds = new Set<string>();
  const providerLabels = new Set<string>();
  const modelRefs = new Set<string>();

  for (const provider of config.providers) {
    if (providerIds.has(provider.id)) {
      throw new Error(`Duplicate provider id '${provider.id}'`);
    }
    providerIds.add(provider.id);

    const normalizedLabel = provider.label.trim();
    if (normalizedLabel) {
      if (providerLabels.has(normalizedLabel)) {
        throw new Error("Provider labels must be globally unique");
      }
      providerLabels.add(normalizedLabel);
    }

    const modelIds = new Set<string>();
    for (const model of provider.models) {
      if (modelIds.has(model.id)) {
        throw new Error(
          `Duplicate model id '${model.id}' in provider '${provider.id}'`,
        );
      }
      modelIds.add(model.id);
      modelRefs.add(`${provider.id}:${model.id}`);
    }
  }

  if (
    config.activeModelRef &&
    !modelRefs.has(
      `${config.activeModelRef.providerId}:${config.activeModelRef.modelId}`,
    )
  ) {
    throw new Error("activeModelRef must reference an existing configured model");
  }

  for (const ref of Object.values(config.routing.assignments)) {
    if (
      ref &&
      !modelRefs.has(`${ref.providerId}:${ref.modelId}`)
    ) {
      throw new Error(
        "Routing assignments must reference existing configured models",
      );
    }
  }
}
