export interface PromptOverrides {
  default?: {
    appendSystemPrompt?: string;
  };
  plan?: {
    steer?: string;
  };
  orchestrate?: {
    steer?: string;
  };
  subagentChangedFiles?: {
    contract?: string;
  };
  subagentConcurrency?: {
    steer?: string;
  };
}

export function getPromptOverrides(): PromptOverrides;

export function _resetPromptOverridesCache(): void;
