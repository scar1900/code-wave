import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_AGENT_ID } from "@shared/contracts/ipc";
import {
  getProjectSessionState,
  resetProjectSessionState,
  setCurrentAgentId,
  setActiveProject,
  setCurrentSessionId,
  setProjectId,
  setProjectSessionState,
  setRuntimeState,
} from "./project-session-store";

describe("project-session-store", () => {
  beforeEach(() => {
    resetProjectSessionState();
  });

  it("tracks project path, session id, and runtime state together", () => {
    setProjectId("project-1");
    setActiveProject("/tmp/project");
    setCurrentAgentId("agent-a");
    setCurrentSessionId("session-123");
    setRuntimeState("streaming");

    expect(getProjectSessionState()).toEqual({
      projectId: "project-1",
      activeProjectPath: "/tmp/project",
      currentAgentId: "agent-a",
      currentSessionId: "session-123",
      lastSessionFile: null,
      restoreTargetSessionFile: null,
      runtimeState: "streaming",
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
        modelOverrides: { build: null, plan: null },
    });
  });

  it("resets back to the idle baseline", () => {
    setActiveProject("/tmp/project");
    setCurrentSessionId("session-123");
    setRuntimeState("error");

    resetProjectSessionState();

    expect(getProjectSessionState()).toEqual({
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
        modelOverrides: { build: null, plan: null },
    });
  });

  it("tracks app phase, session file, and pending approval metadata", () => {
    setProjectSessionState({
      projectId: "project-1",
      activeProjectPath: "/tmp/project",
      currentAgentId: "default",
      currentSessionId: "session-123",
      lastSessionFile: "/tmp/project/.sessions/session-123.jsonl",
      restoreTargetSessionFile: "/tmp/project/.sessions/session-123.jsonl",
      runtimeState: "awaiting-approval",
      appPhase: "awaiting-approval",
      pendingApproval: {
        handle: "test-handle",
        generation: 0,
        requestId: "approval-1",
        toolCallId: "tool-1",
        toolName: "bash",
        commandClass: "write-shell",
        ruleKey: "bash:git commit",
        title: "git commit -m test",
        projectId: "project-1",
        agentId: "default",
        sessionId: "session-123",
      },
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
        modelOverrides: { build: null, plan: null },
    });

    expect(getProjectSessionState().pendingApproval?.commandClass).toBe("write-shell");
    expect(getProjectSessionState().appPhase).toBe("awaiting-approval");
    expect(getProjectSessionState().lastSessionFile).toContain("session-123.jsonl");
  });

  it("stores session control state with the rest of the project session snapshot", () => {
    setProjectSessionState({
      projectId: "project-1",
      activeProjectPath: "/tmp/project",
      currentAgentId: "default",
      currentSessionId: "session-123",
      lastSessionFile: "/tmp/project/.sessions/session-123.jsonl",
      restoreTargetSessionFile: null,
      runtimeState: "ready",
      appPhase: "ready",
      pendingApproval: null,
      lastError: null,
      lastSidecarStderr: null,
        retryAttempt: null,
        retryMaxAttempts: null,
        sessionControls: {
        primaryMode: "build",
        goal: { enabled: true, objective: "Ship the mention composer", tokenBudget: undefined },
        loop: { enabled: false, prompt: null, limitLabel: null },
        approvalPolicy: "yolo",
        activePlanFilePath: null,
      },
        modelOverrides: { build: null, plan: null },
    });

    expect(getProjectSessionState().sessionControls).toEqual({
      primaryMode: "build",
      goal: { enabled: true, objective: "Ship the mention composer", tokenBudget: undefined },
      loop: { enabled: false, prompt: null, limitLabel: null },
      approvalPolicy: "yolo",
      activePlanFilePath: null,
    });
  });
});
