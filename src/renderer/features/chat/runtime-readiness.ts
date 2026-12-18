import type { AppPhase } from "@shared/contracts/ipc";

type RuntimeReadinessInput = {
  projectPath: string | null;
  modelDirectoryConfigured: boolean;
  appPhase: AppPhase;
};

export function canSendRuntimeMessage({
  projectPath,
  modelDirectoryConfigured,
  appPhase,
}: RuntimeReadinessInput): boolean {
  return Boolean(projectPath) && modelDirectoryConfigured && appPhase === "ready";
}

export function canAbortRuntimeTurn(appPhase: AppPhase): boolean {
  return appPhase === "streaming" || appPhase === "awaiting-approval";
}
