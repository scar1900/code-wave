import { describe, expect, it } from "vitest";
import {
  applyConfiguredModelFallback,
  createApiRoutedModelDefinition,
  createOpenAiCompatibleModelDefinition,
  getOpenAiCompatibleModelsEndpoints,
  normalizeOpenAiCompatibleBaseUrl,
  resolveDiscoveredModelContextSize,
  resolveOpenAiCompatibleCompat,
  resolveOpenAiCompatibleMaxTokens,
} from "./provider-runtime";

describe("provider-runtime helpers", () => {
  it("normalizes OpenAI-compatible base urls and discovery endpoints", () => {
    expect(
      normalizeOpenAiCompatibleBaseUrl(
        "https://proxy.example/v1/chat/completions/",
      ),
    ).toBe("https://proxy.example");
    expect(getOpenAiCompatibleModelsEndpoints("https://proxy.example/v1/")).toEqual([
      "https://proxy.example/v1/models",
      "https://proxy.example/models",
    ]);
    expect(getOpenAiCompatibleModelsEndpoints("https://proxy.example")).toEqual([
      "https://proxy.example/v1/models",
      "https://proxy.example/models",
    ]);
  });

  it("builds a manual OpenAI-compatible model definition with the supplied context size", () => {
    expect(
      createOpenAiCompatibleModelDefinition(
        "openai-compatible",
        "custom-model",
        "https://proxy.example/v1/",
        200000,
      ),
    ).toMatchObject({
      id: "custom-model",
      provider: "openai-compatible",
      name: "custom-model",
      api: "openai-completions",
      baseUrl: "https://proxy.example/v1",
      reasoning: true,
      input: ["text"],
      supportsTools: true,
      contextWindow: 200000,
      maxTokens: 40000,
    });

    expect(
      createOpenAiCompatibleModelDefinition(
        "openai-compatible",
        "custom-model",
        "https://proxy.example/v1/",
        32000,
      ).contextWindow,
    ).toBe(32000);
  });

  it("supports image modality when supportsImage is true", () => {
    expect(
      createOpenAiCompatibleModelDefinition(
        "openai-compatible",
        "custom-model",
        "https://proxy.example/v1/",
        128000,
        true,
      ),
    ).toMatchObject({
      id: "custom-model",
      provider: "openai-compatible",
      name: "custom-model",
      api: "openai-completions",
      baseUrl: "https://proxy.example/v1",
      reasoning: true,
      input: ["text", "image"],
      supportsTools: true,
      contextWindow: 128000,
      maxTokens: 25600,
    });

    expect(
      createOpenAiCompatibleModelDefinition(
        "openai-compatible",
        "custom-model",
        "https://proxy.example/v1/",
        128000,
        true,
      ).input,
    ).toEqual(["text", "image"]);
  });

  it("falls back to a provider template when a configured model id is manual", () => {
    expect(
      applyConfiguredModelFallback(
        "manual-model-id",
        undefined,
        {
          id: "gpt-5.5",
          name: "GPT 5.5",
          provider: "openai",
          baseUrl: "https://api.openai.com/v1",
        },
      ),
    ).toEqual({
      id: "manual-model-id",
      name: "manual-model-id",
      provider: "openai",
      baseUrl: "https://api.openai.com/v1",
    });
  });

  it("injects promptCacheSessionHeader via extraCompat on openai paths", () => {
    const def = createApiRoutedModelDefinition(
      "cw:provider-go",
      "deepseek-v4-flash",
      "openai-completions",
      "https://opencode.ai/zen/go/v1",
      128000,
      false,
      undefined,
      { promptCacheSessionHeader: "x-opencode-session" },
    );
    expect(def.compat?.promptCacheSessionHeader).toBe("x-opencode-session");

    // anthropic-messages 路径：SDK 不读 promptCacheSessionHeader，忽略注入
    const anthropic = createApiRoutedModelDefinition(
      "cw:provider-go",
      "qwen3.7-max",
      "anthropic-messages",
      "https://opencode.ai/zen/go",
      128000,
      false,
      undefined,
      { promptCacheSessionHeader: "x-opencode-session" },
    );
    expect(anthropic.api).toBe("anthropic-messages");
  });
});

describe("resolveOpenAiCompatibleCompat", () => {
  it("disables strict mode and selects the moonshot-mfjs flavor on Kimi/Moonshot hosts", () => {
    expect(resolveOpenAiCompatibleCompat("https://api.kimi.com/coding/v1")).toEqual({
      supportsStrictMode: false,
      toolSchemaFlavor: "moonshot-mfjs",
    });
    expect(resolveOpenAiCompatibleCompat("https://api.moonshot.cn/v1")).toEqual({
      supportsStrictMode: false,
      toolSchemaFlavor: "moonshot-mfjs",
    });
    expect(resolveOpenAiCompatibleCompat("https://api.moonshot.ai/v1/")).toEqual({
      supportsStrictMode: false,
      toolSchemaFlavor: "moonshot-mfjs",
    });
  });

  it("enables strict mode on hosts that support it", () => {
    expect(resolveOpenAiCompatibleCompat("https://api.openai.com/v1")).toEqual({
      supportsStrictMode: true,
    });
    expect(resolveOpenAiCompatibleCompat("https://api.deepseek.com")).toEqual({
      supportsStrictMode: true,
    });
    expect(resolveOpenAiCompatibleCompat("https://openrouter.ai/api/v1")).toEqual({
      supportsStrictMode: true,
    });
    expect(resolveOpenAiCompatibleCompat("https://myres.openai.azure.com/openai")).toEqual({
      supportsStrictMode: true,
    });
  });

  it("disables strict mode on unknown hosts", () => {
    expect(resolveOpenAiCompatibleCompat("https://open.bigmodel.cn/api/coding/paas/v4")).toEqual({
      supportsStrictMode: false,
    });
    expect(resolveOpenAiCompatibleCompat("https://ark.cn-beijing.volces.com/api/plan/v3")).toEqual({
      supportsStrictMode: false,
    });
    expect(resolveOpenAiCompatibleCompat("https://api.toskaxy.xyz/v1")).toEqual({
      supportsStrictMode: false,
    });
  });

  it("falls back to non-strict for empty or unparsable base urls", () => {
    expect(resolveOpenAiCompatibleCompat("")).toEqual({ supportsStrictMode: false });
    expect(resolveOpenAiCompatibleCompat("not-a-url")).toEqual({ supportsStrictMode: false });
  });

  it("attaches the resolved compat to synthesized model definitions", () => {
    expect(
      createOpenAiCompatibleModelDefinition(
        "cw:kimi",
        "k3",
        "https://api.kimi.com/coding/v1",
        1_048_576,
      ).compat,
    ).toEqual({ supportsStrictMode: false, toolSchemaFlavor: "moonshot-mfjs" });
    expect(
      createOpenAiCompatibleModelDefinition(
        "cw:proxy",
        "gpt-5.6",
        "https://api.toskaxy.xyz/v1",
        256_000,
      ).compat,
    ).toEqual({ supportsStrictMode: false });
  });
});

describe("resolveDiscoveredModelContextSize", () => {
  it("prefers response metadata over the bundled catalog context size", () => {
    expect(
      resolveDiscoveredModelContextSize({ context_length: 200000 }, 131072),
    ).toBe(200000);
  });

  it("accepts trimmed numeric strings from response metadata", () => {
    expect(
      resolveDiscoveredModelContextSize({ max_model_len: "64000" }),
    ).toBe(64000);
    expect(
      resolveDiscoveredModelContextSize({ contextWindow: " 32000 " }),
    ).toBe(32000);
  });

  it("uses the first valid metadata field in declared priority order", () => {
    expect(
      resolveDiscoveredModelContextSize({
        contextWindow: 100,
        context_length: 200,
        max_model_len: 300,
      }),
    ).toBe(100);
    expect(
      resolveDiscoveredModelContextSize({
        context_window: 200,
        max_context_length: 300,
      }),
    ).toBe(200);
  });

  it("falls back to a valid catalog context size after invalid metadata", () => {
    expect(
      resolveDiscoveredModelContextSize(
        {
          context_length: -5,
          context_window: "abc",
          max_model_len: 64000.5,
        },
        131072,
      ),
    ).toBe(131072);
    expect(
      resolveDiscoveredModelContextSize({ context_length: 0 }, "96000"),
    ).toBe(96000);
  });

  it("uses the discovery default when neither source provides a valid size", () => {
    expect(resolveDiscoveredModelContextSize({}, undefined)).toBe(128000);
    expect(resolveDiscoveredModelContextSize({}, null)).toBe(128000);
    expect(
      resolveDiscoveredModelContextSize(
        { context_length: Number.MAX_SAFE_INTEGER + 1 },
        "xyz",
      ),
    ).toBe(128000);
  });

  it("ignores metadata that is not a plain object", () => {
    expect(resolveDiscoveredModelContextSize(null, 50000)).toBe(50000);
    expect(resolveDiscoveredModelContextSize("junk", undefined)).toBe(128000);
  });
});

describe("resolveOpenAiCompatibleMaxTokens", () => {
  it("maps context windows to the raised global budget", () => {
    expect(resolveOpenAiCompatibleMaxTokens(1_048_576)).toBe(131_072);
    expect(resolveOpenAiCompatibleMaxTokens(655_360)).toBe(131_072);
    expect(resolveOpenAiCompatibleMaxTokens(400_000)).toBe(80_000);
    expect(resolveOpenAiCompatibleMaxTokens(200_000)).toBe(40_000);
    expect(resolveOpenAiCompatibleMaxTokens(128_000)).toBe(25_600);
    expect(resolveOpenAiCompatibleMaxTokens(81_920)).toBe(16_384);
    expect(resolveOpenAiCompatibleMaxTokens(32_000)).toBe(16_384);
    expect(resolveOpenAiCompatibleMaxTokens(8192)).toBe(16_384);
  });

  it("falls back to the cap for invalid context sizes", () => {
    expect(resolveOpenAiCompatibleMaxTokens(NaN)).toBe(131_072);
    expect(resolveOpenAiCompatibleMaxTokens(0)).toBe(131_072);
    expect(resolveOpenAiCompatibleMaxTokens(-1)).toBe(131_072);
  });

  it("keeps prompt + max_tokens within the window at the compaction threshold", () => {
    for (let c = 81920; c <= 1048576; c += 1024) {
      const reserve = Math.max(Math.floor(c * 0.15), 16384);
      const threshold = 0.8 * (c - reserve);
      expect(resolveOpenAiCompatibleMaxTokens(c) + threshold).toBeLessThanOrEqual(c);
    }
  });
});