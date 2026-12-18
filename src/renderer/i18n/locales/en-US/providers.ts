import type { Dictionary } from "../zh-CN";

const providers: Dictionary["providers"] = {
  dialog: {
    title: "Provider Settings",
    copy: "Save a project-scoped provider and default model before starting the runtime.",
    closeAriaLabel: "Close provider settings",
    loadModels: "Load Models",
    advanced: {
      title: "Advanced: Model Routing",
      enabled: "Enabled",
      copy: "Route the smol, slow, and plan roles to distinct models. Roles reuse the main provider and base URL.",
    },
    fields: {
      provider: { label: "Provider" },
      apiKey: {
        label: "API Key",
        placeholder: "Required to save and list models",
      },
      baseUrl: { label: "Base URL" },
      defaultModelId: {
        label: "Default Model ID",
        placeholder: "Enter a model id or load suggestions",
      },
      displayName: {
        label: "Display Name",
        placeholder: "Optional label shown in the composer",
      },
      contextSize: { label: "Context Size" },
      defaultThinkingLevel: { label: "Default Thinking Level" },
      modelId: {
        label: "Model ID",
        placeholder: "Leave blank to skip this role",
      },
    },
  },
  options: {
    openai: "OpenAI",
    "openai-compatible": "OpenAI-Compatible",
    anthropic: "Anthropic",
    openrouter: "OpenRouter",
    xai: "xAI",
    google: "Google",
    "opencode-go": "OpenCode Go",
  },
  thinkingLevels: {
    off: "Off",
    minimal: "Minimal",
    low: "Low",
    medium: "Medium",
    high: "High",
    xhigh: "X-High",
  },
  routingRoles: {
    smol: "Smol (fast/cheap)",
    slow: "Slow (deep)",
    plan: "Plan",
  },
  errors: {
    chooseProvider: "Choose a provider.",
    enterApiKey: "Enter an API key.",
    enterBaseUrl: "Enter a base URL for the OpenAI-compatible provider.",
    enterModelId: "Enter a default model id.",
    roleModelId: "Enter a model id for the {{role}} role or clear the row.",
    openProjectFirst: "Open a project before saving provider settings.",
    loadFailed: "Failed to load provider settings.",
    loadModelsFailed: "Failed to load provider models.",
    saveFailed: "Failed to save provider settings.",
    runtimeIncomplete: "Provider settings are still incomplete.",
    runtimeBootstrapFailed: "Runtime bootstrap failed with the saved provider.",
  },
};

export default providers;
