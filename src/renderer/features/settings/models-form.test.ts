import { describe, expect, it } from "vitest";
import {
  createEmptyModelsForm,
  createModelsFormFromDirectory,
  getModelsFormError,
  nextActiveModelRefAfterRemoval,
  toSaveModelDirectoryInput,
} from "./models-form";

describe("models-form helpers", () => {
  it("requires a positive integer context size for every model", () => {
    const state = createEmptyModelsForm();
    state.providers.push({
      id: "provider-a",
      type: "openai-compatible",
      label: "DeepSeek",
      baseUrl: "https://proxy.example/v1",
      apiKey: "secret",
      hasOAuth: false,
      models: [
        {
          id: "model-chat",
          modelName: "deepseek-chat",
          modelLabel: "Chat",
          contextSize: "not-a-number",
          defaultThinkingLevel: "medium",
        },
      ],
    });

    expect(getModelsFormError(state)).toEqual("settings.models.errors.contextSizeInvalid");
  });

  it("requires a unique provider label and an active model ref", () => {
    const state = createEmptyModelsForm();
    state.providers.push({
      id: "provider-a",
      type: "openai-compatible",
      label: "DeepSeek",
      baseUrl: "https://proxy.example/v1",
      apiKey: "secret",
      hasOAuth: false,
      models: [],
    });
    state.providers.push({
      id: "provider-b",
      type: "openai-compatible",
      label: "DeepSeek",
      baseUrl: "https://proxy.example/v1",
      apiKey: "secret",
      hasOAuth: false,
      models: [],
    });

    expect(getModelsFormError(state)).toEqual("settings.models.errors.providerLabelUnique");
  });

  it("maps the visible default route row back onto activeModelRef", () => {
    expect(
      toSaveModelDirectoryInput({
        providers: [
          {
            id: "provider-a",
            type: "openai-compatible",
            label: "DeepSeek",
            baseUrl: "https://proxy.example/v1",
            apiKey: "secret",
            hasOAuth: false,
            models: [
              {
                id: "model-chat",
                modelName: "deepseek-chat",
                modelLabel: "Chat",
                contextSize: "64000",
                defaultThinkingLevel: "medium",
                supportsImage: true,
              },
            ],
          },
        ],
        activeModelRef: { providerId: "provider-a", modelId: "model-chat" },
        routingAssignments: {
          default: { providerId: "provider-a", modelId: "model-chat" },
        },
        mainAgentOrchestrator: true,
        maxParallelSubagents: 3,
      }),
    ).toEqual({
      providers: [
        {
          id: "provider-a",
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
              supportsImage: true,
            },
          ],
        },
      ],
      activeModelRef: { providerId: "provider-a", modelId: "model-chat" },
      routing: { assignments: {} },
      mainAgentOrchestrator: true,
      maxParallelSubagents: 3,
    });
  });

  it("maps an openai-codex form provider to a keyless oauth save input", () => {
    const input = toSaveModelDirectoryInput({
      providers: [
        {
          id: "provider-codex",
          type: "openai-codex",
          label: "ChatGPT Codex",
          baseUrl: "https://ignored.example/v1",
          apiKey: "ignored-key",
          hasOAuth: true,
          models: [
            {
              id: "model-codex",
              modelName: "codex-1",
              modelLabel: "Codex",
              contextSize: "200000",
              defaultThinkingLevel: "medium",
            },
          ],
        },
      ],
      activeModelRef: { providerId: "provider-codex", modelId: "model-codex" },
      routingAssignments: {},
      mainAgentOrchestrator: true,
      maxParallelSubagents: 3,
    });

    // OAuth 供应商：保存 DTO 固定空 baseUrl、不带 apiKey，且绝不携带 hasOAuth。
    const draft = input.providers[0]!;
    expect(draft.baseUrl).toBe("");
    expect(draft.apiKey).toBeUndefined();
    expect(draft).not.toHaveProperty("hasOAuth");
    expect(input).toEqual({
      providers: [
        {
          id: "provider-codex",
          type: "openai-codex",
          label: "ChatGPT Codex",
          baseUrl: "",
          apiKey: undefined,
          models: [
            {
              id: "model-codex",
              modelName: "codex-1",
              modelLabel: "Codex",
              contextSize: 200000,
              defaultThinkingLevel: "medium",
              supportsImage: false,
            },
          ],
        },
      ],
      activeModelRef: { providerId: "provider-codex", modelId: "model-codex" },
      routing: { assignments: {} },
      mainAgentOrchestrator: true,
      maxParallelSubagents: 3,
    });
  });

  it("falls back to the first remaining model after the active provider is removed", () => {
    expect(
      nextActiveModelRefAfterRemoval(
        [
          {
            id: "provider-b",
            models: [{ id: "model-b" }],
          },
        ],
        { providerId: "provider-a", modelId: "model-a" },
      ),
    ).toEqual({ providerId: "provider-b", modelId: "model-b" });
  });

  it("clears the active model when the last configured model is removed", () => {
    expect(
      nextActiveModelRefAfterRemoval(
        [{ id: "provider-a", models: [] }],
        { providerId: "provider-a", modelId: "model-a" },
      ),
    ).toBeNull();
  });

  it("preserves persisted api and maxTokens through the directory round-trip", () => {
    const form = createModelsFormFromDirectory({
      ok: true,
      providers: [
        {
          id: "provider-go",
          type: "opencode-go",
          label: "OpenCode Go",
          baseUrl: "https://opencode.ai/zen/go/v1",
          hasStoredApiKey: true,
          hasOAuth: false,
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
            {
              id: "model-grok",
              modelName: "grok-4.6",
              modelLabel: "Grok 4.6",
              contextSize: 128000,
              defaultThinkingLevel: "medium",
            },
          ],
        },
      ],
      activeModelRef: { providerId: "provider-go", modelId: "model-flash" },
      routing: { assignments: {} },
      mainAgentOrchestrator: true,
      maxParallelSubagents: 3,
      isConfigured: true,
    });
    const saved = toSaveModelDirectoryInput(form);

    const flash = saved.providers[0]!.models[0]!;
    expect(flash.api).toBe("anthropic-messages");
    expect(flash.maxTokens).toBe(32768);

    // 不带 api/maxTokens 的记录保存后不携带对应键。
    const grok = saved.providers[0]!.models[1]!;
    expect(grok).not.toHaveProperty("api");
    expect(grok).not.toHaveProperty("maxTokens");
  });
});
