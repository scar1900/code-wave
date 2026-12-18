import type {
  AppPhase,
  ApprovalRequest,
  RuntimeEventEnvelope,
  RuntimeState,
} from "@shared/contracts/ipc";
import { getAppPhaseForRuntimeState } from "@shared/contracts/runtime-state";
import {
  clearIgnoredApprovalRequests,
  shouldIgnoreApprovalRequest,
} from "./approval-request-tracker";

type RuntimeEventStateInput = {
  currentSessionId: string | null;
  runtimeState: RuntimeState;
  pendingApproval: ApprovalRequest | null;
};

type RuntimeEventStatePatch = Partial<{
  currentSessionId: string | null;
  runtimeState: RuntimeState;
  appPhase: AppPhase;
  lastError: string | null;
  pendingApproval: ApprovalRequest | null;
  restoringSessionFile: string | null;
  restoreSessionError: string | null;
  pendingRestoredSessionOpen: boolean;
  retryAttempt: number | null;
  retryMaxAttempts: number | null;
}>;

export function getRuntimeEventStatePatch(
  state: RuntimeEventStateInput,
  envelope: RuntimeEventEnvelope,
): RuntimeEventStatePatch {
  if (envelope.event.type === "status") {
    const isRetrying = envelope.event.runtimeState === "retrying";
    return {
      runtimeState: envelope.event.runtimeState,
      appPhase: getAppPhaseForRuntimeState(envelope.event.runtimeState),
      lastError: envelope.event.runtimeState === "error" ? envelope.event.detail ?? null : null,
      pendingApproval:
        envelope.event.runtimeState === "awaiting-approval"
          ? state.pendingApproval
          : null,
      retryAttempt: isRetrying ? (envelope.event.retryAttempt ?? null) : null,
      retryMaxAttempts: isRetrying ? (envelope.event.retryMaxAttempts ?? null) : null,
    };
  }

  if (envelope.event.type === "session-opened") {
    clearIgnoredApprovalRequests();
    // Do NOT update currentSessionId here — ChatPage must pass the
    // pre-event session ID to the timeline reducer, then update
    // currentSessionId after the reducer runs, so same-session
    // events keep the timeline and only new sessions clear it.
    return {
      pendingApproval: null,
      restoringSessionFile: null,
      restoreSessionError: null,
      pendingRestoredSessionOpen: false,
      retryAttempt: null,
      retryMaxAttempts: null,
    };
  }

  if (envelope.event.type === "context-usage") {
    return {};
  }

  if (envelope.event.type === "approval-requested") {
    if (shouldIgnoreApprovalRequest(envelope.event.request.requestId)) {
      return {};
    }
    return {
      pendingApproval: envelope.event.request as ApprovalRequest,
      appPhase: "awaiting-approval",
    };
  }

  return {};
}
