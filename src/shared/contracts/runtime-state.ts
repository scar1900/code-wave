import type { AppPhase, RuntimeState } from "./ipc";

export function getAppPhaseForRuntimeState(runtimeState: RuntimeState): AppPhase {
  switch (runtimeState) {
    case "idle":
      return "runtime-initializing";
    case "ready":
      return "ready";
    case "streaming":
      return "streaming";
    case "retrying":
      return "retrying";
    case "awaiting-approval":
      return "awaiting-approval";
    case "error":
      return "runtime-error";
  }
}

export function getRuntimeStateAfterApproval(runtimeState: RuntimeState): RuntimeState {
  return runtimeState === "awaiting-approval" ? "ready" : runtimeState;
}

export function getAppPhaseAfterApproval(runtimeState: RuntimeState): AppPhase {
  return getAppPhaseForRuntimeState(getRuntimeStateAfterApproval(runtimeState));
}
