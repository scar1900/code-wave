import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CredentialStore } from "@main/platform/credentials/credential-store";
import type { ProviderModelOption } from "@shared/types/provider";
import type { RuntimeConfigStore } from "./runtime-config-store";
import { KEYCHAIN_SERVICE, ProviderManager } from "./provider-manager";

describe("ProviderManager", () => {
  const savedPasswords = new Map<string, string>();
  const configStore = {
    getGlobalConfig: vi.fn(),
    saveGlobalConfig: vi.fn(),
  } satisfies Pick<RuntimeConfigStore, "getGlobalConfig" | "saveGlobalConfig">;
  const credentialStore = {
    savePassword: vi.fn(async ({ service, account, password }) => {
      savedPasswords.set(`${service}:${account}`, password);
    }),
    readPassword: vi.fn(async ({ service, account }) => {
      return savedPasswords.get(`${service}:${account}`) ?? null;
    }),
    deletePassword: vi.fn(async ({ service, account }) => {
      savedPasswords.delete(`${service}:${account}`);
    }),
  } satisfies CredentialStore;
  const discoverModels = vi.fn<
    (input: {
      provider: string;
      apiKey?: string;
      baseUrl: string;
    }) => Promise<ProviderModelOption[]>
  >(async () => []);

  beforeEach(() => {
    savedPasswords.clear();
    vi.clearAllMocks();
  });

  it("returns an unconfigured global directory when no providers exist", async () => {
    configStore.getGlobalConfig = vi.fn().mockResolvedValue({
      version: 2,
      providers: [],
      activeModelRef: null,
      routing: { assignments: {} },
      mainAgentOrchestrator: true,
      maxParallelSubagents: 3,
      projectMemory: { enabled: true },
    });

    const manager = new ProviderManager(configStore, credentialStore);

    await expect(manager.getGlobalModelDirectory()).resolves.toEqual({
      ok: true,
      providers: [],
      activeModelRef: null,
      routing: { assignments: {} },
      mainAgentOrchestrator: true,
      maxParallelSubagents: 3,
      isConfigured: false,
    });
  });

  it("builds a resolved global runtime snapshot with runtime provider keys", async () => {
    savedPasswords.set(
      `${KEYCHAIN_SERVICE}:openai-compatible:provider-deepseek`,
      "secret-key",
    );
    configStore.getGlobalConfig = vi.fn().mockResolvedValue({
      version: 2,
      providers: [
        {
          id: "provider-deepseek",
          type: "openai-compatible",
          label: "DeepSeek",
          baseUrl: "https://proxy.example/v1",
          credentialAccount: "openai-compatible:provider-deepseek",
          models: [
            {
              id: "model-chat",
              modelName: "deepseek-chat",
              modelLabel: "Chat",
              contextSize: 64000,
              defaultThinkingLevel: "medium",
            },
          ],
        },
      ],
      activeModelRef: { providerId: "provider-deepseek", modelId: "model-chat" },
      routing: { assignments: {} },
      mainAgentOrchestrator: true,
      maxParallelSubagents: 3,
      projectMemory: { enabled: true },
    });

    const manager = new ProviderManager(configStore, credentialStore);

    await expect(manager.getResolvedGlobalRuntimeConfig()).resolves.toEqual({
      providers: [
        {
          id: "provider-deepseek",
          runtimeProviderKey: "cw:provider-deepseek",
          type: "openai-compatible",
          label: "DeepSeek",
          baseUrl: "https://proxy.example/v1",
          apiKey: "secret-key",
          models: [
            {
              id: "model-chat",
              modelName: "deepseek-chat",
              modelLabel: "Chat",
              contextSize: 64000,
              defaultThinkingLevel: "medium",
            },
          ],
        },
      ],
      activeModelRef: { providerId: "provider-deepseek", modelId: "model-chat" },
      projectMemory: { enabled: true },
      routing: { assignments: {} },
      mainAgentOrchestrator: true,
      maxParallelSubagents: 3,
    });
  });

  it("resolves an openai-codex provider as oauth without a keychain key", async () => {
    configStore.getGlobalConfig = vi.fn().mockResolvedValue({
      version: 2,
      providers: [
        {
          id: "provider-codex",
          type: "openai-codex",
          label: "ChatGPT Codex",
          baseUrl: "https://api.openai.com/v1",
          credentialAccount: "openai-codex:provider-codex",
          models: [
            {
              id: "model-codex",
              modelName: "codex-1",
              modelLabel: "Codex",
              contextSize: 200000,
              defaultThinkingLevel: "medium",
            },
          ],
        },
      ],
      activeModelRef: { providerId: "provider-codex", modelId: "model-codex" },
      routing: { assignments: {} },
      mainAgentOrchestrator: true,
      maxParallelSubagents: 3,
      projectMemory: { enabled: true },
    });

    const manager = new ProviderManager(configStore, credentialStore);

    const resolved = await manager.getResolvedGlobalRuntimeConfig();

    // OAuth 凭据由 SDK AuthStorage 持久化，绝不查询 keychain。
    expect(credentialStore.readPassword).not.toHaveBeenCalled();
    expect(resolved).toEqual({
      providers: [
        {
          id: "provider-codex",
          runtimeProviderKey: "cw:provider-codex",
          type: "openai-codex",
          label: "ChatGPT Codex",
          baseUrl: "",
          apiKey: undefined,
          auth: "oauth",
          models: [
            {
              id: "model-codex",
              modelName: "codex-1",
              modelLabel: "Codex",
              contextSize: 200000,
              defaultThinkingLevel: "medium",
            },
          ],
        },
      ],
      projectMemory: { enabled: true },
      activeModelRef: { providerId: "provider-codex", modelId: "model-codex" },
      routing: { assignments: {} },
      mainAgentOrchestrator: true,
      maxParallelSubagents: 3,
    });
    expect(resolved?.providers[0]?.apiKey).toBeUndefined();
    expect(resolved?.providers[0]?.baseUrl).toBe("");
    expect(resolved?.providers[0]?.auth).toBe("oauth");
  });

  it("lists models using a runtime api key and provider override", async () => {
    discoverModels.mockResolvedValueOnce([
      {
        id: "gpt-5.5",
        label: "openai/gpt-5.5",
        contextSize: 200000,
      },
      {
        id: "gpt-5.4",
        label: "openai/gpt-5.4",
        contextSize: 128000,
      },
    ]);
    const manager = new ProviderManager(
      configStore,
      credentialStore,
      discoverModels,
    );

    const result = await manager.listModels({
      providerId: "provider-openai",
      provider: "openai",
      apiKey: "runtime-key",
      baseUrl: "https://proxy.example/v1",
    });

    expect(discoverModels).toHaveBeenCalledWith({
      provider: "openai",
      apiKey: "runtime-key",
      baseUrl: "https://proxy.example/v1",
    });
    expect(configStore.getGlobalConfig).not.toHaveBeenCalled();
    expect(result).toEqual([
      {
        id: "gpt-5.5",
        label: "openai/gpt-5.5",
        contextSize: 200000,
      },
      {
        id: "gpt-5.4",
        label: "openai/gpt-5.4",
        contextSize: 128000,
      },
    ]);
  });

  it("trims a runtime api key before model discovery", async () => {
    const manager = new ProviderManager(
      configStore,
      credentialStore,
      discoverModels,
    );

    await manager.listModels({
      providerId: "provider-openai",
      provider: "openai",
      apiKey: "  runtime-key  ",
      baseUrl: "https://proxy.example/v1",
    });

    expect(discoverModels).toHaveBeenCalledWith({
      provider: "openai",
      apiKey: "runtime-key",
      baseUrl: "https://proxy.example/v1",
    });
    expect(configStore.getGlobalConfig).not.toHaveBeenCalled();
  });

  it("falls back to the stored key for blank runtime api keys", async () => {
    const provider = {
      id: "provider-deepseek",
      type: "openai-compatible" as const,
      label: "DS",
      baseUrl: "https://proxy.example/v1",
      credentialAccount: "legacy-migrated-account-xyz",
      models: [],
    };
    const config = {
      version: 2 as const,
      providers: [provider],
      activeModelRef: null,
      routing: { assignments: {} },
      mainAgentOrchestrator: true,
      maxParallelSubagents: 3,
      projectMemory: { enabled: true },
    };
    configStore.getGlobalConfig.mockResolvedValueOnce(config);
    configStore.getGlobalConfig.mockResolvedValueOnce(config);
    configStore.getGlobalConfig.mockResolvedValueOnce(config);
    savedPasswords.set(
      `${KEYCHAIN_SERVICE}:legacy-migrated-account-xyz`,
      "stored-key",
    );
    const manager = new ProviderManager(
      configStore,
      credentialStore,
      discoverModels,
    );

    await manager.listModels({
      providerId: "provider-deepseek",
      provider: "openai-compatible",
      apiKey: undefined,
      baseUrl: " https://proxy.example/v1 ",
    });
    await manager.listModels({
      providerId: "provider-deepseek",
      provider: "openai-compatible",
      apiKey: "",
      baseUrl: " https://proxy.example/v1 ",
    });
    await manager.listModels({
      providerId: "provider-deepseek",
      provider: "openai-compatible",
      apiKey: "   ",
      baseUrl: " https://proxy.example/v1 ",
    });

    expect(discoverModels).toHaveBeenNthCalledWith(1, {
      provider: "openai-compatible",
      apiKey: "stored-key",
      baseUrl: "https://proxy.example/v1",
    });
    expect(discoverModels).toHaveBeenNthCalledWith(2, {
      provider: "openai-compatible",
      apiKey: "stored-key",
      baseUrl: "https://proxy.example/v1",
    });
    expect(discoverModels).toHaveBeenNthCalledWith(3, {
      provider: "openai-compatible",
      apiKey: "stored-key",
      baseUrl: "https://proxy.example/v1",
    });
    expect(credentialStore.readPassword).toHaveBeenCalledWith({
      service: KEYCHAIN_SERVICE,
      account: "legacy-migrated-account-xyz",
    });
  });

  it("rejects discovery when no provider record matches the provider id", async () => {
    configStore.getGlobalConfig.mockResolvedValueOnce({
      version: 2,
      providers: [],
      activeModelRef: null,
      routing: { assignments: {} },
      mainAgentOrchestrator: true,
      maxParallelSubagents: 3,
      projectMemory: { enabled: true },
    });
    const manager = new ProviderManager(
      configStore,
      credentialStore,
      discoverModels,
    );

    await expect(
      manager.listModels({
        providerId: "provider-missing",
        provider: "openai",
        baseUrl: "https://proxy.example/v1",
      }),
    ).rejects.toThrow("Provider API key is required to discover models.");

    expect(discoverModels).not.toHaveBeenCalled();
  });

  it("rejects discovery when the provider type does not match its record", async () => {
    configStore.getGlobalConfig.mockResolvedValueOnce({
      version: 2,
      providers: [
        {
          id: "provider-openai",
          type: "openai",
          label: "OpenAI",
          baseUrl: "https://api.openai.com/v1",
          credentialAccount: "openai:provider-openai",
          models: [],
        },
      ],
      activeModelRef: null,
      routing: { assignments: {} },
      mainAgentOrchestrator: true,
      maxParallelSubagents: 3,
      projectMemory: { enabled: true },
    });
    const manager = new ProviderManager(
      configStore,
      credentialStore,
      discoverModels,
    );

    await expect(
      manager.listModels({
        providerId: "provider-openai",
        provider: "anthropic",
        baseUrl: "https://api.anthropic.com",
      }),
    ).rejects.toThrow("Provider API key is required to discover models.");

    expect(discoverModels).not.toHaveBeenCalled();
  });

  it("rejects discovery when the matching provider has no stored key", async () => {
    configStore.getGlobalConfig.mockResolvedValueOnce({
      version: 2,
      providers: [
        {
          id: "provider-openai",
          type: "openai",
          label: "OpenAI",
          baseUrl: "https://api.openai.com/v1",
          credentialAccount: "openai:provider-openai",
          models: [],
        },
      ],
      activeModelRef: null,
      routing: { assignments: {} },
      mainAgentOrchestrator: true,
      maxParallelSubagents: 3,
      projectMemory: { enabled: true },
    });
    credentialStore.readPassword.mockResolvedValueOnce(null);
    const manager = new ProviderManager(
      configStore,
      credentialStore,
      discoverModels,
    );

    await expect(
      manager.listModels({
        providerId: "provider-openai",
        provider: "openai",
        baseUrl: "https://api.openai.com/v1",
      }),
    ).rejects.toThrow("Provider API key is required to discover models.");

    expect(discoverModels).not.toHaveBeenCalled();
  });

  it("discovers openai-codex models without requiring a stored key", async () => {
    discoverModels.mockResolvedValueOnce([
      {
        id: "codex-1",
        label: "openai-codex/codex-1",
        contextSize: 200000,
      },
    ]);
    const manager = new ProviderManager(
      configStore,
      credentialStore,
      discoverModels,
    );

    const result = await manager.listModels({
      providerId: "provider-codex",
      provider: "openai-codex",
      baseUrl: "https://api.openai.com/v1",
    });

    // OAuth 供应商：凭据在 SDK AuthStorage，listModels 既不读 keychain 也不
    // 读全局配置，直接以 apiKey: undefined 调用 modelDiscovery。
    expect(discoverModels).toHaveBeenCalledWith({
      provider: "openai-codex",
      apiKey: undefined,
      baseUrl: "https://api.openai.com/v1",
    });
    expect(discoverModels.mock.calls[0]?.[0].apiKey).toBeUndefined();
    expect(configStore.getGlobalConfig).not.toHaveBeenCalled();
    expect(credentialStore.readPassword).not.toHaveBeenCalled();
    expect(result).toEqual([
      {
        id: "codex-1",
        label: "openai-codex/codex-1",
        contextSize: 200000,
      },
    ]);
  });

  describe("saveGlobalModelDirectory", () => {
    const emptyGlobal = {
      version: 2 as const,
      providers: [],
      activeModelRef: null,
      routing: { assignments: {} },
      mainAgentOrchestrator: true,
      maxParallelSubagents: 3,
      projectMemory: { enabled: true },
    };

    it("returns an error when provider ids are duplicated", async () => {
      configStore.getGlobalConfig.mockResolvedValueOnce(emptyGlobal);
      const manager = new ProviderManager(configStore, credentialStore);

      const result = await manager.saveGlobalModelDirectory({
        providers: [
          {
            id: "shared-id",
            type: "openai",
            label: "OpenAI",
            baseUrl: "https://api.openai.com/v1",
            apiKey: "key-1",
            models: [
              {
                id: "model-gpt",
                modelName: "gpt-5.5",
                modelLabel: "GPT 5.5",
                contextSize: 200000,
                defaultThinkingLevel: "medium" as const,
              },
            ],
          },
          {
            id: "shared-id",
            type: "anthropic",
            label: "Anthropic",
            baseUrl: "",
            apiKey: "key-2",
            models: [
              {
                id: "model-claude",
                modelName: "claude-sonnet-4",
                modelLabel: "Claude Sonnet 4",
                contextSize: 200000,
                defaultThinkingLevel: "high" as const,
              },
            ],
          },
        ],
        activeModelRef: null,
        routing: { assignments: {} },
        mainAgentOrchestrator: true,
        maxParallelSubagents: 3,
      });

      expect(result).toEqual({
        ok: false,
        reason: "Duplicate provider id 'shared-id'",
      });
      expect(configStore.saveGlobalConfig).not.toHaveBeenCalled();
    });

    it("returns an error when provider labels are duplicated", async () => {
      configStore.getGlobalConfig.mockResolvedValueOnce(emptyGlobal);
      const manager = new ProviderManager(configStore, credentialStore);

      const result = await manager.saveGlobalModelDirectory({
        providers: [
          {
            id: "p1",
            type: "openai",
            label: "OpenAI",
            baseUrl: "https://api.openai.com/v1",
            apiKey: "key-1",
            models: [
              {
                id: "model-gpt",
                modelName: "gpt-5.5",
                modelLabel: "GPT 5.5",
                contextSize: 200000,
                defaultThinkingLevel: "medium" as const,
              },
            ],
          },
          {
            id: "p2",
            type: "anthropic",
            label: "OpenAI",
            baseUrl: "",
            apiKey: "key-2",
            models: [
              {
                id: "model-claude",
                modelName: "claude-sonnet-4",
                modelLabel: "Claude Sonnet 4",
                contextSize: 200000,
                defaultThinkingLevel: "high" as const,
              },
            ],
          },
        ],
        activeModelRef: null,
        routing: { assignments: {} },
        mainAgentOrchestrator: true,
        maxParallelSubagents: 3,
      });

      expect(result).toEqual({
        ok: false,
        reason: "Provider labels must be globally unique",
      });
      expect(configStore.saveGlobalConfig).not.toHaveBeenCalled();
    });

    it("returns an error when model ids are duplicated within a provider", async () => {
      configStore.getGlobalConfig.mockResolvedValueOnce(emptyGlobal);
      const manager = new ProviderManager(configStore, credentialStore);

      const result = await manager.saveGlobalModelDirectory({
        providers: [
          {
            id: "p1",
            type: "openai",
            label: "OpenAI",
            baseUrl: "https://api.openai.com/v1",
            apiKey: "key",
            models: [
              {
                id: "shared-model",
                modelName: "gpt-5.5",
                modelLabel: "GPT 5.5",
                contextSize: 200000,
                defaultThinkingLevel: "medium" as const,
              },
              {
                id: "shared-model",
                modelName: "gpt-5.6",
                modelLabel: "GPT 5.6",
                contextSize: 200000,
                defaultThinkingLevel: "medium" as const,
              },
            ],
          },
        ],
        activeModelRef: null,
        routing: { assignments: {} },
        mainAgentOrchestrator: true,
        maxParallelSubagents: 3,
      });

      expect(result).toEqual({
        ok: false,
        reason: "Duplicate model id 'shared-model' in provider 'p1'",
      });
      expect(configStore.saveGlobalConfig).not.toHaveBeenCalled();
    });

    it("returns an error when activeModelRef references a missing model", async () => {
      configStore.getGlobalConfig.mockResolvedValueOnce(emptyGlobal);
      const manager = new ProviderManager(configStore, credentialStore);

      const result = await manager.saveGlobalModelDirectory({
        providers: [
          {
            id: "p1",
            type: "openai",
            label: "OpenAI",
            baseUrl: "https://api.openai.com/v1",
            apiKey: "key",
            models: [
              {
                id: "model-gpt",
                modelName: "gpt-5.5",
                modelLabel: "GPT 5.5",
                contextSize: 200000,
                defaultThinkingLevel: "medium" as const,
              },
            ],
          },
        ],
        activeModelRef: { providerId: "p1", modelId: "missing" },
        routing: { assignments: {} },
        mainAgentOrchestrator: true,
        maxParallelSubagents: 3,
      });

      expect(result).toEqual({
        ok: false,
        reason: "activeModelRef must reference an existing configured model",
      });
      expect(configStore.saveGlobalConfig).not.toHaveBeenCalled();
    });

    it("returns an error when a routing assignment references a missing model", async () => {
      configStore.getGlobalConfig.mockResolvedValueOnce(emptyGlobal);
      const manager = new ProviderManager(configStore, credentialStore);

      const result = await manager.saveGlobalModelDirectory({
        providers: [
          {
            id: "p1",
            type: "openai",
            label: "OpenAI",
            baseUrl: "https://api.openai.com/v1",
            apiKey: "key",
            models: [
              {
                id: "model-gpt",
                modelName: "gpt-5.5",
                modelLabel: "GPT 5.5",
                contextSize: 200000,
                defaultThinkingLevel: "medium" as const,
              },
            ],
          },
        ],
        activeModelRef: { providerId: "p1", modelId: "model-gpt" },
        routing: {
          assignments: {
            smol: { providerId: "p1", modelId: "missing" },
          },
        },
        mainAgentOrchestrator: true,
        maxParallelSubagents: 3,
      });

      expect(result).toEqual({
        ok: false,
        reason: "Routing assignments must reference existing configured models",
      });
      expect(configStore.saveGlobalConfig).not.toHaveBeenCalled();
    });

    it("preserves the stored api key when a provider is saved without one", async () => {
      savedPasswords.set(`${KEYCHAIN_SERVICE}:openai:p1`, "stale-key");
      configStore.getGlobalConfig.mockResolvedValueOnce(emptyGlobal);
      const manager = new ProviderManager(configStore, credentialStore);

      await manager.saveGlobalModelDirectory({
        providers: [
          {
            id: "p1",
            type: "openai",
            label: "OpenAI",
            baseUrl: "https://api.openai.com/v1",
            models: [
              {
                id: "model-gpt",
                modelName: "gpt-5.5",
                modelLabel: "GPT 5.5",
                contextSize: 200000,
                defaultThinkingLevel: "medium" as const,
              },
            ],
          },
        ],
        activeModelRef: { providerId: "p1", modelId: "model-gpt" },
        routing: { assignments: {} },
        mainAgentOrchestrator: true,
        maxParallelSubagents: 3,
      });

      expect(credentialStore.deletePassword).not.toHaveBeenCalled();
      expect(savedPasswords.get(`${KEYCHAIN_SERVICE}:openai:p1`)).toBe("stale-key");
    });
  });

  describe("setActiveModelRef", () => {
    const baseGlobal = {
      version: 2 as const,
      providers: [
        {
          id: "p1",
          type: "openai" as const,
          label: "OpenAI",
          baseUrl: "https://api.openai.com/v1",
          credentialAccount: "openai:p1",
          models: [
            {
              id: "model-gpt",
              modelName: "gpt-5.5",
              modelLabel: "GPT 5.5",
              contextSize: 200000,
              defaultThinkingLevel: "medium" as const,
            },
            {
              id: "model-gpt-mini",
              modelName: "gpt-5.5-mini",
              modelLabel: "GPT 5.5 Mini",
              contextSize: 128000,
              defaultThinkingLevel: "low" as const,
            },
          ],
        },
      ],
      activeModelRef: {
        providerId: "p1",
        modelId: "model-gpt",
      },
      routing: { assignments: {} },
      mainAgentOrchestrator: true,
      maxParallelSubagents: 3,
      projectMemory: { enabled: true },
    };

    it("saves the active model ref when the referenced provider/model exists", async () => {
      configStore.getGlobalConfig = vi.fn().mockResolvedValue(baseGlobal);
      const manager = new ProviderManager(configStore, credentialStore);
      const newRef = { providerId: "p1", modelId: "model-gpt-mini" };

      const result = await manager.setActiveModelRef(newRef);

      expect(result).toEqual({ ok: true, activeModelRef: newRef });
      expect(configStore.saveGlobalConfig).toHaveBeenCalledWith({
        ...baseGlobal,
        activeModelRef: newRef,
      });
    });

    it("returns active-model-not-found without saving when the referenced model does not exist", async () => {
      configStore.getGlobalConfig = vi.fn().mockResolvedValue(baseGlobal);
      const manager = new ProviderManager(configStore, credentialStore);

      const result = await manager.setActiveModelRef({
        providerId: "p1",
        modelId: "model-missing",
      });

      expect(result).toEqual({ ok: false, reason: "active-model-not-found" });
      expect(configStore.saveGlobalConfig).not.toHaveBeenCalled();
    });

    it("persists the active model ref so a subsequent getGlobalConfig returns it", async () => {
      let globalConfig = { ...baseGlobal };
      configStore.getGlobalConfig = vi.fn().mockImplementation(async () => globalConfig);
      configStore.saveGlobalConfig = vi.fn().mockImplementation(async (next) => {
        globalConfig = next;
      });
      const manager = new ProviderManager(configStore, credentialStore);
      const newRef = { providerId: "p1", modelId: "model-gpt-mini" };

      await manager.setActiveModelRef(newRef);
      const updated = await configStore.getGlobalConfig();

      expect(updated.activeModelRef).toEqual(newRef);
    });
  });
});
