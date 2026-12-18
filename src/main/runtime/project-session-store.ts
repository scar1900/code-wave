import type { AppPhase, AppStatus, RuntimeState } from "@shared/contracts/ipc";
import { createEmptySessionModelOverrides } from "@shared/types/provider";
import { DEFAULT_AGENT_ID } from "@shared/contracts/ipc";

const initialState = (): AppStatus => ({
  projectId: null,
  activeProjectPath: null,
  currentAgentId: DEFAULT_AGENT_ID,
  currentSessionId: null,
  lastSessionFile: null,
  restoreTargetSessionFile: null,
  runtimeState: "idle",
  appPhase: "project-unselected",
  pendingApproval: null,
  lastError: null,
  lastSidecarStderr: null,
  retryAttempt: null,
  retryMaxAttempts: null,
  sessionControls: {
    primaryMode: "build",
    goal: { enabled: false, objective: null },
    loop: { enabled: false, prompt: null, limitLabel: null },
    approvalPolicy: "approval",
    activePlanFilePath: null,
  },
  modelOverrides: createEmptySessionModelOverrides(),
});

let currentState: AppStatus = initialState();

export function getProjectSessionState(): AppStatus {
  return currentState;
}

export function setProjectSessionState(nextState: AppStatus): void {
  currentState = nextState;
}

export function patchProjectSessionState(nextState: Partial<AppStatus>): void {
  currentState = { ...currentState, ...nextState };
}

export function setAppPhase(appPhase: AppPhase): void {
  currentState = { ...currentState, appPhase };
}

// `currentState` 是 active runtime 的状态投影。
// 由 SessionRuntimeRegistry 在 switchActive 成功时调用 setProjectSessionState。
// AgentRuntimeAdapter 不再直连此 store——改为 emit status-change 事件。
// 以下 shim 供 register-ipc.ts 的 getAppStatus handler 使用（读 currentState）。
export function setProjectId(projectId: string | null): void {
  currentState = { ...currentState, projectId };
}

export function setActiveProject(projectPath: string | null): void {
  currentState = { ...currentState, activeProjectPath: projectPath };
}

export function setCurrentAgentId(agentId: string): void {
  currentState = { ...currentState, currentAgentId: agentId };
}

export function setCurrentSessionId(sessionId: string | null): void {
  currentState = { ...currentState, currentSessionId: sessionId };
}

export function setRuntimeState(runtimeState: RuntimeState): void {
  currentState = { ...currentState, runtimeState };
}

export function resetProjectSessionState(): void {
  currentState = initialState();
}
