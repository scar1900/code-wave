import type {
  ConfiguredModelRef,
  GlobalModelDirectoryState,
  ProviderInstanceDraft,
  SaveGlobalModelDirectoryInput,
  SupportedProvider,
  ThinkingLevel,
  VisibleRouteGroup,
} from "@shared/types/provider";
import {
  MAX_PARALLEL_SUBAGENTS_DEFAULT,
  MAX_PARALLEL_SUBAGENTS_MAX,
  MAX_PARALLEL_SUBAGENTS_MIN,
  normalizeMaxParallelSubagents,
} from "@shared/types/provider";

export type ConfiguredModelForm = {
  id: string;
  modelName: string;
  modelLabel: string;
  contextSize: string;
  defaultThinkingLevel: ThinkingLevel;
  supportsImage?: boolean;
  api?: string;
  maxTokens?: number;
};

export type ProviderInstanceForm = {
  id: string;
  type: SupportedProvider;
  label: string;
  baseUrl: string;
  apiKey: string;
  /** OAuth 供应商（如 openai-codex）已授权标记；API key 供应商恒为 false。 */
  hasOAuth: boolean;
  models: ConfiguredModelForm[];
};

export type ModelsFormState = {
  providers: ProviderInstanceForm[];
  activeModelRef: ConfiguredModelRef | null;
  routingAssignments: Partial<Record<VisibleRouteGroup, ConfiguredModelRef | null>>;
  mainAgentOrchestrator: boolean;
  maxParallelSubagents: number;
};

export const THINKING_LEVELS: readonly ThinkingLevel[] = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
];

export const VISIBLE_ROUTE_GROUPS: readonly VisibleRouteGroup[] = [
  "default",
  "smol",
  "slow",
  "plan",
  "task",
  "reviewer",
  "browserUse",
];

/** Select options for max parallel subagents (1–16). */
export const MAX_PARALLEL_SUBAGENT_OPTIONS: readonly number[] = Array.from(
  { length: MAX_PARALLEL_SUBAGENTS_MAX - MAX_PARALLEL_SUBAGENTS_MIN + 1 },
  (_, i) => MAX_PARALLEL_SUBAGENTS_MIN + i,
);

export const PROVIDER_TYPE_LABELS: Record<SupportedProvider, string> = {
  "alibaba-coding-plan": "Alibaba Coding Plan",
  anthropic: "Anthropic",
  deepseek: "DeepSeek",
  google: "Google",
  "kimi-code": "Kimi Code",
  "minimax-code-cn": "MiniMax (China)",
  "opencode-go": "OpenCode Go",
  openai: "OpenAI",
  "openai-codex": "ChatGPT Codex (subscription)",
  "openai-compatible": "OpenAI-compatible",
  openrouter: "OpenRouter",
  xai: "xAI",
  "xiaomi-token-plan-cn": "Xiaomi Token Plan (China)",
  "zhipu-coding-plan": "Zhipu Coding Plan",
};

export function resolveProviderDisplayName(provider: {
  label: string;
  type: SupportedProvider;
}): string {
  const trimmed = provider.label.trim();
  return trimmed.length > 0 ? trimmed : PROVIDER_TYPE_LABELS[provider.type];
}

export function formatModelOptionLabel(providerLabel: string, modelLabel: string): string {
  return `${providerLabel}/${modelLabel}`;
}

export function firstAvailableModelRef(
  providers: ReadonlyArray<{ id: string; models: ReadonlyArray<{ id: string }> }>,
): ConfiguredModelRef | null {
  for (const provider of providers) {
    const model = provider.models[0];
    if (model) {
      return { providerId: provider.id, modelId: model.id };
    }
  }
  return null;
}

export function nextActiveModelRefAfterRemoval(
  providers: ReadonlyArray<{ id: string; models: ReadonlyArray<{ id: string }> }>,
  previous: ConfiguredModelRef | null,
): ConfiguredModelRef | null {
  if (
    previous &&
    providers.some(
      (provider) =>
        provider.id === previous.providerId &&
        provider.models.some((model) => model.id === previous.modelId),
    )
  ) {
    return previous;
  }
  return firstAvailableModelRef(providers);
}

export function createEmptyModelsForm(): ModelsFormState {
  return {
    providers: [],
    activeModelRef: null,
    routingAssignments: {},
    mainAgentOrchestrator: true,
    maxParallelSubagents: MAX_PARALLEL_SUBAGENTS_DEFAULT,
  };
}

export function createModelsFormFromDirectory(
  directory: GlobalModelDirectoryState,
): ModelsFormState {
  return {
    providers: directory.providers.map((provider) => ({
      id: provider.id,
      type: provider.type,
      label: provider.label,
      baseUrl: provider.baseUrl,
      apiKey: "",
      hasOAuth: provider.hasOAuth === true,
      models: provider.models.map((model) => ({
        id: model.id,
        modelName: model.modelName,
        modelLabel: model.modelLabel,
        contextSize: String(model.contextSize),
        defaultThinkingLevel: model.defaultThinkingLevel,
        supportsImage: model.supportsImage === true,
        api: model.api,
        maxTokens: model.maxTokens,
      })),
    })),
    activeModelRef: directory.activeModelRef,
    routingAssignments: {
      default: directory.activeModelRef,
      ...directory.routing.assignments,
    },
    mainAgentOrchestrator: directory.mainAgentOrchestrator,
    maxParallelSubagents: normalizeMaxParallelSubagents(
      directory.maxParallelSubagents,
    ),
  };
}

const POSITIVE_INTEGER_RE = /^[1-9]\d*$/;

export function getModelsFormError(state: ModelsFormState): string | null {
  const labels = new Set<string>();
  for (const provider of state.providers) {
    const normalized = provider.label.trim();
    if (!normalized) continue;
    if (labels.has(normalized)) {
      return "settings.models.errors.providerLabelUnique";
    }
    labels.add(normalized);

    for (const model of provider.models) {
      if (!POSITIVE_INTEGER_RE.test(model.contextSize.trim())) {
        return "settings.models.errors.contextSizeInvalid";
      }
    }
  }

  if (state.providers.length > 0 && !state.activeModelRef) {
    return "settings.models.errors.activeModelRequired";
  }

  return null;
}

export function toSaveModelDirectoryInput(state: ModelsFormState): SaveGlobalModelDirectoryInput {
  return {
    providers: state.providers.map(
      (provider): ProviderInstanceDraft => ({
        id: provider.id,
        type: provider.type,
        label: provider.label.trim(),
        baseUrl:
          provider.type === "openai-codex" ? "" : provider.baseUrl.trim(),
        apiKey:
          provider.type === "openai-codex"
            ? undefined
            : provider.apiKey.trim() || undefined,
        models: provider.models.map((model) => ({
          id: model.id,
          modelName: model.modelName.trim(),
          modelLabel: model.modelLabel.trim(),
          contextSize: Number.parseInt(model.contextSize, 10),
          defaultThinkingLevel: model.defaultThinkingLevel,
          supportsImage: model.supportsImage ?? false,
          ...(model.api ? { api: model.api } : {}),
          ...(typeof model.maxTokens === "number"
            ? { maxTokens: model.maxTokens }
            : {}),
        })),
      }),
    ),
    activeModelRef: state.activeModelRef,
    routing: {
      assignments: Object.fromEntries(
        Object.entries(state.routingAssignments)
          .filter(([group, ref]) => group !== "default" && ref != null)
          .map(([group, ref]) => [group, ref]),
      ) as SaveGlobalModelDirectoryInput["routing"]["assignments"],
    },
    mainAgentOrchestrator: state.mainAgentOrchestrator,
    maxParallelSubagents: normalizeMaxParallelSubagents(
      state.maxParallelSubagents,
    ),
  };
}
