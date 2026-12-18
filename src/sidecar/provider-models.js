import { createInterface } from "node:readline";
import { discoverAuthStorage, ModelRegistry } from "@oh-my-pi/pi-coding-agent";
import {
  getBundledModelReferenceIndex,
  resolveModelReference,
} from "@oh-my-pi/pi-catalog/identity";
import {
  getOpenAiCompatibleModelsEndpoints,
  isOpenAiCompatibleProvider,
  resolveDiscoveredModelContextSize,
} from "./provider-runtime";

const OPENAI_CODEX_PROVIDER = "openai-codex";

const lineReader = createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

lineReader.on("line", async (line) => {
  if (!line.trim()) {
    return;
  }

  try {
    const input = JSON.parse(line);
    if (isOpenAiCompatibleProvider(input.provider)) {
      const models = await discoverOpenAiCompatibleModels(input.baseUrl, input.apiKey);
      process.stdout.write(`${JSON.stringify({ ok: true, models })}\n`);
      return;
    }

    const authStorage = await discoverAuthStorage();
    // openai-codex 是 OAuth 供应商：凭据由 SDK AuthStorage 持久化，不需要也
    // 不注入 API key。
    if (input.provider !== OPENAI_CODEX_PROVIDER) {
      authStorage.setRuntimeApiKey(input.provider, input.apiKey);
    }

    const modelRegistry = new ModelRegistry(authStorage);
    if (input.baseUrl.trim()) {
      modelRegistry.registerProvider(input.provider, {
        baseUrl: input.baseUrl.trim(),
        api: "openai-completions",
        apiKey: input.apiKey,
      });
    }

    if (input.provider === OPENAI_CODEX_PROVIDER) {
      // 用已授权 OAuth 凭据强制在线发现 ChatGPT Codex 模型。SDK 17.2.7 的
      // refresh(strategy) 不接受 provider 集合，refreshProvider(providerId,
      // strategy) 是只刷新 openai-codex 的作用域等价实现。
      await modelRegistry.refreshProvider(OPENAI_CODEX_PROVIDER, "online");
    } else {
      await modelRegistry.refresh();
    }

    const models = modelRegistry
      .getAvailable()
      .filter((model) => model.provider === input.provider)
      .map((model) => ({
        id: model.id,
        label: `${model.provider}/${model.id}`,
        contextSize: resolveDiscoveredModelContextSize({}, model.contextWindow),
        supportsImage: Array.isArray(model.input) && model.input.includes("image"),
        ...(input.provider === "opencode-go"
          ? {
              api: typeof model.api === "string" ? model.api : undefined,
              maxTokens: typeof model.maxTokens === "number" ? model.maxTokens : undefined,
            }
          : {}),
      }));

    process.stdout.write(`${JSON.stringify({ ok: true, models })}\n`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stdout.write(`${JSON.stringify({ ok: false, error: message })}\n`);
    process.exitCode = 1;
  } finally {
    lineReader.close();
  }
});

async function discoverOpenAiCompatibleModels(baseUrl, apiKey) {
  const endpoints = getOpenAiCompatibleModelsEndpoints(baseUrl);
  const referenceIndex = getBundledModelReferenceIndex();
  let lastError = null;

  for (const endpoint of endpoints) {
    const response = await fetch(endpoint, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
    });

    if (!response.ok) {
      lastError = `Failed to load models from ${endpoint}: ${response.status} ${response.statusText}`;
      if (response.status === 404) {
        continue;
      }

      throw new Error(lastError);
    }

    const payload = await response.json();
    const models = Array.isArray(payload?.data)
      ? payload.data
      : Array.isArray(payload?.models)
        ? payload.models
        : [];
    const discoveredModels = new Map();
    for (const model of models) {
      const id =
        typeof model?.id === "string"
          ? model.id
          : typeof model?.name === "string"
            ? model.name
            : "";
      if (!id || discoveredModels.has(id)) {
        continue;
      }

      const reference = resolveModelReference(id, referenceIndex);
      const catalogContextSize = reference?.contextWindow ?? undefined;

      let supportsImage = false;
      if (Array.isArray(model.input) && model.input.includes("image")) {
        supportsImage = true;
      } else if (model.modalities?.input?.includes?.("image")) {
        supportsImage = true;
      } else if (model.supports_image || model.supportsImage || model.supports_vision) {
        supportsImage = true;
      } else if (Array.isArray(reference?.input) && reference.input.includes("image")) {
        supportsImage = true;
      }

      discoveredModels.set(id, {
        id,
        label: id,
        contextSize: resolveDiscoveredModelContextSize(model, catalogContextSize),
        supportsImage,
      });
    }

    return [...discoveredModels.values()];
  }

  throw new Error(
    lastError ??
      "Failed to load models from the provider endpoint. Enter a model id manually and save.",
  );
}
