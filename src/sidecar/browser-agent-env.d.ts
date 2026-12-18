export type BrowserAgentRuntime = {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
};

export function setBrowserAgentRuntime(
  runtime: BrowserAgentRuntime | null | undefined,
): void;
export function getBrowserAgentRuntime(): BrowserAgentRuntime | null;
export function mergeBrowserAgentEnv<
  T extends { name?: string; env?: Record<string, string> },
>(servers: readonly T[]): T[];
