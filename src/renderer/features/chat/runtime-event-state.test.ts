import { describe, expect, it } from "vitest";
import type { ApprovalRequest, RuntimeEventEnvelope } from "@shared/contracts/ipc";
import { getRuntimeEventStatePatch } from "./runtime-event-state";

const pendingApproval: ApprovalRequest = {
  handle: "test-handle",
  generation: 0,
  requestId: "approval-1",
  toolCallId: "tool-1",
  toolName: "bash",
  commandClass: "read-shell",
  ruleKey: "bash:ls",
  title: "ls -la",
  projectId: "project-a",
  agentId: "default",
  sessionId: "session-a",
};

function createEnvelope(
  event: RuntimeEventEnvelope["event"],
): RuntimeEventEnvelope {
  return {
    handle: "test-handle",
    runtimeInstanceId: "test-instance",
    generation: 0,
    eventSeq: 0,
    projectId: "project-a",
    agentId: "default",
    sessionId: "session-a",
    event,
  };
}

describe("getRuntimeEventStatePatch", () => {
  it("clears stale approvals when runtime leaves awaiting-approval", () => {
    expect(
      getRuntimeEventStatePatch(
        {
          currentSessionId: "session-a",
          runtimeState: "awaiting-approval",
          pendingApproval,
        },
        createEnvelope({
          type: "status",
          runtimeState: "ready",
        }),
      ),
    ).toEqual({
      runtimeState: "ready",
      appPhase: "ready",
      lastError: null,
      pendingApproval: null,
      retryAttempt: null,
      retryMaxAttempts: null,
    });
  });

  it("captures runtime error details from live status events", () => {
    expect(
      getRuntimeEventStatePatch(
        {
          currentSessionId: "session-a",
          runtimeState: "streaming",
          pendingApproval: null,
        },
        createEnvelope({
          type: "status",
          runtimeState: "error",
          detail: "Sidecar process exited (code=1)",
        }),
      ),
    ).toEqual({
      runtimeState: "error",
      appPhase: "runtime-error",
      pendingApproval: null,
      lastError: "Sidecar process exited (code=1)",
      retryAttempt: null,
      retryMaxAttempts: null,
    });
  });

  it("keeps awaiting-approval when session-opened arrives before a new status event", () => {
    expect(
      getRuntimeEventStatePatch(
        {
          currentSessionId: "session-a",
          runtimeState: "streaming",
          pendingApproval,
        },
        { handle: "test-handle", runtimeInstanceId: "test-instance", generation: 0, eventSeq: 0, projectId: "project-a", agentId: "default", sessionId: "session-a", event: { type: "session-opened", sessionId: "session-a", sessionFile: "/tmp/session-a.jsonl", modelOverrides: { build: null, plan: null } } },
      ),
    ).toEqual({
      pendingApproval: null,
      restoringSessionFile: null,
      restoreSessionError: null,
      pendingRestoredSessionOpen: false,
      retryAttempt: null,
      retryMaxAttempts: null,
    });
  });

  it("resets the visible transcript when a different session opens", () => {
    expect(
      getRuntimeEventStatePatch(
        {
          currentSessionId: "session-a",
          runtimeState: "ready",
          pendingApproval,
        },
        { handle: "test-handle", runtimeInstanceId: "test-instance", generation: 0, eventSeq: 0, projectId: "project-a", agentId: "default", sessionId: "session-b", event: { type: "session-opened", sessionId: "session-b", sessionFile: "/tmp/session-b.jsonl", modelOverrides: { build: null, plan: null } } },
      ),
    ).toEqual({
      pendingApproval: null,
      restoringSessionFile: null,
      restoreSessionError: null,
      pendingRestoredSessionOpen: false,
      retryAttempt: null,
      retryMaxAttempts: null,
    });
  });

  it("keeps the current transcript when the same session re-announces itself", () => {
    expect(
      getRuntimeEventStatePatch(
        {
          currentSessionId: "session-a",
          runtimeState: "ready",
          pendingApproval: null,
        },
        createEnvelope({
          type: "session-opened",
          sessionId: "session-a",
          sessionFile: "/tmp/session-a.jsonl",
          modelOverrides: { build: null, plan: null },
        }),
      ),
    ).toEqual({
      pendingApproval: null,
      restoringSessionFile: null,
      restoreSessionError: null,
      pendingRestoredSessionOpen: false,
      retryAttempt: null,
      retryMaxAttempts: null,
    });
  });

  it("session-opened emits patch without timeline clear", () => {
    expect(
      getRuntimeEventStatePatch(
        {
          currentSessionId: "session-a",
          runtimeState: "ready",
          pendingApproval: null,
        },
        { handle: "test-handle", runtimeInstanceId: "test-instance", generation: 0, eventSeq: 0, projectId: "project-a", agentId: "default", sessionId: "session-b", event: { type: "session-opened", sessionId: "session-b", sessionFile: "/tmp/session-b.jsonl", modelOverrides: { build: null, plan: null } } },
      ),
    ).toEqual({
      pendingApproval: null,
      restoringSessionFile: null,
      restoreSessionError: null,
      pendingRestoredSessionOpen: false,
      retryAttempt: null,
      retryMaxAttempts: null,
    });
  });

  it("session-opened omits timeline from patch when session changes", () => {
    const patch = getRuntimeEventStatePatch(
      {
        currentSessionId: null,
        runtimeState: "ready",
        pendingApproval: null,
      },
      { handle: "test-handle", runtimeInstanceId: "test-instance", generation: 0, eventSeq: 0, projectId: "project-a", agentId: "default", sessionId: "session-b", event: { type: "session-opened", sessionId: "session-b", sessionFile: "/tmp/session-b.jsonl", modelOverrides: { build: null, plan: null } } },
    );

    expect(patch).not.toHaveProperty("timeline");
    expect(patch).toEqual({
      pendingApproval: null,
      restoringSessionFile: null,
      restoreSessionError: null,
      pendingRestoredSessionOpen: false,
      retryAttempt: null,
      retryMaxAttempts: null,
    });
  });

  it("retrying status carries retryAttempt and retryMaxAttempts when set", () => {
    const patch = getRuntimeEventStatePatch(
      { currentSessionId: "s", runtimeState: "streaming", pendingApproval: null },
      createEnvelope({
        type: "status",
        runtimeState: "retrying",
        detail: "boom",
        retryAttempt: 3,
        retryMaxAttempts: 5,
      }),
    );
    expect(patch).toEqual({
      runtimeState: "retrying",
      appPhase: "retrying",
      lastError: null,
      pendingApproval: null,
      retryAttempt: 3,
      retryMaxAttempts: 5,
    });
  });

  it("non-retrying status clears retry fields to null", () => {
    const patch = getRuntimeEventStatePatch(
      { currentSessionId: "s", runtimeState: "idle", pendingApproval: null },
      createEnvelope({
        type: "status",
        runtimeState: "ready",
      }),
    );
    expect(patch).toEqual({
      runtimeState: "ready",
      appPhase: "ready",
      lastError: null,
      pendingApproval: null,
      retryAttempt: null,
      retryMaxAttempts: null,
    });
  });
});
