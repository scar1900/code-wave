import type { PrimarySessionMode, SessionControlsState } from "@shared/contracts/ipc";

export function applyPrimaryModeChange(
  state: SessionControlsState,
  primaryMode: PrimarySessionMode,
): SessionControlsState {
  if (primaryMode === "plan") {
    return {
      ...state,
      primaryMode,
      goal: { enabled: false, objective: null },
      loop: { enabled: false, prompt: null, limitLabel: null },
    };
  }
  return { ...state, primaryMode };
}

export function canEnableGoal(state: SessionControlsState): boolean {
  return state.primaryMode === "build";
}
