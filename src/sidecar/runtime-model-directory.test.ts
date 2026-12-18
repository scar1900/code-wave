import type { ModelRegistry } from "@oh-my-pi/pi-coding-agent";
import { describe, expect, it } from "vitest";
import { resolveOpenAiCompatibleCompat } from "./provider-runtime";
import {
  buildModelLookup,
  buildProviderRegistration,
  resolveConfiguredModelRef,
  toRuntimeModelSelector,
} from "./runtime-model-directory";

describe("runtime-model-directory", () => {
  const snapshot = {
    providers: [
      {
        id: "provider-deepseek",
        runtimeProviderKey: "cw:provider-deepseek",
        type: "openai-compatible",
        label: "DeepSeek",
        baseUrl: "https://proxy.example/v1",
        apiKey: "secret",
        models: [
          {
            id: "model-chat",
            modelName: "deepseek-chat",
            modelLabel: "Chat",
            contextSize: 64000,
            defaultThinkingLevel: "medium",
          },
          {
            id: "model-lite",
            modelName: "deepseek-chat-lite",
            modelLabel: "Lite",
            contextSize: 32000,
            defaultThinkingLevel: "low",
          },
        ],
      },
    ],
    activeModelRef: { providerId: "provider-deepseek", modelId: "model-chat" },
    routing: { assignments: {} },
  } as const;

  it("resolves configured model refs against the runtime provider key", () => {
    const lookup = buildModelLookup(snapshot.providers);
    expect(
      toRuntimeModelSelector(resolveConfiguredModelRef(lookup, snapshot.activeModelRef)!),
    ).toBe("cw:provider-deepseek/deepseek-chat");
  });

  it("registers an openai-codex OAuth provider without apiKey and with lazy login/refreshToken", () => {
    const catalogModel = {
      id: "gpt-5.2-codex",
      name: "GPT-5.2 Codex",
      api: "openai-codex-responses",
      provider: "openai-codex",
      baseUrl: "https://chatgpt.com/backend-api/codex",
      reasoning: true,
      input: ["text", "image"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 200_000,
      maxTokens: 128_000,
      compat: {},
    } as const;

    const modelRegistry = {
      find: (provider: string, modelId: string) =>
        provider === "openai-codex" && modelId === "gpt-5.2-codex" ? catalogModel : undefined,
    } as unknown as ModelRegistry;

    const registration = buildProviderRegistration(
      {
        id: "provider-codex",
        runtimeProviderKey: "cw:provider-codex",
        type: "openai-codex",
        label: "Codex",
        baseUrl: "",
        auth: "oauth",
        models: [
          {
            id: "model-codex",
            modelName: "gpt-5.2-codex",
            modelLabel: "GPT-5.2 Codex",
            contextSize: 200_000,
            defaultThinkingLevel: "high",
            supportsImage: true,
          },
        ],
      },
      modelRegistry,
    );

    // OAuth registration 不带 apiKey，凭据由 SDK AuthStorage 持久化。
    expect(registration).not.toHaveProperty("apiKey");
    // login/refreshToken 是 lazy thunk（测试只验证结构，不触发 dynamic import）。
    const oauth = registration.oauth;
    expect(oauth).toBeDefined();
    expect(typeof oauth?.login).toBe("function");
    expect(typeof oauth?.refreshToken).toBe("function");
    expect(oauth?.name).toBe("Codex");
    // model 的 provider 替换为 runtime key，catalog 的端点保留。
    expect(registration.models[0]).toMatchObject({
      provider: "cw:provider-codex",
      id: "gpt-5.2-codex",
      name: "gpt-5.2-codex",
      api: "openai-codex-responses",
      contextWindow: 200_000,
      input: ["text", "image"],
      baseUrl: catalogModel.baseUrl,
    });
  });

  it("throws a clear error for OAuth providers other than openai-codex", () => {
    const modelRegistry = { find: () => undefined } as unknown as ModelRegistry;
    expect(() =>
      buildProviderRegistration(
        {
          id: "provider-other",
          runtimeProviderKey: "cw:provider-other",
          type: "anthropic",
          label: "Anthropic",
          baseUrl: "https://api.anthropic.com",
          auth: "oauth",
          models: [],
        },
        modelRegistry,
      ),
    ).toThrow(/Unsupported OAuth provider "anthropic"/);
  });

  it("propagates host-derived compat onto registered openai-compatible models", () => {
    const registration = buildProviderRegistration(
      {
        id: "provider-kimi",
        runtimeProviderKey: "cw:provider-kimi",
        type: "openai-compatible",
        label: "Kimi",
        baseUrl: "https://api.kimi.com/coding/v1",
        apiKey: "secret",
        models: [
          {
            id: "model-k3",
            modelName: "k3",
            modelLabel: "k3",
            contextSize: 1_048_576,
            defaultThinkingLevel: "high",
          },
        ],
      },
      { find: () => undefined } as unknown as ModelRegistry,
    );
    expect(registration.models[0]).toMatchObject({
      provider: "cw:provider-kimi",
      compat: resolveOpenAiCompatibleCompat("https://api.kimi.com/coding/v1"),
    });
  });

  it("clones a sibling catalog model when the exact id is missing", () => {
    const sibling = {
      id: "kimi-k2.7-code",
      name: "Kimi K2.7",
      api: "openai-completions",
      provider: "opencode-go",
      baseUrl: "https://opencode.ai/zen/go/v1",
      reasoning: true,
      input: ["text"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 200_000,
      maxTokens: 16_384,
    } as const;

    const registration = buildProviderRegistration(
      {
        id: "provider-go",
        runtimeProviderKey: "cw:provider-go",
        type: "opencode-go",
        label: "OpenCode Go",
        baseUrl: "https://opencode.ai/zen/go/v1",
        apiKey: "secret",
        models: [
          {
            id: "model-flash",
            modelName: "qwen3.8-flash",
            modelLabel: "Qwen Flash",
            contextSize: 128_000,
            defaultThinkingLevel: "medium",
          },
        ],
      },
      {
        find: (provider: string, modelId: string) =>
          provider === "opencode-go" && modelId === "kimi-k2.7-code" ? sibling : undefined,
        getAvailable: () => [sibling],
      } as unknown as ModelRegistry,
    );

    expect(registration.models[0]).toMatchObject({
      provider: "cw:provider-go",
      id: "qwen3.8-flash",
      name: "qwen3.8-flash",
      api: "openai-completions",
      baseUrl: "https://opencode.ai/zen/go/v1",
      contextWindow: 128_000,
    });
  });

  it("synthesizes an OpenAI-compatible definition when no catalog template exists", () => {
    const registration = buildProviderRegistration(
      {
        id: "provider-go",
        runtimeProviderKey: "cw:provider-go",
        type: "opencode-go",
        label: "OpenCode Go",
        baseUrl: "https://opencode.ai/zen/go/v1",
        apiKey: "secret",
        models: [
          {
            id: "model-flash",
            modelName: "qwen3.8-flash",
            modelLabel: "Qwen Flash",
            contextSize: 128_000,
            defaultThinkingLevel: "medium",
            supportsImage: true,
          },
        ],
      },
      { find: () => undefined } as unknown as ModelRegistry,
    );

    expect(registration.models[0]).toMatchObject({
      provider: "cw:provider-go",
      id: "qwen3.8-flash",
      name: "qwen3.8-flash",
      api: "openai-completions",
      baseUrl: "https://opencode.ai/zen/go/v1",
      contextWindow: 128_000,
      input: ["text", "image"],
    });
  });

  it("routes an opencode-go model by its persisted anthropic-messages api", () => {
    // 18.0.11 bundled catalog 已含 opencode-go/qwen3.8-flash（api anthropic-messages）。
    // 持久化 api 与 exact hit 相同 → 直接采用 catalog 条目，maxTokens 取 catalog 值
    // （131072），持久化的 32768 只在模板克隆分支生效，这里不覆盖。
    const registration = buildProviderRegistration(
      {
        id: "provider-go",
        runtimeProviderKey: "cw:provider-go",
        type: "opencode-go",
        label: "OpenCode Go",
        baseUrl: "https://opencode.ai/zen/go/v1",
        apiKey: "secret",
        models: [
          {
            id: "model-flash",
            modelName: "qwen3.8-flash",
            modelLabel: "Qwen Flash",
            contextSize: 128000,
            defaultThinkingLevel: "medium",
            api: "anthropic-messages",
            maxTokens: 32768,
          },
        ],
      },
      { find: () => undefined } as unknown as ModelRegistry,
    );

    expect(registration.models[0]).toMatchObject({
      api: "anthropic-messages",
      provider: "cw:provider-go",
      id: "qwen3.8-flash",
      name: "qwen3.8-flash",
      baseUrl: "https://opencode.ai/zen/go/v1",
      contextWindow: 128000,
      maxTokens: 131072,
    });
  });

  it("routes an opencode-go model by its persisted openai-responses api", () => {
    // grok-4.6 不在 bundled catalog；持久化 openai-responses 走同 api 模板克隆。
    const registration = buildProviderRegistration(
      {
        id: "provider-go",
        runtimeProviderKey: "cw:provider-go",
        type: "opencode-go",
        label: "OpenCode Go",
        baseUrl: "https://opencode.ai/zen/go/v1",
        apiKey: "secret",
        models: [
          {
            id: "model-grok",
            modelName: "grok-4.6",
            modelLabel: "Grok 4.6",
            contextSize: 128000,
            defaultThinkingLevel: "medium",
            api: "openai-responses",
          },
        ],
      },
      { find: () => undefined } as unknown as ModelRegistry,
    );

    expect(registration.models[0]).toMatchObject({
      api: "openai-responses",
      provider: "cw:provider-go",
      id: "grok-4.6",
      name: "grok-4.6",
      baseUrl: "https://opencode.ai/zen/go/v1",
      contextWindow: 128000,
    });
  });

  it("routes by persisted api over a stale bundled catalog entry", () => {
    // minimax-m2.7 在 bundled catalog 里标记为 openai-completions；持久化
    // api 才是权威，即使精确命中 bundled 且 api 不符也走 anthropic-messages
    // 的同 api 模板克隆。
    const registration = buildProviderRegistration(
      {
        id: "provider-go",
        runtimeProviderKey: "cw:provider-go",
        type: "opencode-go",
        label: "OpenCode Go",
        baseUrl: "https://opencode.ai/zen/go/v1",
        apiKey: "secret",
        models: [
          {
            id: "model-mm",
            modelName: "minimax-m2.7",
            modelLabel: "MiniMax M2.7",
            contextSize: 128000,
            defaultThinkingLevel: "medium",
            api: "anthropic-messages",
          },
        ],
      },
      { find: () => undefined } as unknown as ModelRegistry,
    );

    expect(registration.models[0]).toMatchObject({
      api: "anthropic-messages",
      provider: "cw:provider-go",
      id: "minimax-m2.7",
      name: "minimax-m2.7",
      baseUrl: "https://opencode.ai/zen/go/v1",
      contextWindow: 128000,
    });
  });

  it("ignores persisted api for non-opencode-go providers", () => {
    // 范围约束：api 路由只作用于 opencode-go；zhipu-coding-plan 即使带 api
    // 字段也走原路径（registry 无模板时合成 openai-completions）。
    const registration = buildProviderRegistration(
      {
        id: "provider-zhipu",
        runtimeProviderKey: "cw:provider-zhipu",
        type: "zhipu-coding-plan",
        label: "Zhipu",
        baseUrl: "https://open.bigmodel.cn/api/coding/paas/v4",
        apiKey: "secret",
        models: [
          {
            id: "model-glm",
            modelName: "glm-5",
            modelLabel: "GLM 5",
            contextSize: 128000,
            defaultThinkingLevel: "medium",
            api: "anthropic-messages",
          },
        ],
      },
      { find: () => undefined } as unknown as ModelRegistry,
    );

    expect(registration.models[0]).toMatchObject({
      api: "openai-completions",
      provider: "cw:provider-zhipu",
      id: "glm-5",
      name: "glm-5",
      baseUrl: "https://open.bigmodel.cn/api/coding/paas/v4",
      contextWindow: 128000,
    });
  });

  it("injects x-opencode-session compat header for opencode-go openai models", () => {
    // openai-completions 路径（兜底合成）：compat 带 promptCacheSessionHeader
    const openai = buildProviderRegistration(
      {
        id: "provider-go",
        runtimeProviderKey: "cw:provider-go",
        type: "opencode-go",
        label: "OpenCode Go",
        baseUrl: "https://opencode.ai/zen/go/v1",
        apiKey: "secret",
        models: [
          {
            id: "model-flash",
            modelName: "deepseek-v4-flash",
            modelLabel: "DeepSeek V4 Flash",
            contextSize: 128000,
            defaultThinkingLevel: "medium",
          },
        ],
      },
      { find: () => undefined } as unknown as ModelRegistry,
    );

    expect(openai.models[0]).toMatchObject({
      provider: "cw:provider-go",
      id: "deepseek-v4-flash",
      api: "openai-completions",
      compat: { promptCacheSessionHeader: "x-opencode-session" },
    });

    // anthropic-messages 路径：SDK 不读 promptCacheSessionHeader，不注入也不破坏
    const anthropic = buildProviderRegistration(
      {
        id: "provider-go",
        runtimeProviderKey: "cw:provider-go",
        type: "opencode-go",
        label: "OpenCode Go",
        baseUrl: "https://opencode.ai/zen/go",
        apiKey: "secret",
        models: [
          {
            id: "model-max",
            modelName: "qwen3.7-max",
            modelLabel: "Qwen 3.7 Max",
            contextSize: 128000,
            defaultThinkingLevel: "medium",
            api: "anthropic-messages",
          },
        ],
      },
      { find: () => undefined } as unknown as ModelRegistry,
    );

    expect(anthropic.models[0]).toMatchObject({
      provider: "cw:provider-go",
      id: "qwen3.7-max",
      api: "anthropic-messages",
    });
  });

  it("synthesizes openai-compatible models with the raised global output budget", () => {
    const registration = buildProviderRegistration(
      {
        id: "provider-zhipu",
        runtimeProviderKey: "cw:provider-zhipu",
        type: "openai-compatible",
        label: "GLM",
        baseUrl: "https://open.bigmodel.cn/api/coding/paas/v4",
        apiKey: "secret",
        models: [
          {
            id: "model-glm54",
            modelName: "glm-5.4",
            modelLabel: "glm-5.4",
            contextSize: 1_048_576,
            defaultThinkingLevel: "high",
          },
        ],
      },
      { find: () => undefined } as unknown as ModelRegistry,
    );

    expect(registration.models[0]).toMatchObject({
      provider: "cw:provider-zhipu",
      id: "glm-5.4",
      maxTokens: 131_072,
    });
  });
});
