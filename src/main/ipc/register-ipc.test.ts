vi.mock("@oh-my-pi/pi-natives", () => ({ IsoBackendKind: { AUTO: 0, RCOPY: 1 } }));

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, mkdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_AGENT_ID,
  IPC_CHANNELS,
  type ApprovalRequest,
  type RuntimeEvent,
  type RuntimeEventEnvelope,
  type RuntimeHandle,
  type RuntimeStatusEntry,
  type RuntimeFinalizeInput,
  type RuntimeNewSessionInput,
} from "@shared/contracts/ipc";
import { SidecarError } from "@main/runtime/agent-runtime-adapter";
import { SessionRuntimeError } from "@main/runtime/session-runtime-registry";
import { WriteLockManager } from "@main/runtime/write-lock-manager";
import {
  getProjectSessionState,
  patchProjectSessionState,
  resetProjectSessionState,
  setProjectSessionState,
} from "@main/runtime/project-session-store";
import { createProjectId } from "@main/runtime/project-id";
import type { RuntimeEntry } from "@main/runtime/session-runtime-registry";
import { createEmptySessionModelOverrides } from "@shared/types/provider";

const electronMocks = vi.hoisted(() => ({
  getAllWindows: vi.fn(() => []),
  handle: vi.fn(),
  showOpenDialog: vi.fn(),
  showMessageBox: vi.fn(),
  appRelaunch: vi.fn(),
  appExit: vi.fn(),
  showItemInFolder: vi.fn(),
}));

vi.mock("electron", () => ({
  BrowserWindow: {
    getAllWindows: electronMocks.getAllWindows,
  },
  dialog: {
    showOpenDialog: electronMocks.showOpenDialog,
    showMessageBox: electronMocks.showMessageBox,
  },
  ipcMain: {
    on: vi.fn(),
    handle: electronMocks.handle,
  },
  app: {
    relaunch: electronMocks.appRelaunch,
    exit: electronMocks.appExit,
  },
  shell: {
    showItemInFolder: electronMocks.showItemInFolder,
  },
}));

import { registerIpc } from "./register-ipc";

const mockProjectGitDiffReader = { read: vi.fn() };
const mockProjectTextFileReader = { read: vi.fn() };

const TEST_RUNTIME_HANDLE = "test-handle" as RuntimeHandle;

function createMockRuntimeRegistry(adapter: Record<string, unknown>) {
  const entry = {
    adapter,
    handle: TEST_RUNTIME_HANDLE,
    runtimeInstanceId: "test",
    generation: 0,
    ownerWindowId: 1,
    lifecycle: "ready",
    eventSeqCounter: 0,
    projectPath: "/test",
    projectId: "test-project",
  };
  return {
    getActiveEntry: vi.fn(() => entry),
    getActiveHandle: vi.fn(() => TEST_RUNTIME_HANDLE),
    assertOwned: vi.fn((handle: RuntimeHandle) => ({ ...entry, handle })),
    getStatus: vi.fn(() => (adapter.getStatus as (() => unknown) | undefined)?.()),
    getRuntime: vi.fn(() => entry),
    onRuntimeCreated: vi.fn((listener: (createdEntry: typeof entry) => void) => {
      if (typeof adapter.subscribe === "function") listener(entry);
      return () => {};
    }),
    onActiveHandleChanged: vi.fn(() => () => {}),
    onRuntimeDisposed: vi.fn(() => () => {}),
    nextEventSeq: vi.fn(() => 0),
    createRuntime: vi.fn(),
    getRunningCount: vi.fn(() => 0),
    listRuntimeStatuses: vi.fn((): RuntimeStatusEntry[] => []),
    disposeRuntime: vi.fn(),
    setActiveHandle: vi.fn(),
    switchActive: vi.fn(async (_input, initialize) => {
      (adapter.forceKill as (() => void) | undefined)?.();
      await initialize(adapter);
      return entry;
    }),
    createParallel: vi.fn(async (_input, initialize) => {
      await initialize(adapter);
      return entry;
    }),
    disposeAll: vi.fn(),
    getProjectActiveEntry: vi.fn(() => undefined),
  } as unknown as import("@main/runtime/session-runtime-registry").SessionRuntimeRegistry;
}

describe("registerIpc remembered approval handling", () => {
  beforeEach(() => {
    resetProjectSessionState();
    vi.clearAllMocks();
    electronMocks.getAllWindows.mockReturnValue([]);
  });

  it.each([
    ["allow", "allow_once"],
    ["deny", "reject_once"],
  ] as const)(
    "keeps the runtime ready when remembered %s approval resolves after the sidecar dropped the request",
    async (rememberedDecision, adapterDecision) => {
      let runtimeListener: ((event: RuntimeEventEnvelope) => Promise<void>) | undefined;

      const mockAdapter = {
        getStatus: vi.fn(() => ({ pendingApproval: null })),
        subscribe: vi.fn((listener: (event: RuntimeEventEnvelope) => Promise<void>) => {
          runtimeListener = listener;
          return () => {};
        }),
        resolveApproval: vi
          .fn()
          .mockRejectedValue(
            new SidecarError("unknown-approval-request", "Approval request no longer exists"),
          ),
      };

      const permissionRulesStore = {
        getDecision: vi.fn().mockResolvedValue(rememberedDecision),
        setRule: vi.fn(),
      };

      registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry(mockAdapter),
      providerManager: {
        getGlobalModelDirectory: vi.fn(),
        saveGlobalModelDirectory: vi.fn(),
        setActiveModelRef: vi.fn(),
        getResolvedGlobalRuntimeConfig: vi.fn(),
        listModels: vi.fn(),
      } as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
      uiPreferencesStore: {
        getPreferences: vi.fn(),
        setPreferences: vi.fn(),
      } as unknown as Parameters<typeof registerIpc>[0]["uiPreferencesStore"],
      recentProjectsStore: {
        touchProject: vi.fn(),
        listProjects: vi.fn(),
        removeProject: vi.fn(),
      } as unknown as Parameters<typeof registerIpc>[0]["recentProjectsStore"],
      permissionRulesStore:
        permissionRulesStore as unknown as Parameters<typeof registerIpc>[0]["permissionRulesStore"],
      projectSessionIndexStore: {
        getPointer: vi.fn(),
        setPointer: vi.fn(),
        clearPointer: vi.fn(),
      } as unknown as Parameters<typeof registerIpc>[0]["projectSessionIndexStore"],
      projectSessionCatalog: {
        listProjectSessions: vi.fn(),
        readTranscript: vi.fn(),
        readTranscriptEvents: vi.fn(),
        sessionFileExists: vi.fn(),
        renameSession: vi.fn(),
        getSessionTitle: vi.fn(),
      } as unknown as Parameters<typeof registerIpc>[0]["projectSessionCatalog"],
      gitBranchReader: {
        read: vi.fn(),
      } as unknown as Parameters<typeof registerIpc>[0]["gitBranchReader"],
      projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
      projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
      codewaveMcpStore: {
        listServers: vi.fn().mockResolvedValue([]),
        setEnabled: vi.fn().mockResolvedValue(undefined),
      } as unknown as Parameters<typeof registerIpc>[0]["codewaveMcpStore"],
      runtimeConfigStore: {
        getContextCompressionConfig: vi.fn(),
        setContextCompressionConfig: vi.fn(),
        getProjectMemoryConfig: vi.fn(),
        setProjectMemoryConfig: vi.fn(),
        getGlobalConfig: vi.fn(),
        saveGlobalConfig: vi.fn(),
      },
      marketWorkerAdapter: {
        listMarketplaces: vi.fn(),
        listMarketplacePlugins: vi.fn(),
        installMarketplacePlugin: vi.fn(),
        uninstallMarketplacePlugin: vi.fn(),
        setMarketplacePluginEnabled: vi.fn(),
        addMarketplace: vi.fn(),
        removeMarketplace: vi.fn(),
        refreshMarketplaces: vi.fn(),
        shutdown: vi.fn(),
      } as never,
            getWindows: () => [], });

      const request: ApprovalRequest = {
        handle: TEST_RUNTIME_HANDLE,
        generation: 0,
        requestId: "approval-1",
        toolCallId: "tool-1",
        toolName: "bash",
        commandClass: "write-shell",
        ruleKey: "bash:git commit",
        title: "git commit -m test",
        projectId: "project-a",
        agentId: DEFAULT_AGENT_ID,
        sessionId: "session-a",
      };

    mockAdapter.getStatus.mockReturnValue({ pendingApproval: request } as never);

      setProjectSessionState({
        projectId: "project-a",
        activeProjectPath: "/tmp/project-a",
        currentAgentId: DEFAULT_AGENT_ID,
        currentSessionId: "session-a",
        lastSessionFile: null,
        restoreTargetSessionFile: null,
        runtimeState: "awaiting-approval",
        appPhase: "awaiting-approval",
        pendingApproval: request,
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

      expect(runtimeListener).toBeTypeOf("function");

      await runtimeListener?.({
        handle: TEST_RUNTIME_HANDLE,
        runtimeInstanceId: "test-instance",
        generation: 0,
        eventSeq: 0,
        projectId: "project-a",
        agentId: DEFAULT_AGENT_ID,
        sessionId: "session-a",
        event: {
          type: "approval-requested",
          request,
        },
      });

      expect(permissionRulesStore.getDecision).toHaveBeenCalledWith("project-a", "bash:git commit");
      expect(mockAdapter.resolveApproval).toHaveBeenCalledWith(
        "approval-1",
        adapterDecision,
      );
      expect(getProjectSessionState()).toMatchObject({
        projectId: "project-a",
        activeProjectPath: "/tmp/project-a",
        currentAgentId: DEFAULT_AGENT_ID,
        currentSessionId: "session-a",
        runtimeState: "ready",
        appPhase: "ready",
        pendingApproval: null,
        lastError: null,
      });
    },
  );
});

describe("registerIpc runtimeResolveApproval", () => {
  beforeEach(() => {
    resetProjectSessionState();
    vi.clearAllMocks();
    electronMocks.getAllWindows.mockReturnValue([]);
  });

  it("preserves streaming state when a visible approval is resolved", async () => {
    let runtimeListener: ((event: RuntimeEventEnvelope) => Promise<void>) | undefined;
    const mockAdapter = {
      getStatus: vi.fn(() => ({ pendingApproval: null })),
      subscribe: vi.fn((listener: (event: RuntimeEventEnvelope) => Promise<void>) => {
        runtimeListener = listener;
        return () => {};
      }),
      resolveApproval: vi.fn().mockResolvedValue(undefined),
    };

    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry(mockAdapter),
    providerManager: {
      getGlobalModelDirectory: vi.fn(),
      saveGlobalModelDirectory: vi.fn(),
      setActiveModelRef: vi.fn(),
      getResolvedGlobalRuntimeConfig: vi.fn(),
      listModels: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: {
      getPreferences: vi.fn(),
      setPreferences: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["uiPreferencesStore"],
    recentProjectsStore: {
      touchProject: vi.fn(),
      listProjects: vi.fn(),
      removeProject: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["recentProjectsStore"],
    permissionRulesStore: {
      getDecision: vi.fn(),
      setRule: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["permissionRulesStore"],
    projectSessionIndexStore: {
      getPointer: vi.fn(),
      setPointer: vi.fn(),
      clearPointer: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionIndexStore"],
    projectSessionCatalog: {
      listProjectSessions: vi.fn(),
      readTranscript: vi.fn(),
      readTranscriptEvents: vi.fn(),
      sessionFileExists: vi.fn(),
      renameSession: vi.fn(),
      getSessionTitle: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionCatalog"],
    gitBranchReader: {
      read: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["gitBranchReader"],
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled: vi.fn().mockResolvedValue(undefined),
    } as unknown as Parameters<typeof registerIpc>[0]["codewaveMcpStore"],
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn(),
      saveGlobalConfig: vi.fn(),
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });

    const handle = electronMocks.handle.mock.calls.find(
      ([channel]) => channel === "runtime:resolve-approval",
    )?.[1];

    expect(handle).toBeTypeOf("function");

    const request: ApprovalRequest = {
        handle: TEST_RUNTIME_HANDLE,
        generation: 0,
      requestId: "approval-1",
      toolCallId: "tool-1",
      toolName: "bash",
      commandClass: "write-shell",
      ruleKey: "bash:git commit",
      title: "git commit -m test",
      projectId: "project-a",
      agentId: DEFAULT_AGENT_ID,
      sessionId: "session-a",
    };

    mockAdapter.getStatus.mockReturnValue({ pendingApproval: request } as never);
    await runtimeListener?.({
      handle: TEST_RUNTIME_HANDLE,
      runtimeInstanceId: "test-instance",
      generation: 0,
      eventSeq: 0,
      projectId: "project-a",
      agentId: DEFAULT_AGENT_ID,
      sessionId: "session-a",
      event: { type: "approval-requested", request },
    });

    setProjectSessionState({
      projectId: "project-a",
      activeProjectPath: "/tmp/project-a",
      currentAgentId: DEFAULT_AGENT_ID,
      currentSessionId: "session-a",
      lastSessionFile: null,
      restoreTargetSessionFile: null,
      runtimeState: "streaming",
      appPhase: "awaiting-approval",
      pendingApproval: request,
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

    await expect(
      handle?.({ sender: { id: 1 } }, TEST_RUNTIME_HANDLE, { requestId: "approval-1", decision: "allow_once" }),
    ).resolves.toEqual({ ok: true });

    expect(mockAdapter.resolveApproval).toHaveBeenCalledWith(
      "approval-1",
      "allow_once",
    );
    expect(getProjectSessionState()).toMatchObject({
      runtimeState: "streaming",
      appPhase: "streaming",
      pendingApproval: null,
    });
  });

  it("passes approval feedback through to the runtime adapter", async () => {
    let runtimeListener: ((event: RuntimeEventEnvelope) => Promise<void>) | undefined;
    const mockAdapter = {
      getStatus: vi.fn(() => ({ pendingApproval: null })),
      subscribe: vi.fn((listener: (event: RuntimeEventEnvelope) => Promise<void>) => {
        runtimeListener = listener;
        return () => {};
      }),
      resolveApproval: vi.fn().mockResolvedValue(undefined),
    };

    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry(mockAdapter),
    providerManager: {
      getGlobalModelDirectory: vi.fn(),
      saveGlobalModelDirectory: vi.fn(),
      setActiveModelRef: vi.fn(),
      getResolvedGlobalRuntimeConfig: vi.fn(),
      listModels: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: {
      getPreferences: vi.fn(),
      setPreferences: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["uiPreferencesStore"],
    recentProjectsStore: {
      touchProject: vi.fn(),
      listProjects: vi.fn(),
      removeProject: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["recentProjectsStore"],
    permissionRulesStore: {
      getDecision: vi.fn(),
      setRule: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["permissionRulesStore"],
    projectSessionIndexStore: {
      getPointer: vi.fn(),
      setPointer: vi.fn(),
      clearPointer: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionIndexStore"],
    projectSessionCatalog: {
      listProjectSessions: vi.fn(),
      readTranscript: vi.fn(),
      readTranscriptEvents: vi.fn(),
      sessionFileExists: vi.fn(),
      renameSession: vi.fn(),
      getSessionTitle: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionCatalog"],
    gitBranchReader: {
      read: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["gitBranchReader"],
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled: vi.fn().mockResolvedValue(undefined),
    } as unknown as Parameters<typeof registerIpc>[0]["codewaveMcpStore"],
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn(),
      saveGlobalConfig: vi.fn(),
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });

    const handle = electronMocks.handle.mock.calls.find(
      ([channel]) => channel === "runtime:resolve-approval",
    )?.[1];

    expect(handle).toBeTypeOf("function");

    const request: ApprovalRequest = {
        handle: TEST_RUNTIME_HANDLE,
        generation: 0,
      requestId: "approval-feedback-1",
      toolCallId: "tool-feedback-1",
      toolName: "bash",
      commandClass: "write-shell",
      ruleKey: "bash:npm-run",
      title: "npm run build",
      projectId: "project-a",
      agentId: DEFAULT_AGENT_ID,
      sessionId: "session-a",
    };

    mockAdapter.getStatus.mockReturnValue({ pendingApproval: request } as never);
    await runtimeListener?.({
      handle: TEST_RUNTIME_HANDLE,
      runtimeInstanceId: "test-instance",
      generation: 0,
      eventSeq: 0,
      projectId: "project-a",
      agentId: DEFAULT_AGENT_ID,
      sessionId: "session-a",
      event: { type: "approval-requested", request },
    });

    setProjectSessionState({
      projectId: "project-a",
      activeProjectPath: "/tmp/project-a",
      currentAgentId: DEFAULT_AGENT_ID,
      currentSessionId: "session-a",
      lastSessionFile: null,
      restoreTargetSessionFile: null,
      runtimeState: "awaiting-approval",
      appPhase: "awaiting-approval",
      pendingApproval: request,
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

    await expect(
      handle?.({ sender: { id: 1 } }, TEST_RUNTIME_HANDLE, {
        requestId: "approval-feedback-1",
        decision: "reject_once",
        feedback: "请改成只检查 src 目录",
      }),
    ).resolves.toEqual({ ok: true });

    expect(mockAdapter.resolveApproval).toHaveBeenCalledWith(
      "approval-feedback-1",
      "reject_once",
      "请改成只检查 src 目录",
    );
  });

  it("resolves a tracked approval even when app state no longer points at that request", async () => {
    let runtimeListener: ((event: RuntimeEventEnvelope) => Promise<void>) | undefined;

    const mockAdapter = {
      getStatus: vi.fn(() => ({ pendingApproval: null })),
      subscribe: vi.fn((listener: (event: RuntimeEventEnvelope) => Promise<void>) => {
        runtimeListener = listener;
        return () => {};
      }),
      resolveApproval: vi.fn().mockResolvedValue(undefined),
    };

    const permissionRulesStore = {
      getDecision: vi.fn().mockResolvedValue(null),
      setRule: vi.fn(),
    };

    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry(mockAdapter),
    providerManager: {
      getGlobalModelDirectory: vi.fn(),
      saveGlobalModelDirectory: vi.fn(),
      setActiveModelRef: vi.fn(),
      getResolvedGlobalRuntimeConfig: vi.fn(),
      listModels: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: {
      getPreferences: vi.fn(),
      setPreferences: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["uiPreferencesStore"],
    recentProjectsStore: {
      touchProject: vi.fn(),
      listProjects: vi.fn(),
      removeProject: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["recentProjectsStore"],
    permissionRulesStore:
      permissionRulesStore as unknown as Parameters<typeof registerIpc>[0]["permissionRulesStore"],
    projectSessionIndexStore: {
      getPointer: vi.fn(),
      setPointer: vi.fn(),
      clearPointer: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionIndexStore"],
    projectSessionCatalog: {
      listProjectSessions: vi.fn(),
      readTranscript: vi.fn(),
      readTranscriptEvents: vi.fn(),
      sessionFileExists: vi.fn(),
      renameSession: vi.fn(),
      getSessionTitle: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionCatalog"],
    gitBranchReader: {
      read: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["gitBranchReader"],
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled: vi.fn().mockResolvedValue(undefined),
    } as unknown as Parameters<typeof registerIpc>[0]["codewaveMcpStore"],
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn(),
      saveGlobalConfig: vi.fn(),
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });

    const handle = electronMocks.handle.mock.calls.find(
      ([channel]) => channel === "runtime:resolve-approval",
    )?.[1];

    expect(handle).toBeTypeOf("function");
    expect(runtimeListener).toBeTypeOf("function");

    const originalRequest: ApprovalRequest = {
      handle: TEST_RUNTIME_HANDLE,
      generation: 0,
      requestId: "approval-1",
      toolCallId: "tool-1",
      toolName: "bash",
      commandClass: "write-shell",
      ruleKey: "bash:git commit",
      title: "git commit -m test",
      projectId: "project-a",
      agentId: DEFAULT_AGENT_ID,
      sessionId: "session-a",
    };

    mockAdapter.getStatus.mockReturnValue({ pendingApproval: originalRequest } as never);

    await runtimeListener?.({
      handle: TEST_RUNTIME_HANDLE,
      runtimeInstanceId: "test-instance",
      generation: 0,
      eventSeq: 0,
      projectId: "project-a",
      agentId: DEFAULT_AGENT_ID,
      sessionId: "session-a",
      event: {
        type: "approval-requested",
        request: originalRequest,
      },
    });

    setProjectSessionState({
      projectId: "project-a",
      activeProjectPath: "/tmp/project-a",
      currentAgentId: DEFAULT_AGENT_ID,
      currentSessionId: "session-a",
      lastSessionFile: null,
      restoreTargetSessionFile: null,
      runtimeState: "awaiting-approval",
      appPhase: "awaiting-approval",
      pendingApproval: {
        ...originalRequest,
        requestId: "approval-2",
        toolCallId: "tool-2",
        ruleKey: "bash:git push",
        title: "git push",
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

    await expect(
      handle?.({ sender: { id: 1 } }, TEST_RUNTIME_HANDLE, { requestId: "approval-1", decision: "allow_always" }),
    ).resolves.toEqual({ ok: true });

    expect(permissionRulesStore.setRule).toHaveBeenCalledWith({
      projectId: "project-a",
      commandClass: "write-shell",
      ruleKey: "bash:git commit",
      decision: "allow",
      updatedAt: expect.any(String),
    });
    expect(mockAdapter.resolveApproval).toHaveBeenCalledWith(
      "approval-1",
      "allow_always",
    );
  });
});

describe("registerIpc model directory handlers", () => {
  beforeEach(() => {
    resetProjectSessionState();
    vi.clearAllMocks();
    electronMocks.getAllWindows.mockReturnValue([]);
  });

  it("registers the models:set-active-model IPC handler", async () => {
    setProjectSessionState({
      projectId: "project-a",
      activeProjectPath: "/tmp/project-a",
      currentAgentId: DEFAULT_AGENT_ID,
      currentSessionId: null,
      lastSessionFile: null,
      restoreTargetSessionFile: null,
      runtimeState: "idle",
      appPhase: "ready",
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

    const providerManager = {
      getGlobalModelDirectory: vi.fn(),
      saveGlobalModelDirectory: vi.fn(),
      setActiveModelRef: vi.fn().mockResolvedValue({
        ok: true,
        activeModelRef: { providerId: "provider-a", modelId: "model-a" },
      }),
      getResolvedGlobalRuntimeConfig: vi.fn(),
      listModels: vi.fn(),
    };

    const mockAdapter = {
      getStatus: vi.fn(() => ({ pendingApproval: null })),
      subscribe: vi.fn(() => () => {}),
      switchActiveModel: vi.fn().mockResolvedValue({ switched: true }),
    };

    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry(mockAdapter),
    providerManager: providerManager as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: { getPreferences: vi.fn(), setPreferences: vi.fn() } as never,
    recentProjectsStore: { touchProject: vi.fn(), listProjects: vi.fn(), removeProject: vi.fn() } as never,
    permissionRulesStore: { getDecision: vi.fn(), setRule: vi.fn() } as never,
    projectSessionIndexStore: { getPointer: vi.fn(), setPointer: vi.fn(), clearPointer: vi.fn() } as never,
    projectSessionCatalog: { listProjectSessions: vi.fn(), readTranscript: vi.fn(), readTranscriptEvents: vi.fn(), sessionFileExists: vi.fn(), renameSession: vi.fn(), getSessionTitle: vi.fn() } as never,
    gitBranchReader: { read: vi.fn() } as never,
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled: vi.fn().mockResolvedValue(undefined),
    } as unknown as Parameters<typeof registerIpc>[0]["codewaveMcpStore"],
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn(),
      saveGlobalConfig: vi.fn(),
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });

    const handle = electronMocks.handle.mock.calls.find(
      ([channel]) => channel === "models:set-active-model",
    )?.[1];

    await expect(
      handle?.({ sender: { id: 1 } }, TEST_RUNTIME_HANDLE, { activeModelRef: { providerId: "provider-a", modelId: "model-a" } }),
    ).resolves.toEqual({ ok: true, switchedRuntime: true });
  });

  it("switches the owned runtime when setting an active model", async () => {
    const providerManager = {
      getGlobalModelDirectory: vi.fn(),
      saveGlobalModelDirectory: vi.fn(),
      setActiveModelRef: vi.fn().mockResolvedValue({
        ok: true,
        activeModelRef: { providerId: "provider-a", modelId: "model-a" },
      }),
      getResolvedGlobalRuntimeConfig: vi.fn(),
      listModels: vi.fn(),
    };

    const mockAdapter = {
      getStatus: vi.fn(() => ({ pendingApproval: null })),
      subscribe: vi.fn(() => () => {}),
      switchActiveModel: vi.fn().mockResolvedValue({ switched: true }),
    };

    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry(mockAdapter),
    providerManager: providerManager as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: { getPreferences: vi.fn(), setPreferences: vi.fn() } as never,
    recentProjectsStore: { touchProject: vi.fn(), listProjects: vi.fn(), removeProject: vi.fn() } as never,
    permissionRulesStore: { getDecision: vi.fn(), setRule: vi.fn() } as never,
    projectSessionIndexStore: { getPointer: vi.fn(), setPointer: vi.fn(), clearPointer: vi.fn() } as never,
    projectSessionCatalog: { listProjectSessions: vi.fn(), readTranscript: vi.fn(), readTranscriptEvents: vi.fn(), sessionFileExists: vi.fn(), renameSession: vi.fn(), getSessionTitle: vi.fn() } as never,
    gitBranchReader: { read: vi.fn() } as never,
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled: vi.fn().mockResolvedValue(undefined),
    } as unknown as Parameters<typeof registerIpc>[0]["codewaveMcpStore"],
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn(),
      saveGlobalConfig: vi.fn(),
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });

    const handle = electronMocks.handle.mock.calls.find(
      ([channel]) => channel === "models:set-active-model",
    )?.[1];

    await expect(
      handle?.({ sender: { id: 1 } }, TEST_RUNTIME_HANDLE, { activeModelRef: { providerId: "provider-a", modelId: "model-a" } }),
    ).resolves.toEqual({ ok: true, switchedRuntime: true });

    expect(mockAdapter.switchActiveModel).toHaveBeenCalledWith({
      providerId: "provider-a",
      modelId: "model-a",
    });
  });

  it("does not call providerManager.setActiveModelRef; delegates to adapter and returns overrides", async () => {
    setProjectSessionState({
      projectId: "project-a",
      activeProjectPath: "/tmp/project-a",
      currentAgentId: DEFAULT_AGENT_ID,
      currentSessionId: null,
      lastSessionFile: null,
      restoreTargetSessionFile: null,
      runtimeState: "idle",
      appPhase: "ready",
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

    const providerManager = {
      getGlobalModelDirectory: vi.fn(),
      saveGlobalModelDirectory: vi.fn(),
      setActiveModelRef: vi.fn(),
      getResolvedGlobalRuntimeConfig: vi.fn(),
      listModels: vi.fn(),
    };

    const mockAdapter = {
      getStatus: vi.fn(() => ({ pendingApproval: null })),
      subscribe: vi.fn(() => () => {}),
      switchActiveModel: vi.fn().mockResolvedValue({ switched: true, modelOverrides: { build: { providerId: "provider-a", modelId: "model-a" }, plan: null } }),
    };

    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry(mockAdapter),
    providerManager: providerManager as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: { getPreferences: vi.fn(), setPreferences: vi.fn() } as never,
    recentProjectsStore: { touchProject: vi.fn(), listProjects: vi.fn(), removeProject: vi.fn() } as never,
    permissionRulesStore: { getDecision: vi.fn(), setRule: vi.fn() } as never,
    projectSessionIndexStore: { getPointer: vi.fn(), setPointer: vi.fn(), clearPointer: vi.fn() } as never,
    projectSessionCatalog: { listProjectSessions: vi.fn(), readTranscript: vi.fn(), readTranscriptEvents: vi.fn(), sessionFileExists: vi.fn(), renameSession: vi.fn(), getSessionTitle: vi.fn() } as never,
    gitBranchReader: { read: vi.fn() } as never,
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled: vi.fn().mockResolvedValue(undefined),
    } as unknown as Parameters<typeof registerIpc>[0]["codewaveMcpStore"],
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn(),
      saveGlobalConfig: vi.fn(),
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });

    const handle = electronMocks.handle.mock.calls.find(
      ([channel]) => channel === "models:set-active-model",
    )?.[1];

    await expect(
      handle?.({ sender: { id: 1 } }, TEST_RUNTIME_HANDLE, { activeModelRef: { providerId: "provider-a", modelId: "model-a" } }),
    ).resolves.toEqual({ ok: true, switchedRuntime: true, modelOverrides: { build: { providerId: "provider-a", modelId: "model-a" }, plan: null } });

    expect(providerManager.setActiveModelRef).not.toHaveBeenCalled();
    expect(mockAdapter.switchActiveModel).toHaveBeenCalledTimes(1);
    expect(mockAdapter.switchActiveModel).toHaveBeenCalledWith({ providerId: "provider-a", modelId: "model-a" });
  });

  it("returns the runtime switch failure", async () => {
    setProjectSessionState({
      projectId: "project-a",
      activeProjectPath: "/tmp/project-a",
      currentAgentId: DEFAULT_AGENT_ID,
      currentSessionId: null,
      lastSessionFile: null,
      restoreTargetSessionFile: null,
      runtimeState: "idle",
      appPhase: "ready",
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

    const providerManager = {
      getGlobalModelDirectory: vi.fn(),
      saveGlobalModelDirectory: vi.fn(),
      setActiveModelRef: vi.fn().mockResolvedValue({
        ok: true,
        activeModelRef: { providerId: "provider-a", modelId: "model-a" },
      }),
      getResolvedGlobalRuntimeConfig: vi.fn(),
      listModels: vi.fn(),
    };

    const mockAdapter = {
      getStatus: vi.fn(() => ({ pendingApproval: null })),
      subscribe: vi.fn(() => () => {}),
      switchActiveModel: vi.fn().mockRejectedValue(new Error("sidecar unavailable")),
    };

    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry(mockAdapter),
    providerManager: providerManager as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: { getPreferences: vi.fn(), setPreferences: vi.fn() } as never,
    recentProjectsStore: { touchProject: vi.fn(), listProjects: vi.fn(), removeProject: vi.fn() } as never,
    permissionRulesStore: { getDecision: vi.fn(), setRule: vi.fn() } as never,
    projectSessionIndexStore: { getPointer: vi.fn(), setPointer: vi.fn(), clearPointer: vi.fn() } as never,
    projectSessionCatalog: { listProjectSessions: vi.fn(), readTranscript: vi.fn(), readTranscriptEvents: vi.fn(), sessionFileExists: vi.fn(), renameSession: vi.fn(), getSessionTitle: vi.fn() } as never,
    gitBranchReader: { read: vi.fn() } as never,
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled: vi.fn().mockResolvedValue(undefined),
    } as unknown as Parameters<typeof registerIpc>[0]["codewaveMcpStore"],
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn(),
      saveGlobalConfig: vi.fn(),
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });

    const handle = electronMocks.handle.mock.calls.find(
      ([channel]) => channel === "models:set-active-model",
    )?.[1];

    await expect(
      handle?.({ sender: { id: 1 } }, TEST_RUNTIME_HANDLE, { activeModelRef: { providerId: "provider-a", modelId: "model-a" } }),
    ).resolves.toEqual({ ok: false, reason: "sidecar unavailable" });

    expect(mockAdapter.switchActiveModel).toHaveBeenCalledWith({
      providerId: "provider-a",
      modelId: "model-a",
    });
  });
});

describe("registerIpc models:save-directory", () => {
  beforeEach(() => {
    resetProjectSessionState();
    vi.clearAllMocks();
    electronMocks.getAllWindows.mockReturnValue([]);
  });

  it("returns the validation error object from saveGlobalModelDirectory directly", async () => {
    const errorResult = { ok: false, reason: "Duplicate provider ID" } as const;

    const providerManager = {
      getGlobalModelDirectory: vi.fn(),
      saveGlobalModelDirectory: vi.fn().mockResolvedValue(errorResult),
      setActiveModelRef: vi.fn(),
      getResolvedGlobalRuntimeConfig: vi.fn(),
      listModels: vi.fn(),
    };

    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry({
      subscribe: vi.fn(() => () => {}),
      switchActiveModel: vi.fn(),
    }),
    providerManager: providerManager as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: { getPreferences: vi.fn(), setPreferences: vi.fn() } as never,
    recentProjectsStore: { touchProject: vi.fn(), listProjects: vi.fn(), removeProject: vi.fn() } as never,
    permissionRulesStore: { getDecision: vi.fn(), setRule: vi.fn() } as never,
    projectSessionIndexStore: { getPointer: vi.fn(), setPointer: vi.fn(), clearPointer: vi.fn() } as never,
    projectSessionCatalog: { listProjectSessions: vi.fn(), readTranscript: vi.fn(), readTranscriptEvents: vi.fn(), sessionFileExists: vi.fn(), renameSession: vi.fn(), getSessionTitle: vi.fn() } as never,
    gitBranchReader: { read: vi.fn() } as never,
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled: vi.fn().mockResolvedValue(undefined),
    } as unknown as Parameters<typeof registerIpc>[0]["codewaveMcpStore"],
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn(),
      saveGlobalConfig: vi.fn(),
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });

    const handle = electronMocks.handle.mock.calls.find(
      ([channel]) => channel === "models:save-directory",
    )?.[1];

    const input = {
      providers: [],
      activeModelRef: null,
      routing: { assignments: {} },
      mainAgentOrchestrator: true,
      maxParallelSubagents: 3,
    };

    await expect(handle?.({}, input)).resolves.toEqual(errorResult);
    expect(providerManager.saveGlobalModelDirectory).toHaveBeenCalledWith(input);
  });

  it("maps an unexpected saveGlobalModelDirectory throw to save-failed", async () => {
    const providerManager = {
      getGlobalModelDirectory: vi.fn(),
      saveGlobalModelDirectory: vi.fn().mockRejectedValue(new Error("disk full")),
      setActiveModelRef: vi.fn(),
      getResolvedGlobalRuntimeConfig: vi.fn(),
      listModels: vi.fn(),
    };

    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry({
      subscribe: vi.fn(() => () => {}),
      switchActiveModel: vi.fn(),
    }),
    providerManager: providerManager as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: { getPreferences: vi.fn(), setPreferences: vi.fn() } as never,
    recentProjectsStore: { touchProject: vi.fn(), listProjects: vi.fn(), removeProject: vi.fn() } as never,
    permissionRulesStore: { getDecision: vi.fn(), setRule: vi.fn() } as never,
    projectSessionIndexStore: { getPointer: vi.fn(), setPointer: vi.fn(), clearPointer: vi.fn() } as never,
    projectSessionCatalog: { listProjectSessions: vi.fn(), readTranscript: vi.fn(), readTranscriptEvents: vi.fn(), sessionFileExists: vi.fn(), renameSession: vi.fn(), getSessionTitle: vi.fn() } as never,
    gitBranchReader: { read: vi.fn() } as never,
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled: vi.fn().mockResolvedValue(undefined),
    } as unknown as Parameters<typeof registerIpc>[0]["codewaveMcpStore"],
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn(),
      saveGlobalConfig: vi.fn(),
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });

    const handle = electronMocks.handle.mock.calls.find(
      ([channel]) => channel === "models:save-directory",
    )?.[1];

    const input = {
      providers: [],
      activeModelRef: null,
      routing: { assignments: {} },
      mainAgentOrchestrator: true,
      maxParallelSubagents: 3,
    };

    await expect(handle?.({}, input)).resolves.toEqual({
      ok: false,
      reason: "save-failed",
    });
  });
});

describe("registerIpc status error propagation", () => {
  beforeEach(() => {
    resetProjectSessionState();
    vi.clearAllMocks();
    electronMocks.getAllWindows.mockReturnValue([]);
  });

  it("stores sidecar error details in project session state", async () => {
    let runtimeListener: ((event: RuntimeEventEnvelope) => Promise<void>) | undefined;

    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry({
      subscribe: vi.fn((listener: (event: RuntimeEventEnvelope) => Promise<void>) => {
        runtimeListener = listener;
        return () => {};
      }),
      resolveApproval: vi.fn(),
    }),
    providerManager: {
      getGlobalModelDirectory: vi.fn(),
      saveGlobalModelDirectory: vi.fn(),
      setActiveModelRef: vi.fn(),
      getResolvedGlobalRuntimeConfig: vi.fn(),
      listModels: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: {
      getPreferences: vi.fn(),
      setPreferences: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["uiPreferencesStore"],
    recentProjectsStore: {
      touchProject: vi.fn(),
      listProjects: vi.fn(),
      removeProject: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["recentProjectsStore"],
    permissionRulesStore: {
      getDecision: vi.fn(),
      setRule: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["permissionRulesStore"],
    projectSessionIndexStore: {
      getPointer: vi.fn(),
      setPointer: vi.fn(),
      clearPointer: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionIndexStore"],
    projectSessionCatalog: {
      listProjectSessions: vi.fn(),
      readTranscript: vi.fn(),
      readTranscriptEvents: vi.fn(),
      sessionFileExists: vi.fn(),
      renameSession: vi.fn(),
      getSessionTitle: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionCatalog"],
    gitBranchReader: {
      read: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["gitBranchReader"],
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled: vi.fn().mockResolvedValue(undefined),
    } as unknown as Parameters<typeof registerIpc>[0]["codewaveMcpStore"],
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn(),
      saveGlobalConfig: vi.fn(),
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });

    expect(runtimeListener).toBeTypeOf("function");

    await runtimeListener?.({
      handle: TEST_RUNTIME_HANDLE,
      runtimeInstanceId: "test-instance",
      generation: 0,
      eventSeq: 0,
      projectId: "project-a",
      agentId: DEFAULT_AGENT_ID,
      sessionId: "session-a",
      event: {
        type: "status",
        runtimeState: "error",
        detail: "Sidecar process exited (code=1)\nstack line 1",
      },
    });

    expect(getProjectSessionState()).toMatchObject({
      runtimeState: "error",
      appPhase: "runtime-error",
      lastError: "Sidecar process exited (code=1)\nstack line 1",
    });
  });
});

describe("registerIpc 后台 runtime session-opened 不污染前台", () => {
  beforeEach(() => {
    resetProjectSessionState();
    vi.clearAllMocks();
    electronMocks.getAllWindows.mockReturnValue([]);
  });

  function buildEnvelopProjectA(
    listener: (event: RuntimeEventEnvelope) => Promise<void>,
  ): Promise<void> {
    return listener({
      handle: TEST_RUNTIME_HANDLE,
      runtimeInstanceId: "test-instance",
      generation: 0,
      eventSeq: 0,
      projectId: "project-a",
      agentId: DEFAULT_AGENT_ID,
      sessionId: "session-a",
      event: {
        type: "session-opened",
        sessionId: "session-a",
        sessionFile: "/tmp/proj-a/.sessions/session-a.jsonl",
        modelOverrides: createEmptySessionModelOverrides(),
      },
    });
  }

  it("指针与最近项目写入 entry 自己的 projectId/projectPath", async () => {
    let runtimeListener: ((event: RuntimeEventEnvelope) => Promise<void>) | undefined;
    const touchProject = vi.fn();
    const setPointer = vi.fn();

    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry({
      subscribe: vi.fn((listener: (event: RuntimeEventEnvelope) => Promise<void>) => {
        runtimeListener = listener;
        return () => {};
      }),
      resolveApproval: vi.fn(),
    }),
    providerManager: {} as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: {
      getPreferences: vi.fn(),
      setPreferences: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["uiPreferencesStore"],
    recentProjectsStore: {
      touchProject,
      listProjects: vi.fn(),
      removeProject: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["recentProjectsStore"],
    permissionRulesStore: {
      getDecision: vi.fn(),
      setRule: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["permissionRulesStore"],
    projectSessionIndexStore: {
      getPointer: vi.fn(),
      setPointer,
      clearPointer: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionIndexStore"],
    projectSessionCatalog: {} as unknown as Parameters<typeof registerIpc>[0]["projectSessionCatalog"],
    gitBranchReader: { read: vi.fn() } as never,
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled: vi.fn().mockResolvedValue(undefined),
    } as never,
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn(),
      saveGlobalConfig: vi.fn(),
    } as never,
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });

    expect(runtimeListener).toBeTypeOf("function");
    await buildEnvelopProjectA(runtimeListener!);

    expect(setPointer).toHaveBeenCalledTimes(1);
    expect(setPointer).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: "test-project" }),
    );
    expect(touchProject).toHaveBeenCalledTimes(1);
    expect(touchProject).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: "test-project",
        projectPath: "/test",
      }),
    );
  });

  it("非活动 runtime 的 session-opened 不改写前台 currentSessionId", async () => {
    let runtimeListener: ((event: RuntimeEventEnvelope) => Promise<void>) | undefined;

    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: {
      ...createMockRuntimeRegistry({
        subscribe: vi.fn((listener: (event: RuntimeEventEnvelope) => Promise<void>) => {
          runtimeListener = listener;
          return () => {};
        }),
        resolveApproval: vi.fn(),
      }),
      // 后台 runtime：单例的活动 handle 指向别处
      getActiveHandle: vi.fn(() => "other-handle" as RuntimeHandle),
    } as unknown as Parameters<typeof registerIpc>[0]["runtimeRegistry"],
    providerManager: {} as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: {
      getPreferences: vi.fn(),
      setPreferences: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["uiPreferencesStore"],
    recentProjectsStore: {
      touchProject: vi.fn(),
      listProjects: vi.fn(),
      removeProject: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["recentProjectsStore"],
    permissionRulesStore: {
      getDecision: vi.fn(),
      setRule: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["permissionRulesStore"],
    projectSessionIndexStore: {
      getPointer: vi.fn(),
      setPointer: vi.fn(),
      clearPointer: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionIndexStore"],
    projectSessionCatalog: {} as unknown as Parameters<typeof registerIpc>[0]["projectSessionCatalog"],
    gitBranchReader: { read: vi.fn() } as never,
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled: vi.fn().mockResolvedValue(undefined),
    } as never,
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn(),
      saveGlobalConfig: vi.fn(),
    } as never,
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });

    // 前台单例先处于另一个会话（属于另一个项目 runtime）。
    setProjectSessionState({
      projectId: "project-foreground",
      activeProjectPath: "/tmp/proj-foreground",
      currentAgentId: DEFAULT_AGENT_ID,
      currentSessionId: "session-foreground",
      lastSessionFile: null,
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
        goal: { enabled: false, objective: null },
        loop: { enabled: false, prompt: null, limitLabel: null },
        approvalPolicy: "approval",
        activePlanFilePath: null,
      },
      modelOverrides: createEmptySessionModelOverrides(),
    });

    expect(runtimeListener).toBeTypeOf("function");
    await buildEnvelopProjectA(runtimeListener!);

    expect(getProjectSessionState().currentSessionId).toBe("session-foreground");
  });
});

describe("registerIpc project:get-git-branch", () => {
  beforeEach(() => {
    resetProjectSessionState();
    vi.clearAllMocks();
    electronMocks.getAllWindows.mockReturnValue([]);
  });

  it("returns the injected branch snapshot for a valid project path", async () => {
    const gitBranchReader = {
      read: vi.fn().mockResolvedValue({
        ok: true,
        branchName: "main",
        isDetached: false,
        commitSha: null,
      }),
    };

    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry({
      subscribe: vi.fn(() => () => {}),
    }),
    providerManager: {
      getGlobalModelDirectory: vi.fn(),
      saveGlobalModelDirectory: vi.fn(),
      setActiveModelRef: vi.fn(),
      getResolvedGlobalRuntimeConfig: vi.fn(),
      listModels: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: {
      getPreferences: vi.fn(),
      setPreferences: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["uiPreferencesStore"],
    recentProjectsStore: {
      touchProject: vi.fn(),
      listProjects: vi.fn(),
      removeProject: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["recentProjectsStore"],
    permissionRulesStore: {
      getDecision: vi.fn(),
      setRule: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["permissionRulesStore"],
    projectSessionIndexStore: {
      getPointer: vi.fn(),
      setPointer: vi.fn(),
      clearPointer: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionIndexStore"],
    projectSessionCatalog: {
      listProjectSessions: vi.fn(),
      readTranscript: vi.fn(),
      readTranscriptEvents: vi.fn(),
      sessionFileExists: vi.fn(),
      renameSession: vi.fn(),
      getSessionTitle: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionCatalog"],
    gitBranchReader:
      gitBranchReader as unknown as Parameters<typeof registerIpc>[0]["gitBranchReader"],
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled: vi.fn().mockResolvedValue(undefined),
    } as unknown as Parameters<typeof registerIpc>[0]["codewaveMcpStore"],
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn(),
      saveGlobalConfig: vi.fn(),
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });

    const handle = electronMocks.handle.mock.calls.find(
      ([channel]) => channel === "project:get-git-branch",
    )?.[1];

    await expect(handle?.({}, { projectPath: "/tmp/project" })).resolves.toEqual({
      ok: true,
      branchName: "main",
      isDetached: false,
      commitSha: null,
    });
    expect(gitBranchReader.read).toHaveBeenCalledWith("/tmp/project");
  });
});

describe("registerIpc external skill providers + relaunch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const buildHandlers = (overrides?: {
    getExternalSkillProviders?: ReturnType<typeof vi.fn>;
    setExternalSkillProviders?: ReturnType<typeof vi.fn>;
  }) => {
    const uiPreferencesStore = {
      getPreferences: vi.fn(),
      setPreferences: vi.fn(),
      getExternalSkillProviders:
        overrides?.getExternalSkillProviders ??
        vi.fn(async () => ({
          claude: false,
          codex: false,
          cursor: false,
          gemini: false,
          cline: false,
          windsurf: false,
          vscode: false,
          github: false,
          opencode: false,
          "claude-plugins": false,
        })),
      setExternalSkillProviders:
        overrides?.setExternalSkillProviders ??
        vi.fn(async (partial: Record<string, boolean>) => ({
          claude: false,
          codex: false,
          cursor: false,
          gemini: false,
          cline: false,
          windsurf: false,
          vscode: false,
          github: false,
          opencode: false,
          "claude-plugins": false,
          ...partial,
        })),
    };

    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry({
      subscribe: vi.fn(() => () => {}),
    }),
    providerManager: {
      getGlobalModelDirectory: vi.fn(),
      saveGlobalModelDirectory: vi.fn(),
      setActiveModelRef: vi.fn(),
      getResolvedGlobalRuntimeConfig: vi.fn(),
      listModels: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore:
      uiPreferencesStore as unknown as Parameters<typeof registerIpc>[0]["uiPreferencesStore"],
    recentProjectsStore: {} as Parameters<typeof registerIpc>[0]["recentProjectsStore"],
    permissionRulesStore: {
      getDecision: vi.fn(),
      setRule: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["permissionRulesStore"],
    projectSessionIndexStore: {
      getPointer: vi.fn(),
      setPointer: vi.fn(),
      clearPointer: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionIndexStore"],
    projectSessionCatalog: {
      listProjectSessions: vi.fn(),
      readTranscript: vi.fn(),
      readTranscriptEvents: vi.fn(),
      sessionFileExists: vi.fn(),
      renameSession: vi.fn(),
      getSessionTitle: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionCatalog"],
    gitBranchReader: { read: vi.fn() } as unknown as Parameters<
      typeof registerIpc
    >[0]["gitBranchReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled: vi.fn().mockResolvedValue(undefined),
    } as unknown as Parameters<typeof registerIpc>[0]["codewaveMcpStore"],
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn(),
      saveGlobalConfig: vi.fn(),
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });

    return { uiPreferencesStore };
  };

  const getHandler = (channel: string) =>
    electronMocks.handle.mock.calls.find(([c]) => c === channel)?.[1] as
      | ((event: unknown, input: unknown) => Promise<unknown>)
      | undefined;

  it("returns the stored toggles for external-skill-providers:get", async () => {
    const { uiPreferencesStore } = buildHandlers({
      getExternalSkillProviders: vi.fn(async () => ({
        claude: true,
        codex: false,
        cursor: false,
        gemini: false,
        cline: false,
        windsurf: false,
        vscode: false,
        github: false,
        opencode: false,
        "claude-plugins": false,
      })),
    });

    const handler = getHandler("external-skill-providers:get");
    const result = (await handler?.({}, undefined)) as { ok: true; toggles: { claude: boolean } };
    expect(result.ok).toBe(true);
    expect(result.toggles.claude).toBe(true);
    expect(uiPreferencesStore.getExternalSkillProviders).toHaveBeenCalled();
  });

  it("writes validated toggles via setExternalSkillProviders and returns merged toggles", async () => {
    const setMock = vi.fn(async (partial: Record<string, boolean>) => ({
      claude: false,
      codex: false,
      cursor: false,
      gemini: false,
      cline: false,
      windsurf: false,
      vscode: false,
      github: false,
      opencode: false,
      "claude-plugins": false,
      ...partial,
    }));
    buildHandlers({ setExternalSkillProviders: setMock });

    const handler = getHandler("external-skill-providers:set");
    const result = (await handler?.({}, { toggles: { claude: true, bogus: true } })) as {
      ok: true;
      toggles: Record<string, boolean>;
    };
    expect(result.ok).toBe(true);
    expect(result.toggles.claude).toBe(true);
    expect(setMock).toHaveBeenCalledWith({ claude: true });
    expect(setMock).not.toHaveBeenCalledWith(expect.objectContaining({ bogus: true }));
  });

  it("returns ok with current toggles when payload has no valid entries", async () => {
    const setMock = vi.fn();
    buildHandlers({ setExternalSkillProviders: setMock });

    const handler = getHandler("external-skill-providers:set");
    const result = (await handler?.({}, { toggles: { future: true } })) as {
      ok: true;
      toggles: Record<string, boolean>;
    };
    expect(result.ok).toBe(true);
    expect(setMock).not.toHaveBeenCalled();
  });

  it("rejects non-object payload for set", async () => {
    buildHandlers();

    const handler = getHandler("external-skill-providers:set");
    const result = (await handler?.({}, "not-an-object")) as { ok: false; reason: string };
    expect(result.ok).toBe(false);
  });

  it("relaunch handler calls app.relaunch and app.exit", async () => {
    buildHandlers();

    const handler = getHandler("app:relaunch");
    const result = (await handler?.({}, undefined)) as { ok: true };
    expect(result.ok).toBe(true);
    expect(electronMocks.appRelaunch).toHaveBeenCalled();
    expect(electronMocks.appExit).toHaveBeenCalledWith(0);
  });
});

describe("registerIpc projects archive", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const registerWithArchiveStore = (
    archiveProject: ReturnType<typeof vi.fn>,
    unarchiveProject: ReturnType<typeof vi.fn>,
  ): void => {
    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry({
      subscribe: vi.fn(() => () => {}),
    }),
    providerManager: {} as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: { getPreferences: vi.fn(), setPreferences: vi.fn() } as never,
    recentProjectsStore: {
      touchProject: vi.fn(),
      listProjects: vi.fn(),
      removeProject: vi.fn(),
      archiveProject,
      unarchiveProject,
    } as unknown as Parameters<typeof registerIpc>[0]["recentProjectsStore"],
    permissionRulesStore: { getDecision: vi.fn(), setRule: vi.fn() } as never,
    projectSessionIndexStore: { getPointer: vi.fn(), setPointer: vi.fn(), clearPointer: vi.fn() } as never,
    projectSessionCatalog: {} as unknown as Parameters<typeof registerIpc>[0]["projectSessionCatalog"],
    gitBranchReader: { read: vi.fn() } as never,
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: { listServers: vi.fn().mockResolvedValue([]), setEnabled: vi.fn() } as never,
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn(),
      saveGlobalConfig: vi.fn(),
    } as never,
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [] });
  };

  const getChannelHandler = (channel: string): ((event: unknown, input: unknown) => Promise<unknown>) => {
    const handler = electronMocks.handle.mock.calls.find(([c]) => c === channel)?.[1];
    if (typeof handler !== "function") {
      throw new Error(`Missing handler: ${channel}`);
    }
    return handler as (event: unknown, input: unknown) => Promise<unknown>;
  };

  it("projectsArchive returns ok when the store archives the project", async () => {
    const archiveProject = vi.fn().mockResolvedValue(true);
    registerWithArchiveStore(archiveProject, vi.fn().mockResolvedValue(false));

    await expect(
      getChannelHandler(IPC_CHANNELS.projectsArchive)({}, "/tmp/project-a"),
    ).resolves.toEqual({ ok: true });
    expect(archiveProject).toHaveBeenCalledTimes(1);
    expect(archiveProject).toHaveBeenCalledWith("/tmp/project-a");
  });

  it("projectsArchive returns not-found when the store cannot find the project", async () => {
    const archiveProject = vi.fn().mockResolvedValue(false);
    registerWithArchiveStore(archiveProject, vi.fn().mockResolvedValue(false));

    await expect(
      getChannelHandler(IPC_CHANNELS.projectsArchive)({}, "/tmp/missing"),
    ).resolves.toEqual({ ok: false, reason: "not-found" });
    expect(archiveProject).toHaveBeenCalledWith("/tmp/missing");
  });

  it("projectsUnarchive returns ok when the store unarchives the project", async () => {
    const unarchiveProject = vi.fn().mockResolvedValue(true);
    registerWithArchiveStore(vi.fn().mockResolvedValue(false), unarchiveProject);

    await expect(
      getChannelHandler(IPC_CHANNELS.projectsUnarchive)({}, "/tmp/project-b"),
    ).resolves.toEqual({ ok: true });
    expect(unarchiveProject).toHaveBeenCalledTimes(1);
    expect(unarchiveProject).toHaveBeenCalledWith("/tmp/project-b");
  });

  it("projectsUnarchive returns not-found when the store cannot find the project", async () => {
    const unarchiveProject = vi.fn().mockResolvedValue(false);
    registerWithArchiveStore(vi.fn().mockResolvedValue(false), unarchiveProject);

    await expect(
      getChannelHandler(IPC_CHANNELS.projectsUnarchive)({}, "/tmp/missing"),
    ).resolves.toEqual({ ok: false, reason: "not-found" });
    expect(unarchiveProject).toHaveBeenCalledWith("/tmp/missing");
  });
});

describe("registerIpc mcpGetServers", () => {
  beforeEach(() => {
    resetProjectSessionState();
    vi.clearAllMocks();
    electronMocks.getAllWindows.mockReturnValue([]);
  });

  it("returns ok with servers from the store", async () => {
    const servers = [
      { name: "figma", enabled: true, type: "stdio", command: "npx" },
      { name: "api", enabled: false, type: "streamable", url: "https://example.com" },
    ];
    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry({ subscribe: vi.fn(() => () => {}) }),
    providerManager: {
      getGlobalModelDirectory: vi.fn(),
      saveGlobalModelDirectory: vi.fn(),
      setActiveModelRef: vi.fn(),
      getResolvedGlobalRuntimeConfig: vi.fn(),
      listModels: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: {
      getPreferences: vi.fn(),
      setPreferences: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["uiPreferencesStore"],
    recentProjectsStore: {
      touchProject: vi.fn(),
      listProjects: vi.fn(),
      removeProject: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["recentProjectsStore"],
    permissionRulesStore: {
      getDecision: vi.fn(),
      setRule: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["permissionRulesStore"],
    projectSessionIndexStore: {
      getPointer: vi.fn(),
      setPointer: vi.fn(),
      clearPointer: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionIndexStore"],
    projectSessionCatalog: {
      listProjectSessions: vi.fn(),
      readTranscript: vi.fn(),
      readTranscriptEvents: vi.fn(),
      sessionFileExists: vi.fn(),
      renameSession: vi.fn(),
      getSessionTitle: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionCatalog"],
    gitBranchReader: {
      read: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["gitBranchReader"],
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue(servers),
      setEnabled: vi.fn().mockResolvedValue(undefined),
    } as unknown as Parameters<typeof registerIpc>[0]["codewaveMcpStore"],
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn(),
      saveGlobalConfig: vi.fn(),
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });

    const call = electronMocks.handle.mock.calls.find(
      ([channel]) => channel === "mcp:get-servers",
    );
    expect(call).toBeDefined();
    const handler = call?.[1] as (event: unknown) => Promise<unknown>;
    const result = await handler({});
    expect(result).toEqual({ ok: true, servers });
  });

  it("returns ok:false when the store throws", async () => {
    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry({ subscribe: vi.fn(() => () => {}) }),
    providerManager: {
      getGlobalModelDirectory: vi.fn(),
      saveGlobalModelDirectory: vi.fn(),
      setActiveModelRef: vi.fn(),
      getResolvedGlobalRuntimeConfig: vi.fn(),
      listModels: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: {
      getPreferences: vi.fn(),
      setPreferences: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["uiPreferencesStore"],
    recentProjectsStore: {
      touchProject: vi.fn(),
      listProjects: vi.fn(),
      removeProject: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["recentProjectsStore"],
    permissionRulesStore: {
      getDecision: vi.fn(),
      setRule: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["permissionRulesStore"],
    projectSessionIndexStore: {
      getPointer: vi.fn(),
      setPointer: vi.fn(),
      clearPointer: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionIndexStore"],
    projectSessionCatalog: {
      listProjectSessions: vi.fn(),
      readTranscript: vi.fn(),
      readTranscriptEvents: vi.fn(),
      sessionFileExists: vi.fn(),
      renameSession: vi.fn(),
      getSessionTitle: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionCatalog"],
    gitBranchReader: {
      read: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["gitBranchReader"],
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockRejectedValue(new Error("disk error")),
      setEnabled: vi.fn().mockResolvedValue(undefined),
    } as unknown as Parameters<typeof registerIpc>[0]["codewaveMcpStore"],
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn(),
      saveGlobalConfig: vi.fn(),
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });

    const call = electronMocks.handle.mock.calls.find(
      ([channel]) => channel === "mcp:get-servers",
    );
    const handler = call?.[1] as (event: unknown) => Promise<unknown>;
    const result = await handler({});
    expect(result).toEqual({ ok: false, reason: "disk error" });
  });
});
describe("registerIpc mcpSetServerEnabled", () => {
  beforeEach(() => {
    resetProjectSessionState();
    vi.clearAllMocks();
    electronMocks.getAllWindows.mockReturnValue([]);
  });

  it("calls setEnabled and returns ok", async () => {
    const setEnabled = vi.fn().mockResolvedValue(undefined);
    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry({ subscribe: vi.fn(() => () => {}) }),
    providerManager: {
      getGlobalModelDirectory: vi.fn(),
      saveGlobalModelDirectory: vi.fn(),
      setActiveModelRef: vi.fn(),
      getResolvedGlobalRuntimeConfig: vi.fn(),
      listModels: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: {
      getPreferences: vi.fn(),
      setPreferences: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["uiPreferencesStore"],
    recentProjectsStore: {
      touchProject: vi.fn(),
      listProjects: vi.fn(),
      removeProject: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["recentProjectsStore"],
    permissionRulesStore: {
      getDecision: vi.fn(),
      setRule: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["permissionRulesStore"],
    projectSessionIndexStore: {
      getPointer: vi.fn(),
      setPointer: vi.fn(),
      clearPointer: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionIndexStore"],
    projectSessionCatalog: {
      listProjectSessions: vi.fn(),
      readTranscript: vi.fn(),
      readTranscriptEvents: vi.fn(),
      sessionFileExists: vi.fn(),
      renameSession: vi.fn(),
      getSessionTitle: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionCatalog"],
    gitBranchReader: {
      read: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["gitBranchReader"],
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled,
    } as unknown as Parameters<typeof registerIpc>[0]["codewaveMcpStore"],
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn(),
      saveGlobalConfig: vi.fn(),
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });

    const call = electronMocks.handle.mock.calls.find(
      ([channel]) => channel === "mcp:set-server-enabled",
    );
    expect(call).toBeDefined();
    const handler = call?.[1] as (event: unknown, input: unknown) => Promise<unknown>;
    const result = await handler({}, { serverName: "figma", enabled: false });
    expect(setEnabled).toHaveBeenCalledWith("figma", false);
    expect(result).toEqual({ ok: true });
  });

  it("returns ok:false when setEnabled throws", async () => {
    const setEnabled = vi.fn().mockRejectedValue(new Error("server not found"));
    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry({ subscribe: vi.fn(() => () => {}) }),
    providerManager: {
      getGlobalModelDirectory: vi.fn(),
      saveGlobalModelDirectory: vi.fn(),
      setActiveModelRef: vi.fn(),
      getResolvedGlobalRuntimeConfig: vi.fn(),
      listModels: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: {
      getPreferences: vi.fn(),
      setPreferences: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["uiPreferencesStore"],
    recentProjectsStore: {
      touchProject: vi.fn(),
      listProjects: vi.fn(),
      removeProject: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["recentProjectsStore"],
    permissionRulesStore: {
      getDecision: vi.fn(),
      setRule: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["permissionRulesStore"],
    projectSessionIndexStore: {
      getPointer: vi.fn(),
      setPointer: vi.fn(),
      clearPointer: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionIndexStore"],
    projectSessionCatalog: {
      listProjectSessions: vi.fn(),
      readTranscript: vi.fn(),
      readTranscriptEvents: vi.fn(),
      sessionFileExists: vi.fn(),
      renameSession: vi.fn(),
      getSessionTitle: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionCatalog"],
    gitBranchReader: {
      read: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["gitBranchReader"],
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled,
    } as unknown as Parameters<typeof registerIpc>[0]["codewaveMcpStore"],
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn(),
      saveGlobalConfig: vi.fn(),
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });

    const call = electronMocks.handle.mock.calls.find(
      ([channel]) => channel === "mcp:set-server-enabled",
    );
    const handler = call?.[1] as (event: unknown, input: unknown) => Promise<unknown>;
    const result = await handler({}, { serverName: "unknown", enabled: true });
    expect(result).toEqual({ ok: false, reason: "server not found" });
  });
});

describe("registerIpc mcpAuthorizeServer / mcpGetAuthStates", () => {
  beforeEach(() => {
    resetProjectSessionState();
    vi.clearAllMocks();
    electronMocks.getAllWindows.mockReturnValue([]);
  });

  it("returns ok:false when there is no active adapter", async () => {
    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: {
      ...createMockRuntimeRegistry({}),
      getActiveEntry: vi.fn(() => undefined),
    } as unknown as Parameters<typeof registerIpc>[0]["runtimeRegistry"],
    providerManager: {
      getGlobalModelDirectory: vi.fn(),
      saveGlobalModelDirectory: vi.fn(),
      setActiveModelRef: vi.fn(),
      getResolvedGlobalRuntimeConfig: vi.fn(),
      listModels: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: {
      getPreferences: vi.fn(),
      setPreferences: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["uiPreferencesStore"],
    recentProjectsStore: {
      touchProject: vi.fn(),
      listProjects: vi.fn(),
      removeProject: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["recentProjectsStore"],
    permissionRulesStore: {
      getDecision: vi.fn(),
      setRule: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["permissionRulesStore"],
    projectSessionIndexStore: {
      getPointer: vi.fn(),
      setPointer: vi.fn(),
      clearPointer: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionIndexStore"],
    projectSessionCatalog: {
      listProjectSessions: vi.fn(),
      readTranscript: vi.fn(),
      readTranscriptEvents: vi.fn(),
      sessionFileExists: vi.fn(),
      renameSession: vi.fn(),
      getSessionTitle: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionCatalog"],
    gitBranchReader: {
      read: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["gitBranchReader"],
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["codewaveMcpStore"],
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn(),
      saveGlobalConfig: vi.fn(),
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });

    const authStatesCall = electronMocks.handle.mock.calls.find(
      ([channel]) => channel === IPC_CHANNELS.mcpGetAuthStates,
    );
    expect(authStatesCall).toBeDefined();
    const authStatesHandler = authStatesCall?.[1] as (event: unknown, input: unknown) => Promise<unknown>;
    await expect(authStatesHandler({}, { serverNames: ["itsaplan"] })).resolves.toEqual({
      ok: false,
      reason: "Runtime not initialized",
    });

    const authorizeCall = electronMocks.handle.mock.calls.find(
      ([channel]) => channel === IPC_CHANNELS.mcpAuthorizeServer,
    );
    expect(authorizeCall).toBeDefined();
    const authorizeHandler = authorizeCall?.[1] as (event: unknown, input: unknown) => Promise<unknown>;
    await expect(authorizeHandler({}, { serverName: "itsaplan" })).resolves.toEqual({
      ok: false,
      reason: "Runtime not initialized",
    });
  });

  it("passes serverNames through to adapter.getMcpAuthStates", async () => {
    const getMcpAuthStates = vi.fn().mockResolvedValue({ ok: true, states: { itsaplan: "unauthorized" } });
    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry({
      subscribe: vi.fn(() => () => {}),
      getMcpAuthStates,
    }),
    providerManager: {
      getGlobalModelDirectory: vi.fn(),
      saveGlobalModelDirectory: vi.fn(),
      setActiveModelRef: vi.fn(),
      getResolvedGlobalRuntimeConfig: vi.fn(),
      listModels: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: {
      getPreferences: vi.fn(),
      setPreferences: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["uiPreferencesStore"],
    recentProjectsStore: {
      touchProject: vi.fn(),
      listProjects: vi.fn(),
      removeProject: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["recentProjectsStore"],
    permissionRulesStore: {
      getDecision: vi.fn(),
      setRule: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["permissionRulesStore"],
    projectSessionIndexStore: {
      getPointer: vi.fn(),
      setPointer: vi.fn(),
      clearPointer: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionIndexStore"],
    projectSessionCatalog: {
      listProjectSessions: vi.fn(),
      readTranscript: vi.fn(),
      readTranscriptEvents: vi.fn(),
      sessionFileExists: vi.fn(),
      renameSession: vi.fn(),
      getSessionTitle: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionCatalog"],
    gitBranchReader: {
      read: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["gitBranchReader"],
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["codewaveMcpStore"],
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn(),
      saveGlobalConfig: vi.fn(),
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });

    const call = electronMocks.handle.mock.calls.find(
      ([channel]) => channel === IPC_CHANNELS.mcpGetAuthStates,
    );
    expect(call).toBeDefined();
    const handler = call?.[1] as (event: unknown, input: unknown) => Promise<unknown>;
    const result = await handler({}, { serverNames: ["itsaplan", 42] });
    expect(getMcpAuthStates).toHaveBeenCalledWith(["itsaplan"]);
    expect(result).toEqual({ ok: true, states: { itsaplan: "unauthorized" } });
  });

  it("passes serverName through to adapter.authorizeMcpServer", async () => {
    const authorizeMcpServer = vi.fn().mockResolvedValue({ ok: true });
    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry({
      subscribe: vi.fn(() => () => {}),
      authorizeMcpServer,
    }),
    providerManager: {
      getGlobalModelDirectory: vi.fn(),
      saveGlobalModelDirectory: vi.fn(),
      setActiveModelRef: vi.fn(),
      getResolvedGlobalRuntimeConfig: vi.fn(),
      listModels: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: {
      getPreferences: vi.fn(),
      setPreferences: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["uiPreferencesStore"],
    recentProjectsStore: {
      touchProject: vi.fn(),
      listProjects: vi.fn(),
      removeProject: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["recentProjectsStore"],
    permissionRulesStore: {
      getDecision: vi.fn(),
      setRule: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["permissionRulesStore"],
    projectSessionIndexStore: {
      getPointer: vi.fn(),
      setPointer: vi.fn(),
      clearPointer: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionIndexStore"],
    projectSessionCatalog: {
      listProjectSessions: vi.fn(),
      readTranscript: vi.fn(),
      readTranscriptEvents: vi.fn(),
      sessionFileExists: vi.fn(),
      renameSession: vi.fn(),
      getSessionTitle: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionCatalog"],
    gitBranchReader: {
      read: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["gitBranchReader"],
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["codewaveMcpStore"],
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn(),
      saveGlobalConfig: vi.fn(),
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });

    const call = electronMocks.handle.mock.calls.find(
      ([channel]) => channel === IPC_CHANNELS.mcpAuthorizeServer,
    );
    expect(call).toBeDefined();
    const handler = call?.[1] as (event: unknown, input: unknown) => Promise<unknown>;
    const result = await handler({}, { serverName: "itsaplan" });
    expect(authorizeMcpServer).toHaveBeenCalledWith({ serverName: "itsaplan" });
    expect(result).toEqual({ ok: true });
  });

  it("returns ok:false for empty serverName without calling the adapter", async () => {
    const authorizeMcpServer = vi.fn();
    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry({
      subscribe: vi.fn(() => () => {}),
      authorizeMcpServer,
    }),
    providerManager: {
      getGlobalModelDirectory: vi.fn(),
      saveGlobalModelDirectory: vi.fn(),
      setActiveModelRef: vi.fn(),
      getResolvedGlobalRuntimeConfig: vi.fn(),
      listModels: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: {
      getPreferences: vi.fn(),
      setPreferences: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["uiPreferencesStore"],
    recentProjectsStore: {
      touchProject: vi.fn(),
      listProjects: vi.fn(),
      removeProject: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["recentProjectsStore"],
    permissionRulesStore: {
      getDecision: vi.fn(),
      setRule: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["permissionRulesStore"],
    projectSessionIndexStore: {
      getPointer: vi.fn(),
      setPointer: vi.fn(),
      clearPointer: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionIndexStore"],
    projectSessionCatalog: {
      listProjectSessions: vi.fn(),
      readTranscript: vi.fn(),
      readTranscriptEvents: vi.fn(),
      sessionFileExists: vi.fn(),
      renameSession: vi.fn(),
      getSessionTitle: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionCatalog"],
    gitBranchReader: {
      read: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["gitBranchReader"],
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["codewaveMcpStore"],
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn(),
      saveGlobalConfig: vi.fn(),
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });

    const call = electronMocks.handle.mock.calls.find(
      ([channel]) => channel === IPC_CHANNELS.mcpAuthorizeServer,
    );
    expect(call).toBeDefined();
    const handler = call?.[1] as (event: unknown, input: unknown) => Promise<unknown>;
    const result = await handler({}, { serverName: "" });
    expect(result).toEqual({ ok: false, reason: "Invalid input" });
    expect(authorizeMcpServer).not.toHaveBeenCalled();
  });
});

describe("registerIpc context compression config", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetProjectSessionState();
    electronMocks.getAllWindows.mockReturnValue([]);
  });

  it("pushes context compression updates into the running sidecar after saving config", async () => {
    const updateContextCompressionConfig = vi.fn().mockResolvedValue({ ok: true });
    const setContextCompressionConfig = vi.fn().mockResolvedValue(undefined);

    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry({
      subscribe: vi.fn(() => () => {}),
      updateContextCompressionConfig,
    }),
    providerManager: {
      getGlobalModelDirectory: vi.fn(),
      saveGlobalModelDirectory: vi.fn(),
      setActiveModelRef: vi.fn(),
      getResolvedGlobalRuntimeConfig: vi.fn(),
      listModels: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: {
      getPreferences: vi.fn(),
      setPreferences: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["uiPreferencesStore"],
    recentProjectsStore: {
      touchProject: vi.fn(),
      listProjects: vi.fn(),
      removeProject: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["recentProjectsStore"],
    permissionRulesStore: {
      getDecision: vi.fn(),
      setRule: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["permissionRulesStore"],
    projectSessionIndexStore: {
      getPointer: vi.fn(),
      setPointer: vi.fn(),
      clearPointer: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionIndexStore"],
    projectSessionCatalog: {
      listProjectSessions: vi.fn(),
      readTranscript: vi.fn(),
      readTranscriptEvents: vi.fn(),
      sessionFileExists: vi.fn(),
      renameSession: vi.fn(),
      getSessionTitle: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionCatalog"],
    gitBranchReader: {
      read: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["gitBranchReader"],
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled: vi.fn().mockResolvedValue(undefined),
    } as unknown as Parameters<typeof registerIpc>[0]["codewaveMcpStore"],
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn().mockResolvedValue({
        autoThreshold: 0.8,
      }),
      setContextCompressionConfig,
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn(),
      saveGlobalConfig: vi.fn(),
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });

    const setCall = electronMocks.handle.mock.calls.find(
      ([channel]) => channel === "context-compression:set-config",
    );
    expect(setCall).toBeDefined();
    const handler = setCall?.[1] as (
      event: unknown,
      projectPath: string,
      config: { autoThreshold: 0.6 | 0.7 | 0.8 },
    ) => Promise<unknown>;

    const config = { autoThreshold: 0.7 as const };
    const result = await handler({}, "/tmp/project-a", config);

    expect(setContextCompressionConfig).toHaveBeenCalledWith("/tmp/project-a", config);
    expect(updateContextCompressionConfig).toHaveBeenCalledWith(config);
    expect(result).toEqual({ ok: true });
  });
});

describe("registerIpc builtin skill toggles", () => {
  beforeEach(() => {
    resetProjectSessionState();
    vi.clearAllMocks();
    electronMocks.getAllWindows.mockReturnValue([]);
  });

  it("reads builtin skill toggles for a project", async () => {
    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry({ subscribe: vi.fn(() => () => {}) }),
    providerManager: {
      getGlobalModelDirectory: vi.fn(),
      saveGlobalModelDirectory: vi.fn(),
      setActiveModelRef: vi.fn(),
      getResolvedGlobalRuntimeConfig: vi.fn(),
      listModels: vi.fn(),
    } as never,
    uiPreferencesStore: { getPreferences: vi.fn(), setPreferences: vi.fn() } as never,
    recentProjectsStore: { touchProject: vi.fn(), listProjects: vi.fn(), removeProject: vi.fn() } as never,
    permissionRulesStore: { getDecision: vi.fn(), setRule: vi.fn() } as never,
    projectSessionIndexStore: { getPointer: vi.fn(), setPointer: vi.fn(), clearPointer: vi.fn() } as never,
    projectSessionCatalog: {
      listProjectSessions: vi.fn(),
      readTranscript: vi.fn(),
      readTranscriptEvents: vi.fn(),
      sessionFileExists: vi.fn(),
      renameSession: vi.fn(),
      getSessionTitle: vi.fn(),
    } as never,
    gitBranchReader: { read: vi.fn() } as never,
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled: vi.fn().mockResolvedValue(undefined),
    } as never,
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn().mockResolvedValue({
        version: 2,
        providers: [],
        activeModelRef: null,
        routing: { assignments: {} },
        mainAgentOrchestrator: true,
        maxParallelSubagents: 3,
        contextCompression: { autoThreshold: 0.8 },
        builtinSkillToggles: {
          "-tmp-project-a": { "api-codegen": true },
        },
      }),
      saveGlobalConfig: vi.fn(),
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });

    const handle = electronMocks.handle.mock.calls.find(
      ([channel]) => channel === "builtin-skill-toggles:get",
    )?.[1];

    await expect(handle?.({}, "/tmp/project-a")).resolves.toEqual({
      ok: true,
      toggles: { "api-codegen": true },
    });
  });

  it("merges boolean toggle writes and strips false values", async () => {
    const saveGlobalConfig = vi.fn();

    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry({ subscribe: vi.fn(() => () => {}) }),
    providerManager: {
      getGlobalModelDirectory: vi.fn(),
      saveGlobalModelDirectory: vi.fn(),
      setActiveModelRef: vi.fn(),
      getResolvedGlobalRuntimeConfig: vi.fn(),
      listModels: vi.fn(),
    } as never,
    uiPreferencesStore: { getPreferences: vi.fn(), setPreferences: vi.fn() } as never,
    recentProjectsStore: { touchProject: vi.fn(), listProjects: vi.fn(), removeProject: vi.fn() } as never,
    permissionRulesStore: { getDecision: vi.fn(), setRule: vi.fn() } as never,
    projectSessionIndexStore: { getPointer: vi.fn(), setPointer: vi.fn(), clearPointer: vi.fn() } as never,
    projectSessionCatalog: {
      listProjectSessions: vi.fn(),
      readTranscript: vi.fn(),
      readTranscriptEvents: vi.fn(),
      sessionFileExists: vi.fn(),
      renameSession: vi.fn(),
      getSessionTitle: vi.fn(),
    } as never,
    gitBranchReader: { read: vi.fn() } as never,
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled: vi.fn().mockResolvedValue(undefined),
    } as never,
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn().mockResolvedValue({
        version: 2,
        providers: [],
        activeModelRef: null,
        routing: { assignments: {} },
        mainAgentOrchestrator: true,
        maxParallelSubagents: 3,
        contextCompression: { autoThreshold: 0.8 },
        builtinSkillToggles: {
          "-tmp-project-a": { "api-codegen": true, "init-harness": true },
        },
      }),
      saveGlobalConfig,
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });

    const handle = electronMocks.handle.mock.calls.find(
      ([channel]) => channel === "builtin-skill-toggles:set",
    )?.[1];

    await expect(
      handle?.({}, "/tmp/project-a", {
        toggles: { "api-codegen": false, "new-skill": true, bad: "nope" },
      }),
    ).resolves.toEqual({
      ok: true,
      toggles: { "init-harness": true, "new-skill": true },
    });

    expect(saveGlobalConfig).toHaveBeenCalledWith(
      expect.objectContaining({
        builtinSkillToggles: {
          "-tmp-project-a": { "init-harness": true, "new-skill": true },
        },
      }),
    );
  });

  it("passes project builtin skill toggles into runtime bootstrap", async () => {
    const initializeWithConfig = vi.fn().mockResolvedValue(undefined);

    const mockAdapter = {
      subscribe: vi.fn(() => () => {}),
      initializeWithConfig,
      getRuntimeIdentity: vi.fn(() => ({
        handle: TEST_RUNTIME_HANDLE,
        runtimeInstanceId: "test",
        generation: 0,
      })),
    };
    const runtimeRegistry = createMockRuntimeRegistry(mockAdapter);

    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry,
    providerManager: {
      getGlobalModelDirectory: vi.fn(),
      saveGlobalModelDirectory: vi.fn(),
      setActiveModelRef: vi.fn(),
      getResolvedGlobalRuntimeConfig: vi.fn().mockResolvedValue({
        providers: [],
        activeModelRef: { providerId: "p1", modelId: "m1" },
        routing: { assignments: {} },
        mainAgentOrchestrator: true,
        maxParallelSubagents: 3,
        contextCompression: { autoThreshold: 0.8 },
      }),
      listModels: vi.fn(),
    } as never,
    uiPreferencesStore: {
      getPreferences: vi.fn().mockResolvedValue({ composerApprovalPolicy: "approval" }),
      setPreferences: vi.fn(),
    } as never,
    recentProjectsStore: { touchProject: vi.fn(), listProjects: vi.fn(), removeProject: vi.fn() } as never,
    permissionRulesStore: { getDecision: vi.fn(), setRule: vi.fn() } as never,
    projectSessionIndexStore: { getPointer: vi.fn(), setPointer: vi.fn(), clearPointer: vi.fn() } as never,
    projectSessionCatalog: {
      listProjectSessions: vi.fn(),
      readTranscript: vi.fn(),
      readTranscriptEvents: vi.fn(),
      sessionFileExists: vi.fn(),
      renameSession: vi.fn(),
      getSessionTitle: vi.fn(),
    } as never,
    gitBranchReader: { read: vi.fn() } as never,
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled: vi.fn().mockResolvedValue(undefined),
    } as never,
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn().mockResolvedValue({
        version: 2,
        providers: [],
        activeModelRef: null,
        routing: { assignments: {} },
        mainAgentOrchestrator: true,
        maxParallelSubagents: 3,
        contextCompression: { autoThreshold: 0.8 },
        builtinSkillToggles: {
          "-tmp-project-a": { "api-codegen": true },
        },
      }),
      saveGlobalConfig: vi.fn(),
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });

    const handle = electronMocks.handle.mock.calls.find(
      ([channel]) => channel === "runtime:initialize",
    )?.[1];

    await handle?.({ sender: { id: 1 } }, {
      projectId: "project-a",
      projectPath: "/tmp/project-a",
    });

    expect(initializeWithConfig).toHaveBeenCalledWith(
      expect.objectContaining({
        projectPath: "/tmp/project-a",
        builtinSkillToggles: { "api-codegen": true },
      }),
      expect.any(Object),
    );
  });
});

describe("registerIpc project:get-git-diff", () => {
  beforeEach(() => {
    resetProjectSessionState();
    vi.clearAllMocks();
    electronMocks.getAllWindows.mockReturnValue([]);
  });

  it("delegates to projectGitDiffReader for valid input", async () => {
    const projectGitDiffReader = {
      read: vi.fn().mockResolvedValue({
        ok: true,
        diff: { branch: "main", files: [], additions: 0, deletions: 0 },
      }),
    };

    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry({
      subscribe: vi.fn(() => () => {}),
    }),
    providerManager: {
      getGlobalModelDirectory: vi.fn(),
      saveGlobalModelDirectory: vi.fn(),
      setActiveModelRef: vi.fn(),
      getResolvedGlobalRuntimeConfig: vi.fn(),
      listModels: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: {
      getPreferences: vi.fn(),
      setPreferences: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["uiPreferencesStore"],
    recentProjectsStore: {
      touchProject: vi.fn(),
      listProjects: vi.fn(),
      removeProject: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["recentProjectsStore"],
    permissionRulesStore: {
      getDecision: vi.fn(),
      setRule: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["permissionRulesStore"],
    projectSessionIndexStore: {
      getPointer: vi.fn(),
      setPointer: vi.fn(),
      clearPointer: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionIndexStore"],
    projectSessionCatalog: {
      listProjectSessions: vi.fn(),
      readTranscript: vi.fn(),
      readTranscriptEvents: vi.fn(),
      sessionFileExists: vi.fn(),
      renameSession: vi.fn(),
      getSessionTitle: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionCatalog"],
    gitBranchReader: {
      read: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["gitBranchReader"],
    projectGitDiffReader:
      projectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader:
      mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled: vi.fn().mockResolvedValue(undefined),
    } as unknown as Parameters<typeof registerIpc>[0]["codewaveMcpStore"],
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn(),
      saveGlobalConfig: vi.fn(),
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });

    const handle = electronMocks.handle.mock.calls.find(
      ([channel]) => channel === "project:get-git-diff",
    )?.[1];

    await expect(handle?.({}, { projectPath: "/tmp/project" })).resolves.toEqual({
      ok: true,
      diff: { branch: "main", files: [], additions: 0, deletions: 0 },
    });
    expect(projectGitDiffReader.read).toHaveBeenCalledWith("/tmp/project");
  });

  it("returns typed failure for missing projectPath", async () => {
    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry({
      subscribe: vi.fn(() => () => {}),
    }),
    providerManager: {
      getGlobalModelDirectory: vi.fn(),
      saveGlobalModelDirectory: vi.fn(),
      setActiveModelRef: vi.fn(),
      getResolvedGlobalRuntimeConfig: vi.fn(),
      listModels: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: {
      getPreferences: vi.fn(),
      setPreferences: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["uiPreferencesStore"],
    recentProjectsStore: {
      touchProject: vi.fn(),
      listProjects: vi.fn(),
      removeProject: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["recentProjectsStore"],
    permissionRulesStore: {
      getDecision: vi.fn(),
      setRule: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["permissionRulesStore"],
    projectSessionIndexStore: {
      getPointer: vi.fn(),
      setPointer: vi.fn(),
      clearPointer: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionIndexStore"],
    projectSessionCatalog: {
      listProjectSessions: vi.fn(),
      readTranscript: vi.fn(),
      readTranscriptEvents: vi.fn(),
      sessionFileExists: vi.fn(),
      renameSession: vi.fn(),
      getSessionTitle: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionCatalog"],
    gitBranchReader: {
      read: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["gitBranchReader"],
    projectGitDiffReader:
      mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader:
      mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled: vi.fn().mockResolvedValue(undefined),
    } as unknown as Parameters<typeof registerIpc>[0]["codewaveMcpStore"],
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn(),
      saveGlobalConfig: vi.fn(),
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });

    const handle = electronMocks.handle.mock.calls.find(
      ([channel]) => channel === "project:get-git-diff",
    )?.[1];

    await expect(handle?.({}, {})).resolves.toEqual({
      ok: false,
      reason: "no-active-project",
      detail: "Invalid project path",
    });

    await expect(handle?.({}, { projectPath: "" })).resolves.toEqual({
      ok: false,
      reason: "no-active-project",
      detail: "Invalid project path",
    });
  });
});

describe("registerIpc project:read-text-file", () => {
  beforeEach(() => {
    resetProjectSessionState();
    vi.clearAllMocks();
    electronMocks.getAllWindows.mockReturnValue([]);
  });

  it("delegates to projectTextFileReader for valid input", async () => {
    const projectTextFileReader = {
      read: vi.fn().mockResolvedValue({
        ok: true,
        content: "file contents",
      }),
    };

    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry({
      subscribe: vi.fn(() => () => {}),
    }),
    providerManager: {
      getGlobalModelDirectory: vi.fn(),
      saveGlobalModelDirectory: vi.fn(),
      setActiveModelRef: vi.fn(),
      getResolvedGlobalRuntimeConfig: vi.fn(),
      listModels: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: {
      getPreferences: vi.fn(),
      setPreferences: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["uiPreferencesStore"],
    recentProjectsStore: {
      touchProject: vi.fn(),
      listProjects: vi.fn(),
      removeProject: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["recentProjectsStore"],
    permissionRulesStore: {
      getDecision: vi.fn(),
      setRule: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["permissionRulesStore"],
    projectSessionIndexStore: {
      getPointer: vi.fn(),
      setPointer: vi.fn(),
      clearPointer: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionIndexStore"],
    projectSessionCatalog: {
      listProjectSessions: vi.fn(),
      readTranscript: vi.fn(),
      readTranscriptEvents: vi.fn(),
      sessionFileExists: vi.fn(),
      renameSession: vi.fn(),
      getSessionTitle: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionCatalog"],
    gitBranchReader: {
      read: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["gitBranchReader"],
    projectGitDiffReader:
      mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader:
      projectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled: vi.fn().mockResolvedValue(undefined),
    } as unknown as Parameters<typeof registerIpc>[0]["codewaveMcpStore"],
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn(),
      saveGlobalConfig: vi.fn(),
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });

    const handle = electronMocks.handle.mock.calls.find(
      ([channel]) => channel === "project:read-text-file",
    )?.[1];

    await expect(
      handle?.({}, { projectPath: "/tmp/project", filePath: "src/index.ts" }),
    ).resolves.toEqual({ ok: true, content: "file contents" });
    expect(projectTextFileReader.read).toHaveBeenCalledWith({
      projectPath: "/tmp/project",
      filePath: "src/index.ts",
    });
  });

  it("returns typed failure for invalid input", async () => {
    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry({
      subscribe: vi.fn(() => () => {}),
    }),
    providerManager: {
      getGlobalModelDirectory: vi.fn(),
      saveGlobalModelDirectory: vi.fn(),
      setActiveModelRef: vi.fn(),
      getResolvedGlobalRuntimeConfig: vi.fn(),
      listModels: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: {
      getPreferences: vi.fn(),
      setPreferences: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["uiPreferencesStore"],
    recentProjectsStore: {
      touchProject: vi.fn(),
      listProjects: vi.fn(),
      removeProject: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["recentProjectsStore"],
    permissionRulesStore: {
      getDecision: vi.fn(),
      setRule: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["permissionRulesStore"],
    projectSessionIndexStore: {
      getPointer: vi.fn(),
      setPointer: vi.fn(),
      clearPointer: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionIndexStore"],
    projectSessionCatalog: {
      listProjectSessions: vi.fn(),
      readTranscript: vi.fn(),
      readTranscriptEvents: vi.fn(),
      sessionFileExists: vi.fn(),
      renameSession: vi.fn(),
      getSessionTitle: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionCatalog"],
    gitBranchReader: {
      read: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["gitBranchReader"],
    projectGitDiffReader:
      mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader:
      mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled: vi.fn().mockResolvedValue(undefined),
    } as unknown as Parameters<typeof registerIpc>[0]["codewaveMcpStore"],
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn(),
      saveGlobalConfig: vi.fn(),
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });

    const handle = electronMocks.handle.mock.calls.find(
      ([channel]) => channel === "project:read-text-file",
    )?.[1];

    await expect(handle?.({}, {})).resolves.toEqual({
      ok: false,
      reason: "invalid-path",
      detail: "Invalid input",
    });

    await expect(handle?.({}, { projectPath: "", filePath: "test.txt" })).resolves.toEqual({
      ok: false,
      reason: "invalid-path",
      detail: "Invalid input",
    });

    await expect(handle?.({}, { projectPath: "/tmp/project", filePath: "" })).resolves.toEqual({
      ok: false,
      reason: "invalid-path",
      detail: "Invalid input",
    });
  });
});

describe("marketplaceUninstallPlugin", () => {
  beforeEach(() => {
    resetProjectSessionState();
    vi.clearAllMocks();
    electronMocks.getAllWindows.mockReturnValue([]);
  });

  it("forwards projectPath and cleans up MCP servers when runtime is active", async () => {
    const uninstallMarketplacePlugin = vi.fn().mockResolvedValue({
      ok: true,
      mcpServerNames: ["notion"],
      removedMcpServers: ["notion"],
    });
    const removeServer = vi.fn().mockResolvedValue(undefined);
    const reloadPlugins = vi.fn().mockResolvedValue({ ok: true });
    const forceKill = vi.fn();
    const initializeWithConfig = vi.fn().mockResolvedValue(undefined);
    const getResolvedGlobalRuntimeConfig = vi.fn().mockResolvedValue({
      providers: [],
    });

    setProjectSessionState({
      projectId: "project-a",
      activeProjectPath: "/tmp/project-a",
      currentAgentId: DEFAULT_AGENT_ID,
      currentSessionId: "session-a",
      lastSessionFile: null,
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
        goal: { enabled: false, objective: null },
        loop: { enabled: false, prompt: null, limitLabel: null },
        approvalPolicy: "approval",
        activePlanFilePath: null,
      },
      modelOverrides: { build: null, plan: null },
    });

    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry({
      subscribe: vi.fn(),
      getStatus: vi.fn().mockReturnValue({
        activeProjectPath: "/tmp/project-a",
        runtimeState: "ready",
      }),
      reloadPlugins,
      forceKill,
      initializeWithConfig,
    }),
    providerManager: {
      getResolvedGlobalRuntimeConfig,
    } as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: {
      getPreferences: vi.fn().mockResolvedValue({}),
      setPreferences: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["uiPreferencesStore"],
    recentProjectsStore: {
      touchProject: vi.fn(),
      listProjects: vi.fn(),
      removeProject: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["recentProjectsStore"],
    permissionRulesStore: {
      getDecision: vi.fn(),
      setRule: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["permissionRulesStore"],
    projectSessionIndexStore: {
      getPointer: vi.fn(),
      setPointer: vi.fn(),
      clearPointer: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionIndexStore"],
    projectSessionCatalog: {
      listProjectSessions: vi.fn(),
      readTranscript: vi.fn(),
      readTranscriptEvents: vi.fn(),
      sessionFileExists: vi.fn(),
      renameSession: vi.fn(),
      getSessionTitle: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionCatalog"],
    gitBranchReader: { read: vi.fn() } as unknown as Parameters<typeof registerIpc>[0]["gitBranchReader"],
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled: vi.fn().mockResolvedValue(undefined),
      removeServer,
    } as unknown as Parameters<typeof registerIpc>[0]["codewaveMcpStore"],
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn().mockResolvedValue({ builtinSkillToggles: {} }),
      saveGlobalConfig: vi.fn(),
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin,
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });

    const handle = electronMocks.handle.mock.calls.find(
      ([channel]) => channel === "marketplace:uninstall-plugin",
    )?.[1];

    const result = await handle?.({ sender: { id: 1 } }, { pluginId: "notion@default" });

    expect(result).toEqual({ ok: true });
    expect(uninstallMarketplacePlugin).toHaveBeenCalledWith({
      pluginId: "notion@default",
      projectPath: "/tmp/project-a",
    });
    expect(removeServer).toHaveBeenCalledWith("notion");
    expect(reloadPlugins).toHaveBeenCalled();
    expect(forceKill).toHaveBeenCalled();
    expect(initializeWithConfig).toHaveBeenCalled();
  });

  it("does not restart runtime when plugin had no MCP servers", async () => {
    const uninstallMarketplacePlugin = vi.fn().mockResolvedValue({
      ok: true,
      mcpServerNames: [],
      removedMcpServers: [],
    });
    const removeServer = vi.fn().mockResolvedValue(undefined);
    const reloadPlugins = vi.fn().mockResolvedValue({ ok: true });
    const forceKill = vi.fn();
    const initializeWithConfig = vi.fn().mockResolvedValue(undefined);

    setProjectSessionState({
      projectId: "project-a",
      activeProjectPath: "/tmp/project-a",
      currentAgentId: DEFAULT_AGENT_ID,
      currentSessionId: "session-a",
      lastSessionFile: null,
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
        goal: { enabled: false, objective: null },
        loop: { enabled: false, prompt: null, limitLabel: null },
        approvalPolicy: "approval",
        activePlanFilePath: null,
      },
      modelOverrides: { build: null, plan: null },
    });

    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry({
      subscribe: vi.fn(),
      getStatus: vi.fn().mockReturnValue({
        activeProjectPath: "/tmp/project-a",
        runtimeState: "ready",
      }),
      reloadPlugins,
      forceKill,
      initializeWithConfig,
    }),
    providerManager: {
      getResolvedGlobalRuntimeConfig: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: {
      getPreferences: vi.fn().mockResolvedValue({}),
      setPreferences: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["uiPreferencesStore"],
    recentProjectsStore: {
      touchProject: vi.fn(),
      listProjects: vi.fn(),
      removeProject: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["recentProjectsStore"],
    permissionRulesStore: {
      getDecision: vi.fn(),
      setRule: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["permissionRulesStore"],
    projectSessionIndexStore: {
      getPointer: vi.fn(),
      setPointer: vi.fn(),
      clearPointer: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionIndexStore"],
    projectSessionCatalog: {
      listProjectSessions: vi.fn(),
      readTranscript: vi.fn(),
      readTranscriptEvents: vi.fn(),
      sessionFileExists: vi.fn(),
      renameSession: vi.fn(),
      getSessionTitle: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionCatalog"],
    gitBranchReader: { read: vi.fn() } as unknown as Parameters<typeof registerIpc>[0]["gitBranchReader"],
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled: vi.fn().mockResolvedValue(undefined),
      removeServer,
    } as unknown as Parameters<typeof registerIpc>[0]["codewaveMcpStore"],
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn().mockResolvedValue({ builtinSkillToggles: {} }),
      saveGlobalConfig: vi.fn(),
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin,
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });

    const handle = electronMocks.handle.mock.calls.find(
      ([channel]) => channel === "marketplace:uninstall-plugin",
    )?.[1];

    const result = await handle?.({}, { pluginId: "notion@default" });

    expect(result).toEqual({ ok: true });
    expect(uninstallMarketplacePlugin).toHaveBeenCalledWith({
      pluginId: "notion@default",
      projectPath: "/tmp/project-a",
    });
    expect(removeServer).not.toHaveBeenCalled();
    expect(reloadPlugins).toHaveBeenCalled();
    expect(forceKill).not.toHaveBeenCalled();
    expect(initializeWithConfig).not.toHaveBeenCalled();
  });
});

describe("registerIpc sessions:rename / sessions:inject", () => {
  beforeEach(() => {
    resetProjectSessionState();
    vi.clearAllMocks();
    electronMocks.getAllWindows.mockReturnValue([]);
  });

  function register(overrides: {
    runtimeAdapter?: Record<string, unknown>;
    projectSessionCatalog?: Record<string, unknown>;
  }): void {
    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry({
      subscribe: vi.fn(() => () => {}),
      getStatus: vi.fn(() => ({ projectId: "project-a" })),
      summarizeSession: vi.fn(),
      injectContext: vi.fn(),
      ...overrides.runtimeAdapter,
    }),
    providerManager: {
      getGlobalModelDirectory: vi.fn(),
      saveGlobalModelDirectory: vi.fn(),
      setActiveModelRef: vi.fn(),
      getResolvedGlobalRuntimeConfig: vi.fn(),
      listModels: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: {
      getPreferences: vi.fn(),
      setPreferences: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["uiPreferencesStore"],
    recentProjectsStore: {
      touchProject: vi.fn(),
      listProjects: vi.fn(),
      removeProject: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["recentProjectsStore"],
    permissionRulesStore: {
      getDecision: vi.fn(),
      setRule: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["permissionRulesStore"],
    projectSessionIndexStore: {
      getPointer: vi.fn(),
      setPointer: vi.fn(),
      clearPointer: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionIndexStore"],
    projectSessionCatalog: {
      listProjectSessions: vi.fn(),
      readTranscript: vi.fn(),
      readTranscriptEvents: vi.fn(),
      sessionFileExists: vi.fn(),
      renameSession: vi.fn(),
      getSessionTitle: vi.fn(),
      ...overrides.projectSessionCatalog,
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionCatalog"],
    gitBranchReader: {
      read: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["gitBranchReader"],
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled: vi.fn().mockResolvedValue(undefined),
    } as unknown as Parameters<typeof registerIpc>[0]["codewaveMcpStore"],
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn(),
      saveGlobalConfig: vi.fn(),
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });
  }

  function getHandler(channel: string): (event: unknown, input: unknown) => Promise<unknown> {
    const handle = electronMocks.handle.mock.calls.find(
      ([candidate]) => candidate === channel,
    )?.[1];
    expect(handle).toBeTypeOf("function");
    return handle as (event: unknown, input: unknown) => Promise<unknown>;
  }

  it("renames a session with the trimmed title", async () => {
    const renameSession = vi.fn().mockResolvedValue(undefined);
    register({ projectSessionCatalog: { renameSession } });

    const handle = getHandler("sessions:rename");
    const result = await handle({}, { sessionFile: "/tmp/session-a.jsonl", title: "  新标题  " });

    expect(result).toEqual({ ok: true });
    expect(renameSession).toHaveBeenCalledWith({
      sessionFile: "/tmp/session-a.jsonl",
      title: "新标题",
    });
  });

  it("rejects an empty rename title without touching the catalog", async () => {
    const renameSession = vi.fn().mockResolvedValue(undefined);
    register({ projectSessionCatalog: { renameSession } });

    const handle = getHandler("sessions:rename");
    const result = await handle({}, { sessionFile: "/tmp/session-a.jsonl", title: "   " });

    expect(result).toEqual({ ok: false, reason: "Session title cannot be empty" });
    expect(renameSession).not.toHaveBeenCalled();
  });

  it("rejects a relative rename session file", async () => {
    const renameSession = vi.fn().mockResolvedValue(undefined);
    register({ projectSessionCatalog: { renameSession } });

    const handle = getHandler("sessions:rename");
    const result = await handle({}, { sessionFile: "tmp/session-a.jsonl", title: "新标题" });

    expect(result).toEqual({ ok: false, reason: "Invalid session file path" });
    expect(renameSession).not.toHaveBeenCalled();
  });

  it("maps catalog rename failures to the error reason", async () => {
    const renameSession = vi.fn().mockRejectedValue(new Error("Session not found"));
    register({ projectSessionCatalog: { renameSession } });

    const handle = getHandler("sessions:rename");
    const result = await handle({}, { sessionFile: "/tmp/session-a.jsonl", title: "新标题" });

    expect(result).toEqual({ ok: false, reason: "Session not found" });
  });

  it("summarizes before injecting and returns summary and title", async () => {
    const calls: string[] = [];
    const messages = [
      { role: "user" as const, text: "帮我把登录改成 OAuth" },
      { role: "assistant" as const, text: "已改为 OAuth 并移除了密码登录" },
    ];
    const readTranscript = vi.fn(async () => {
      calls.push("readTranscript");
      return messages;
    });
    const getSessionTitle = vi.fn(async () => {
      calls.push("getSessionTitle");
      return "图标资源整理与底座设计";
    });
    const sessionFileExists = vi.fn(async () => true);
    const summarizeSession = vi.fn(async () => {
      calls.push("summarizeSession");
      return { ok: true, summary: "历史会话摘要" };
    });
    const injectContext = vi.fn(async () => {
      calls.push("injectContext");
      return { ok: true };
    });
    register({
      projectSessionCatalog: { readTranscript, getSessionTitle, sessionFileExists },
      runtimeAdapter: { summarizeSession, injectContext },
    });

    const handle = getHandler("sessions:inject");
    const result = await handle({}, {
      sessionFile: "/tmp/session-a.jsonl",
      focus: "  只总结认证决策  ",
      injectedAt: 1752700000000,
    });

    expect(result).toEqual({
      ok: true,
      summary: "历史会话摘要",
      sessionTitle: "图标资源整理与底座设计",
    });
    expect(calls).toEqual([
      "readTranscript",
      "getSessionTitle",
      "summarizeSession",
      "injectContext",
    ]);
    expect(summarizeSession).toHaveBeenCalledWith({
      messages,
      focus: "只总结认证决策",
    });
    expect(injectContext).toHaveBeenCalledWith({
      content: "历史会话摘要",
      source: "图标资源整理与底座设计",
      sessionFile: "/tmp/session-a.jsonl",
      focus: "只总结认证决策",
      injectedAt: 1752700000000,
    });
  });

  it("normalizes an empty focus to null", async () => {
    const summarizeSession = vi.fn(async () => ({ ok: true, summary: "摘要" }));
    const injectContext = vi.fn(async () => ({ ok: true }));
    register({
      projectSessionCatalog: {
        sessionFileExists: vi.fn(async () => true),
        readTranscript: vi.fn(async () => [{ role: "user", text: "hi" }]),
        getSessionTitle: vi.fn(async () => "标题"),
      },
      runtimeAdapter: { summarizeSession, injectContext },
    });

    const handle = getHandler("sessions:inject");
    const result = await handle({}, {
      sessionFile: "/tmp/session-a.jsonl",
      focus: "   ",
      injectedAt: 1752700000000,
    });

    expect(result).toEqual({ ok: true, summary: "摘要", sessionTitle: "标题" });
    expect(summarizeSession).toHaveBeenCalledWith({
      messages: [{ role: "user", text: "hi" }],
      focus: null,
    });
    expect(injectContext).toHaveBeenCalledWith(
      expect.objectContaining({ focus: null, injectedAt: 1752700000000 }),
    );
  });

  it("returns Session file not found when the transcript is missing", async () => {
    const readTranscript = vi.fn();
    const summarizeSession = vi.fn();
    const injectContext = vi.fn();
    register({
      projectSessionCatalog: {
        sessionFileExists: vi.fn(async () => false),
        readTranscript,
      },
      runtimeAdapter: { summarizeSession, injectContext },
    });

    const handle = getHandler("sessions:inject");
    const result = await handle({}, {
      sessionFile: "/tmp/missing.jsonl",
      focus: null,
      injectedAt: 1752700000000,
    });

    expect(result).toEqual({ ok: false, reason: "Session file not found" });
    expect(readTranscript).not.toHaveBeenCalled();
    expect(summarizeSession).not.toHaveBeenCalled();
    expect(injectContext).not.toHaveBeenCalled();
  });

  it("never injects when the summary fails", async () => {
    const summarizeSession = vi.fn(async () => ({
      ok: false,
      reason: "Summary generation returned no content",
    }));
    const injectContext = vi.fn(async () => ({ ok: true }));
    register({
      projectSessionCatalog: {
        sessionFileExists: vi.fn(async () => true),
        readTranscript: vi.fn(async () => [{ role: "user", text: "hi" }]),
        getSessionTitle: vi.fn(async () => "标题"),
      },
      runtimeAdapter: { summarizeSession, injectContext },
    });

    const handle = getHandler("sessions:inject");
    const result = await handle({}, {
      sessionFile: "/tmp/session-a.jsonl",
      focus: null,
      injectedAt: 1752700000000,
    });

    expect(result).toEqual({ ok: false, reason: "Summary generation returned no content" });
    expect(injectContext).not.toHaveBeenCalled();
  });

  it("passes injection failures through for retry", async () => {
    const summarizeSession = vi.fn(async () => ({ ok: true, summary: "摘要" }));
    const injectContext = vi.fn(async () => ({ ok: false, reason: "Session is streaming" }));
    register({
      projectSessionCatalog: {
        sessionFileExists: vi.fn(async () => true),
        readTranscript: vi.fn(async () => [{ role: "user", text: "hi" }]),
        getSessionTitle: vi.fn(async () => "标题"),
      },
      runtimeAdapter: { summarizeSession, injectContext },
    });

    const handle = getHandler("sessions:inject");
    const result = await handle({}, {
      sessionFile: "/tmp/session-a.jsonl",
      focus: null,
      injectedAt: 1752700000000,
    });

    expect(result).toEqual({ ok: false, reason: "Session is streaming" });
    expect(summarizeSession).toHaveBeenCalled();
  });

  it("rejects invalid inject input and an uninitialized runtime", async () => {
    const summarizeSession = vi.fn();
    register({
      runtimeAdapter: {
        getStatus: vi.fn(() => ({ projectId: null })),
        summarizeSession,
      },
      projectSessionCatalog: {
        sessionFileExists: vi.fn(async () => true),
      },
    });

    const handle = getHandler("sessions:inject");

    await expect(
      handle({}, { sessionFile: "relative.jsonl", injectedAt: 1752700000000 }),
    ).resolves.toEqual({ ok: false, reason: "Invalid input" });
    await expect(
      handle({}, { sessionFile: "/tmp/session-a.jsonl", injectedAt: 0 }),
    ).resolves.toEqual({ ok: false, reason: "Invalid input" });
    await expect(
      handle({}, { sessionFile: "/tmp/session-a.jsonl", injectedAt: Number.NaN }),
    ).resolves.toEqual({ ok: false, reason: "Invalid input" });
    await expect(
      handle({}, { sessionFile: "/tmp/session-a.jsonl", injectedAt: 1752700000000 }),
    ).resolves.toEqual({ ok: false, reason: "Runtime not initialized" });
    expect(summarizeSession).not.toHaveBeenCalled();
  });
});

describe("registerIpc runtime:initialize dedupe", () => {
  beforeEach(() => {
    resetProjectSessionState();
    vi.clearAllMocks();
    electronMocks.getAllWindows.mockReturnValue([]);
  });

  function register(overrides: Record<string, unknown> = {}): void {
    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: overrides.runtimeRegistry as ReturnType<typeof createMockRuntimeRegistry>,
    providerManager: (overrides.providerManager ?? {
      getGlobalModelDirectory: vi.fn(),
      saveGlobalModelDirectory: vi.fn(),
      setActiveModelRef: vi.fn(),
      getResolvedGlobalRuntimeConfig: vi.fn().mockResolvedValue({
        providers: [],
        activeModelRef: { providerId: "p1", modelId: "m1" },
        routing: { assignments: {} },
        mainAgentOrchestrator: true,
        maxParallelSubagents: 3,
        contextCompression: { autoThreshold: 0.8 },
      }),
      listModels: vi.fn(),
    }) as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: (overrides.uiPreferencesStore ?? {
      getPreferences: vi.fn().mockResolvedValue({ composerApprovalPolicy: "approval" }),
      setPreferences: vi.fn(),
    }) as Parameters<typeof registerIpc>[0]["uiPreferencesStore"],
    recentProjectsStore: { touchProject: vi.fn(), listProjects: vi.fn(), removeProject: vi.fn() } as never,
    permissionRulesStore: { getDecision: vi.fn(), setRule: vi.fn() } as never,
    projectSessionIndexStore: { getPointer: vi.fn(), setPointer: vi.fn(), clearPointer: vi.fn() } as never,
    projectSessionCatalog: {
      listProjectSessions: vi.fn(),
      readTranscript: vi.fn(),
      readTranscriptEvents: vi.fn(),
      sessionFileExists: vi.fn(),
      renameSession: vi.fn(),
      getSessionTitle: vi.fn(),
    } as never,
    gitBranchReader: { read: vi.fn() } as never,
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled: vi.fn().mockResolvedValue(undefined),
    } as never,
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn().mockResolvedValue({
        version: 2,
        providers: [],
        activeModelRef: null,
        routing: { assignments: {} },
        mainAgentOrchestrator: true,
        maxParallelSubagents: 3,
        contextCompression: { autoThreshold: 0.8 },
        builtinSkillToggles: {},
      }),
      saveGlobalConfig: vi.fn(),
    } as never,
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });
  }

  function getHandler(): ((...args: unknown[]) => unknown) | undefined {
    const match = electronMocks.handle.mock.calls.find(
      ([channel]) => channel === "runtime:initialize",
    );
    return match?.[1] as ((...args: unknown[]) => unknown) | undefined;
  }

  it("deduplicates concurrent identical requests — createParallel called only once", async () => {
    let resolveSwitch: (value: unknown) => void;
    const switchDone = new Promise<unknown>((resolve) => {
      resolveSwitch = resolve;
    });

    const initializeWithConfig = vi.fn().mockResolvedValue(undefined);
    const mockAdapter = {
      subscribe: vi.fn(() => () => {}),
      initializeWithConfig,
      getRuntimeIdentity: vi.fn(() => ({
        handle: TEST_RUNTIME_HANDLE,
        runtimeInstanceId: "test",
        generation: 0,
      })),
    };

    const entry = {
      adapter: mockAdapter,
      handle: TEST_RUNTIME_HANDLE,
      runtimeInstanceId: "test",
      generation: 0,
      ownerWindowId: 1,
      lifecycle: "ready",
      eventSeqCounter: 0,
      projectPath: "/tmp/project-a",
      projectId: "project-a",
    };

    const createParallel = vi.fn().mockImplementation(async (_input, initialize) => {
      await initialize(mockAdapter);
      await switchDone;
      return entry;
    });

    register({
      runtimeRegistry: {
        ...createMockRuntimeRegistry(mockAdapter),
        createParallel,
        getProjectActiveEntry: vi.fn(() => undefined),
      },
    });

    const handle = getHandler();
    expect(handle).toBeTruthy();

    // Fire two concurrent calls with the same (sender.id, projectId, projectPath).
    const p1 = handle!({ sender: { id: 1 } }, {
      projectId: "project-a",
      projectPath: "/tmp/project-a",
    });
    const p2 = handle!({ sender: { id: 1 } }, {
      projectId: "project-a",
      projectPath: "/tmp/project-a",
    });

    // Resolve the inflight and verify both calls get the same outcome.
    resolveSwitch!(entry);
    const [r1, r2] = await Promise.all([p1 as Promise<unknown>, p2 as Promise<unknown>]);
    expect(r1).toEqual({ ok: true, restoreStatus: "fresh" });
    expect(r2).toEqual({ ok: true, restoreStatus: "fresh" });
    // createParallel must only be called once — the second call hit the dedupe cache.
    expect(createParallel).toHaveBeenCalledTimes(1);
    expect(initializeWithConfig).toHaveBeenCalledTimes(1);
  });

  it("does NOT deduplicate requests from different windows", async () => {
    const initializeWithConfig = vi.fn().mockResolvedValue(undefined);
    const mockAdapter = {
      subscribe: vi.fn(() => () => {}),
      initializeWithConfig,
      getRuntimeIdentity: vi.fn(() => ({
        handle: TEST_RUNTIME_HANDLE,
        runtimeInstanceId: "test",
        generation: 0,
      })),
    };

    const entry = {
      adapter: mockAdapter,
      handle: TEST_RUNTIME_HANDLE,
      runtimeInstanceId: "test",
      generation: 0,
      ownerWindowId: 1,
      lifecycle: "ready",
      eventSeqCounter: 0,
      projectPath: "/tmp/project-a",
      projectId: "project-a",
    };

    const createParallel = vi.fn().mockImplementation(async (_input, initialize) => {
      await initialize(mockAdapter);
      return entry;
    });

    register({
      runtimeRegistry: {
        ...createMockRuntimeRegistry(mockAdapter),
        createParallel,
        getProjectActiveEntry: vi.fn(() => undefined),
      },
    });

    const handle = getHandler();
    expect(handle).toBeTruthy();

    // Different sender.id → different dedupe keys → both go through.
    const p1 = handle!({ sender: { id: 1 } }, {
      projectId: "project-a",
      projectPath: "/tmp/project-a",
    });
    const p2 = handle!({ sender: { id: 2 } }, {
      projectId: "project-a",
      projectPath: "/tmp/project-a",
    });

    await Promise.all([p1, p2]);
    expect(createParallel).toHaveBeenCalledTimes(2);
  });

  it("does NOT deduplicate requests for different projects", async () => {
    const initializeWithConfig = vi.fn().mockResolvedValue(undefined);
    const mockAdapter = {
      subscribe: vi.fn(() => () => {}),
      initializeWithConfig,
      getRuntimeIdentity: vi.fn(() => ({
        handle: TEST_RUNTIME_HANDLE,
        runtimeInstanceId: "test",
        generation: 0,
      })),
    };

    const entry = {
      adapter: mockAdapter,
      handle: TEST_RUNTIME_HANDLE,
      runtimeInstanceId: "test",
      generation: 0,
      ownerWindowId: 1,
      lifecycle: "ready",
      eventSeqCounter: 0,
      projectPath: "/tmp/project-a",
      projectId: "project-a",
    };

    const createParallel = vi.fn().mockImplementation(async (_input, initialize) => {
      await initialize(mockAdapter);
      return entry;
    });

    register({
      runtimeRegistry: {
        ...createMockRuntimeRegistry(mockAdapter),
        createParallel,
        getProjectActiveEntry: vi.fn(() => undefined),
      },
    });

    const handle = getHandler();
    expect(handle).toBeTruthy();

    // Different projectPath → different dedupe keys.
    const p1 = handle!({ sender: { id: 1 } }, {
      projectId: "project-a",
      projectPath: "/tmp/project-a",
    });
    const p2 = handle!({ sender: { id: 1 } }, {
      projectId: "project-b",
      projectPath: "/tmp/project-b",
    });

    await Promise.all([p1, p2]);
    expect(createParallel).toHaveBeenCalledTimes(2);
  });

  it("runtimeInitialize 重算 projectId：以 projectPath 派生值覆盖 renderer 传入值", async () => {
    const initializeWithConfig = vi.fn().mockResolvedValue(undefined);
    const mockAdapter = {
      subscribe: vi.fn(() => () => {}),
      initializeWithConfig,
      getRuntimeIdentity: vi.fn(() => ({
        handle: TEST_RUNTIME_HANDLE,
        runtimeInstanceId: "test",
        generation: 0,
      })),
    };

    const createParallel = vi.fn(async (_input: unknown, initialize: (adapter: unknown) => Promise<unknown>) => {
      await initialize(mockAdapter);
      return { handle: TEST_RUNTIME_HANDLE };
    });

    register({
      runtimeRegistry: {
        ...createMockRuntimeRegistry(mockAdapter),
        createParallel,
        getProjectActiveEntry: vi.fn(() => undefined),
      },
    });

    const handle = getHandler();
    expect(handle).toBeTruthy();

    // renderer 传入错误的 projectId（残留旧项目状态），projectPath 才是真值来源。
    await handle!({ sender: { id: 1 } }, {
      projectId: "wrong-id",
      projectPath: "/tmp/proj-a",
    });

    expect(initializeWithConfig).toHaveBeenCalledTimes(1);
    const [config] = initializeWithConfig.mock.calls[0] as [
      Record<string, unknown>,
      unknown,
    ];
    expect(config.projectId).toBe(createProjectId("/tmp/proj-a"));
    expect(config.projectId).not.toBe("wrong-id");
  });

  it("runtimeInitialize 不再回退全局 restoreTargetSessionFile 残留", async () => {
    const initializeWithConfig = vi.fn().mockResolvedValue(undefined);
    const mockAdapter = {
      subscribe: vi.fn(() => () => {}),
      initializeWithConfig,
      getRuntimeIdentity: vi.fn(() => ({
        handle: TEST_RUNTIME_HANDLE,
        runtimeInstanceId: "test",
        generation: 0,
      })),
    };

    const createParallel = vi.fn(async (_input: unknown, initialize: (adapter: unknown) => Promise<unknown>) => {
      await initialize(mockAdapter);
      return { handle: TEST_RUNTIME_HANDLE };
    });

    register({
      runtimeRegistry: {
        ...createMockRuntimeRegistry(mockAdapter),
        createParallel,
        getProjectActiveEntry: vi.fn(() => undefined),
      },
    });

    const handle = getHandler();
    expect(handle).toBeTruthy();

    // 模拟上一个项目留下的全局单例恢复目标残留：新调用未显式携带
    // restoreSessionFile 时，绝不能把残留文件恢复到新项目 runtime。
    patchProjectSessionState({
      restoreTargetSessionFile: "/tmp/other-project/.sessions/stale-session.jsonl",
    });

    await handle!({ sender: { id: 1 } }, {
      projectId: "project-a",
      projectPath: "/tmp/proj-a",
    });

    expect(initializeWithConfig).toHaveBeenCalledTimes(1);
    const [config] = initializeWithConfig.mock.calls[0] as [
      Record<string, unknown>,
      unknown,
    ];
    expect(config.restoreSessionFile).toBeNull();
  });
});

describe("L2: multi-active IPC", () => {
  beforeEach(() => {
    resetProjectSessionState();
    vi.clearAllMocks();
    electronMocks.getAllWindows.mockReturnValue([]);
  });

  function registerL2(
    adapter: Record<string, unknown>,
    runtimeRegistry = createMockRuntimeRegistry(adapter),
    writeLockManager = new WriteLockManager(),
    getWindows = vi.fn(() => []),
    uiPreferencesStore: {
      getPreferences: ReturnType<typeof vi.fn>;
      setPreferences: ReturnType<typeof vi.fn>;
    } = {
      getPreferences: vi.fn().mockResolvedValue({ composerApprovalPolicy: "approval" }),
      setPreferences: vi.fn(),
    },
  ): void {
    registerIpc({
      runtimeRegistry,
      writeLockManager,
      providerManager: {
        getGlobalModelDirectory: vi.fn(),
        saveGlobalModelDirectory: vi.fn(),
        setActiveModelRef: vi.fn(),
        getResolvedGlobalRuntimeConfig: vi.fn().mockResolvedValue({
          providers: [],
          activeModelRef: { providerId: "provider", modelId: "model" },
          routing: { assignments: {} },
          mainAgentOrchestrator: true,
          maxParallelSubagents: 3,
          contextCompression: { autoThreshold: 0.8 },
        }),
        listModels: vi.fn(),
      } as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
      uiPreferencesStore: uiPreferencesStore as unknown as Parameters<typeof registerIpc>[0]["uiPreferencesStore"],
      recentProjectsStore: { touchProject: vi.fn(), listProjects: vi.fn(), removeProject: vi.fn(), unarchiveProject: vi.fn().mockResolvedValue(false) } as never,
      permissionRulesStore: { getDecision: vi.fn(), setRule: vi.fn() } as never,
      projectSessionIndexStore: { getPointer: vi.fn(), setPointer: vi.fn(), clearPointer: vi.fn() } as never,
      projectSessionCatalog: {
        listProjectSessions: vi.fn(),
        readTranscript: vi.fn(),
        readTranscriptEvents: vi.fn(),
        sessionFileExists: vi.fn().mockResolvedValue(true),
        renameSession: vi.fn(),
        getSessionTitle: vi.fn(),
      } as never,
      gitBranchReader: { read: vi.fn() } as never,
      projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
      projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
      codewaveMcpStore: { listServers: vi.fn().mockResolvedValue([]), setEnabled: vi.fn() } as never,
      runtimeConfigStore: {
        getContextCompressionConfig: vi.fn(),
        setContextCompressionConfig: vi.fn(),
        getProjectMemoryConfig: vi.fn(),
        setProjectMemoryConfig: vi.fn(),
        getGlobalConfig: vi.fn().mockResolvedValue({
          version: 2,
          providers: [],
          activeModelRef: null,
          routing: { assignments: {} },
          mainAgentOrchestrator: true,
          maxParallelSubagents: 3,
          contextCompression: { autoThreshold: 0.8 },
          builtinSkillToggles: {},
        }),
        saveGlobalConfig: vi.fn(),
      },
      marketWorkerAdapter: {
        listMarketplaces: vi.fn(),
        listMarketplacePlugins: vi.fn(),
        installMarketplacePlugin: vi.fn(),
        uninstallMarketplacePlugin: vi.fn(),
        setMarketplacePluginEnabled: vi.fn(),
        addMarketplace: vi.fn(),
        removeMarketplace: vi.fn(),
        refreshMarketplaces: vi.fn(),
        shutdown: vi.fn(),
      } as never,
      getWindows,
    });
  }

  function getHandler(channel: string): ((...args: unknown[]) => Promise<unknown>) {
    const handler = electronMocks.handle.mock.calls.find(([registered]) => registered === channel)?.[1];
    if (typeof handler !== "function") {
      throw new Error(`Missing handler: ${channel}`);
    }
    return handler as (...args: unknown[]) => Promise<unknown>;
  }

  function setActiveProjectForWorkspaceModeTests(): void {
    setProjectSessionState({
      projectId: "test-project",
      activeProjectPath: "/test",
      currentAgentId: DEFAULT_AGENT_ID,
      currentSessionId: null,
      lastSessionFile: null,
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
        goal: { enabled: false, objective: null },
        loop: { enabled: false, prompt: null, limitLabel: null },
        approvalPolicy: "approval",
        activePlanFilePath: null,
      },
      modelOverrides: { build: null, plan: null },
    });
  }

  it("runtime:set-active switches active handle", async () => {
    const adapter = { subscribe: vi.fn(() => () => {}) };
    const registry = createMockRuntimeRegistry(adapter);
    registerL2(adapter, registry);

    await expect(
      getHandler(IPC_CHANNELS.runtimeSetActive)({ sender: { id: 1 } }, TEST_RUNTIME_HANDLE),
    ).resolves.toEqual({ ok: true });
    expect(registry.setActiveHandle).toHaveBeenCalledWith(TEST_RUNTIME_HANDLE);
  });

  it("runtime:list-statuses returns entries", async () => {
    const adapter = { subscribe: vi.fn(() => () => {}) };
    const registry = createMockRuntimeRegistry(adapter);
    const statuses: RuntimeStatusEntry[] = [{
      handle: TEST_RUNTIME_HANDLE,
      runtimeState: "ready",
      appPhase: "ready",
      lifecycle: "ready",
      projectId: "test-project",
      sessionId: null,
      sessionFile: null,
      sessionTitle: null,
      modelOverrides: { build: null, plan: null },
      workspaceMode: "shared-write",
      isolationMetadata: null,
    }];
    vi.mocked(registry.listRuntimeStatuses).mockReturnValue(statuses);
    registerL2(adapter, registry);

    await expect(getHandler(IPC_CHANNELS.runtimeListStatuses)()).resolves.toEqual(statuses);
  });

  it("sessions:restore uses createParallel", async () => {
    const adapter = {
      subscribe: vi.fn(() => () => {}),
      initializeWithConfig: vi.fn().mockResolvedValue(undefined),
      getRuntimeIdentity: vi.fn(() => ({ runtimeInstanceId: "runtime", generation: 0 })),
    };
    const registry = createMockRuntimeRegistry(adapter);
    registerL2(adapter, registry);

    await getHandler(IPC_CHANNELS.sessionsRestore)({ sender: { id: 1 } }, {
      projectId: "test-project",
      projectPath: process.cwd(),
      sessionFile: process.cwd(),
    });
    expect(registry.createParallel).toHaveBeenCalledOnce();
    expect(registry.switchActive).not.toHaveBeenCalled();
  });

  it("runtime:new-session maps max-parallel-reached to reason", async () => {
    const adapter = { subscribe: vi.fn(() => () => {}) };
    const registry = createMockRuntimeRegistry(adapter);
    vi.mocked(registry.createParallel).mockRejectedValue(
      new SessionRuntimeError("max-parallel-reached", "Maximum parallel running runtimes reached"),
    );
    setProjectSessionState({
      projectId: "test-project",
      activeProjectPath: "/test",
      currentAgentId: DEFAULT_AGENT_ID,
      currentSessionId: null,
      lastSessionFile: null,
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
        goal: { enabled: false, objective: null },
        loop: { enabled: false, prompt: null, limitLabel: null },
        approvalPolicy: "approval",
        activePlanFilePath: null,
      },
      modelOverrides: { build: null, plan: null },
    });
    registerL2(adapter, registry);

    await expect(getHandler(IPC_CHANNELS.runtimeNewSession)({ sender: { id: 1 } })).resolves.toEqual({
      ok: false,
      reason: "max-parallel-reached",
    });
  });

  it("runtime:new-session-with-mode permits shared-write without running sessions", async () => {
    const adapter = {
      subscribe: vi.fn(() => () => {}),
      initializeWithConfig: vi.fn().mockResolvedValue(undefined),
      getRuntimeIdentity: vi.fn(() => ({ runtimeInstanceId: "runtime", generation: 0 })),
    };
    const registry = createMockRuntimeRegistry(adapter);
    setActiveProjectForWorkspaceModeTests();
    registerL2(adapter, registry);

    await expect(
      getHandler(IPC_CHANNELS.runtimeNewSessionWithMode)({ sender: { id: 1 } }, {
        workspaceMode: "shared-write",
      } satisfies RuntimeNewSessionInput),
    ).resolves.toEqual({ ok: true });
    expect(registry.createParallel).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceMode: "shared-write" }),
      expect.any(Function),
    );
  });

  it("runtime:new-session-with-mode rejects shared-write alongside a running session", async () => {
    const adapter = { subscribe: vi.fn(() => () => {}) };
    const registry = createMockRuntimeRegistry(adapter);
    vi.mocked(registry.getRunningCount).mockReturnValue(1);
    setActiveProjectForWorkspaceModeTests();
    registerL2(adapter, registry);

    await expect(
      getHandler(IPC_CHANNELS.runtimeNewSessionWithMode)({ sender: { id: 1 } }, {
        workspaceMode: "shared-write",
      } satisfies RuntimeNewSessionInput),
    ).resolves.toEqual({
      ok: false,
      reason: "A running session exists; use isolated-write or read-only mode",
    });
    expect(registry.createParallel).not.toHaveBeenCalled();
  });

  it.each(["isolated-write", "read-only"] as const)(
    "runtime:new-session-with-mode permits %s alongside a running session",
    async (workspaceMode) => {
      const adapter = {
        subscribe: vi.fn(() => () => {}),
        initializeWithConfig: vi.fn().mockResolvedValue(undefined),
        getRuntimeIdentity: vi.fn(() => ({ runtimeInstanceId: "runtime", generation: 0 })),
      };
      const registry = createMockRuntimeRegistry(adapter);
      vi.mocked(registry.getRunningCount).mockReturnValue(1);
      setActiveProjectForWorkspaceModeTests();
      registerL2(adapter, registry);

      await expect(
        getHandler(IPC_CHANNELS.runtimeNewSessionWithMode)({ sender: { id: 1 } }, {
          workspaceMode,
        } satisfies RuntimeNewSessionInput),
      ).resolves.toEqual({ ok: true });
      expect(registry.createParallel).toHaveBeenCalledWith(
        expect.objectContaining({ workspaceMode }),
        expect.any(Function),
      );
    },
  );

  it("runtime:new-session-with-mode rejects invalid workspace modes", async () => {
    const adapter = { subscribe: vi.fn(() => () => {}) };
    const registry = createMockRuntimeRegistry(adapter);
    setActiveProjectForWorkspaceModeTests();
    registerL2(adapter, registry);

    await expect(
      getHandler(IPC_CHANNELS.runtimeNewSessionWithMode)({ sender: { id: 1 } }, {
        workspaceMode: "invalid-mode",
      } as unknown as RuntimeNewSessionInput),
    ).resolves.toEqual({ ok: false, reason: "Invalid workspace mode: invalid-mode" });
    expect(registry.createParallel).not.toHaveBeenCalled();
  });

  it("runtime:finalize rejects non-isolated sessions", async () => {
    const adapter = { subscribe: vi.fn(() => () => {}) };
    const registry = createMockRuntimeRegistry(adapter);
    registerL2(adapter, registry);

    await expect(
      getHandler(IPC_CHANNELS.runtimeFinalize)({ sender: { id: 1 } }, {
        handle: TEST_RUNTIME_HANDLE,
      } satisfies RuntimeFinalizeInput),
    ).resolves.toEqual({ ok: false, reason: "Session is not an isolated-write session" });
    expect(registry.assertOwned).toHaveBeenCalledWith(TEST_RUNTIME_HANDLE, 1);
  });

  it("write-lock-requested invokes acquire and resolveWriteLock without forwarding", async () => {
    let eventListener: ((event: RuntimeEventEnvelope) => Promise<void>) | undefined;
    const adapter = {
      subscribe: vi.fn((listener: (event: RuntimeEventEnvelope) => Promise<void>) => {
        eventListener = listener;
        return () => {};
      }),
      resolveWriteLock: vi.fn().mockResolvedValue(undefined),
    };
    const registry = createMockRuntimeRegistry(adapter);
    const writeLockManager = new WriteLockManager();
    const acquire = vi.spyOn(writeLockManager, "acquire");
    const getWindows = vi.fn(() => []);
    registerL2(adapter, registry, writeLockManager, getWindows);

    if (!eventListener) {
      throw new Error("Runtime listener was not registered");
    }
    await eventListener({
      handle: TEST_RUNTIME_HANDLE,
      runtimeInstanceId: "runtime",
      generation: 0,
      eventSeq: 0,
      projectId: "test-project",
      agentId: DEFAULT_AGENT_ID,
      sessionId: "session-1",
      event: {
        type: "write-lock-requested",
        requestId: "request-1",
        toolCallId: "tool-1",
        commandClass: "write-shell",
      },
    });

    expect(acquire).toHaveBeenCalledWith({
      projectId: "test-project",
      handle: TEST_RUNTIME_HANDLE,
      requestId: "request-1",
    });
    expect(adapter.resolveWriteLock).toHaveBeenCalledWith(
      "request-1",
      expect.any(String),
      undefined,
    );
    expect(getWindows).not.toHaveBeenCalled();
  });

  it("write-lock-released releases the owning runtime lock without forwarding", async () => {
    let eventListener: ((event: RuntimeEventEnvelope) => Promise<void>) | undefined;
    const adapter = {
      subscribe: vi.fn((listener: (event: RuntimeEventEnvelope) => Promise<void>) => {
        eventListener = listener;
        return () => {};
      }),
    };
    const registry = createMockRuntimeRegistry(adapter);
    const writeLockManager = new WriteLockManager();
    const getWindows = vi.fn(() => []);
    const releaseByOwner = vi.spyOn(writeLockManager, "releaseByOwner");
    await writeLockManager.acquire({
      projectId: "test-project",
      handle: TEST_RUNTIME_HANDLE,
      requestId: "request-1",
    });
    registerL2(adapter, registry, writeLockManager, getWindows);

    if (!eventListener) {
      throw new Error("Runtime listener was not registered");
    }
    await eventListener({
      handle: TEST_RUNTIME_HANDLE,
      runtimeInstanceId: "runtime",
      generation: 0,
      eventSeq: 0,
      projectId: "test-project",
      agentId: DEFAULT_AGENT_ID,
      sessionId: "session-1",
      event: { type: "write-lock-released", token: "opaque-token" },
    });

    expect(getWindows).not.toHaveBeenCalled();
    expect(releaseByOwner).toHaveBeenCalledWith("test-project", TEST_RUNTIME_HANDLE);
  });

  it("write-lock-cancelled cancels the pending lock request without forwarding", async () => {
    let eventListener: ((event: RuntimeEventEnvelope) => Promise<void>) | undefined;
    const adapter = {
      subscribe: vi.fn((listener: (event: RuntimeEventEnvelope) => Promise<void>) => {
        eventListener = listener;
        return () => {};
      }),
    };
    const registry = createMockRuntimeRegistry(adapter);
    const writeLockManager = new WriteLockManager();
    const cancelRequest = vi.spyOn(writeLockManager, "cancelRequest");
    const getWindows = vi.fn(() => []);
    registerL2(adapter, registry, writeLockManager, getWindows);

    if (!eventListener) {
      throw new Error("Runtime listener was not registered");
    }
    await eventListener({
      handle: TEST_RUNTIME_HANDLE,
      runtimeInstanceId: "runtime",
      generation: 0,
      eventSeq: 0,
      projectId: "test-project",
      agentId: DEFAULT_AGENT_ID,
      sessionId: "session-1",
      event: { type: "write-lock-cancelled", requestId: "request-1" },
    });

    expect(getWindows).not.toHaveBeenCalled();
    expect(cancelRequest).toHaveBeenCalledWith("test-project", TEST_RUNTIME_HANDLE, "request-1");
  });

  it("projectOpen does not show confirmation when other project has running sessions", async () => {
    const adapter = { subscribe: vi.fn(() => () => {}) };
    const registry = createMockRuntimeRegistry(adapter);
    vi.mocked(registry.getRunningCount).mockReturnValue(2);
    electronMocks.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: ["/other-project"],
    });
    const showMessageBox = vi.spyOn(electronMocks, "showMessageBox");
    registerL2(adapter, registry);

    const result = await getHandler(IPC_CHANNELS.projectOpen)();
    expect(showMessageBox).not.toHaveBeenCalled();
    expect(registry.disposeAll).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: true, projectPath: "/other-project" });
  });

  it("projectOpenRecent does not show confirmation when other project has running sessions", async () => {
    const adapter = { subscribe: vi.fn(() => () => {}) };
    const registry = createMockRuntimeRegistry(adapter);
    const showMessageBox = vi.spyOn(electronMocks, "showMessageBox");
    registerL2(adapter, registry);

    const result = await getHandler(IPC_CHANNELS.projectOpenRecent)({}, "/other-project");
    expect(showMessageBox).not.toHaveBeenCalled();
    expect(registry.disposeAll).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: true, projectPath: "/other-project" });
  });

  it("runtimeInitialize reuses existing project runtime without bootstrapping", async () => {
    const adapter = {
      subscribe: vi.fn(() => () => {}),
      getStatus: vi.fn(() => ({ runtimeState: "ready" as const })),
    };
    const registry = createMockRuntimeRegistry(adapter);
    vi.mocked(registry.getProjectActiveEntry).mockReturnValue({
      handle: "existing-handle",
      adapter,
      lifecycle: "ready",
      projectId: "test-project",
      projectPath: "/test",
      ownerWindowId: 1,
      runtimeInstanceId: "existing",
      generation: 0,
    } as any);
    registerL2(adapter, registry);

    const result = await getHandler(IPC_CHANNELS.runtimeInitialize)(
      { sender: { id: 1 } },
      { projectId: "test-project", projectPath: "/test" },
    );
    expect(registry.setActiveHandle).toHaveBeenCalledWith("existing-handle");
    expect(registry.createParallel).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: true, restoreStatus: "fresh" });
  });

  it("runtimeInitialize uses createParallel not switchActive when no existing runtime", async () => {
    const adapter = {
      subscribe: vi.fn(() => () => {}),
      initializeWithConfig: vi.fn().mockResolvedValue(undefined),
      getRuntimeIdentity: vi.fn(() => ({ runtimeInstanceId: "new-runtime", generation: 0 })),
    };
    const registry = createMockRuntimeRegistry(adapter);
    vi.mocked(registry.getProjectActiveEntry).mockReturnValue(undefined);
    registerL2(adapter, registry);

    await getHandler(IPC_CHANNELS.runtimeInitialize)(
      { sender: { id: 1 } },
      { projectId: "test-project", projectPath: process.cwd() },
    );
    expect(registry.createParallel).toHaveBeenCalled();
    expect(registry.switchActive).not.toHaveBeenCalled();
  });

  it("runtimeInitialize reuse branch syncs composer approval policy when runtime policy differs", async () => {
    const setApprovalPolicy = vi.fn().mockResolvedValue({
      primaryMode: "build",
      goal: { enabled: false, objective: null },
      loop: { enabled: false, prompt: null, limitLabel: null },
      approvalPolicy: "yolo",
      activePlanFilePath: null,
    });
    const adapter = {
      subscribe: vi.fn(() => () => {}),
      getStatus: vi.fn(() => ({
        runtimeState: "ready" as const,
        sessionControls: { approvalPolicy: "approval" },
      })),
      setApprovalPolicy,
    };
    const registry = createMockRuntimeRegistry(adapter);
    vi.mocked(registry.getProjectActiveEntry).mockReturnValue({
      handle: "existing-handle",
      adapter,
      lifecycle: "ready",
      projectId: "test-project",
      projectPath: "/test",
      ownerWindowId: 1,
      runtimeInstanceId: "existing",
      generation: 0,
    } as unknown as RuntimeEntry); // partial mock entry: only fields the reuse branch reads
    registerL2(adapter, registry, new WriteLockManager(), vi.fn(() => []), {
      getPreferences: vi.fn().mockResolvedValue({ composerApprovalPolicy: "yolo" }),
      setPreferences: vi.fn(),
    });

    const result = await getHandler(IPC_CHANNELS.runtimeInitialize)(
      { sender: { id: 1 } },
      { projectId: "test-project", projectPath: "/test" },
    );
    expect(setApprovalPolicy).toHaveBeenCalledWith({ policy: "yolo" });
    expect(registry.setActiveHandle).toHaveBeenCalledWith("existing-handle");
    expect(registry.createParallel).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: true, restoreStatus: "fresh" });
    expect(getProjectSessionState().sessionControls).toMatchObject({ approvalPolicy: "yolo" });
  });

  it("runtimeInitialize reuse branch does not sync when runtime policy already matches", async () => {
    const setApprovalPolicy = vi.fn();
    const adapter = {
      subscribe: vi.fn(() => () => {}),
      getStatus: vi.fn(() => ({
        runtimeState: "ready" as const,
        sessionControls: { approvalPolicy: "yolo" },
      })),
      setApprovalPolicy,
    };
    const registry = createMockRuntimeRegistry(adapter);
    vi.mocked(registry.getProjectActiveEntry).mockReturnValue({
      handle: "existing-handle",
      adapter,
      lifecycle: "ready",
      projectId: "test-project",
      projectPath: "/test",
      ownerWindowId: 1,
      runtimeInstanceId: "existing",
      generation: 0,
    } as unknown as RuntimeEntry); // partial mock entry: only fields the reuse branch reads
    registerL2(adapter, registry, new WriteLockManager(), vi.fn(() => []), {
      getPreferences: vi.fn().mockResolvedValue({ composerApprovalPolicy: "yolo" }),
      setPreferences: vi.fn(),
    });

    await getHandler(IPC_CHANNELS.runtimeInitialize)(
      { sender: { id: 1 } },
      { projectId: "test-project", projectPath: "/test" },
    );
    expect(setApprovalPolicy).not.toHaveBeenCalled();
    expect(registry.setActiveHandle).toHaveBeenCalledWith("existing-handle");
  });


  it("runtime:new-session-with-mode passes current projectId to getRunningCount", async () => {
    const adapter = {
      subscribe: vi.fn(() => () => {}),
      initializeWithConfig: vi.fn().mockResolvedValue(undefined),
      getRuntimeIdentity: vi.fn(() => ({ runtimeInstanceId: "runtime", generation: 0 })),
    };
    const registry = createMockRuntimeRegistry(adapter);
    vi.mocked(registry.getRunningCount).mockReturnValue(0);
    setActiveProjectForWorkspaceModeTests();
    registerL2(adapter, registry);

    await getHandler(IPC_CHANNELS.runtimeNewSessionWithMode)({ sender: { id: 1 } }, {
      workspaceMode: "shared-write",
    } satisfies RuntimeNewSessionInput);
    expect(registry.getRunningCount).toHaveBeenCalledWith("test-project");
  });

  it("runtime:new-session-with-mode allows shared-write when only other project has running sessions", async () => {
    const adapter = {
      subscribe: vi.fn(() => () => {}),
      initializeWithConfig: vi.fn().mockResolvedValue(undefined),
      getRuntimeIdentity: vi.fn(() => ({ runtimeInstanceId: "runtime", generation: 0 })),
    };
    const registry = createMockRuntimeRegistry(adapter);
    vi.mocked(registry.getRunningCount).mockImplementation((pid?: string) => {
      return pid === "test-project" ? 0 : 1;
    });
    setActiveProjectForWorkspaceModeTests();
    registerL2(adapter, registry);

    await expect(
      getHandler(IPC_CHANNELS.runtimeNewSessionWithMode)({ sender: { id: 1 } }, {
        workspaceMode: "shared-write",
      } satisfies RuntimeNewSessionInput),
    ).resolves.toMatchObject({ ok: true });
  });
});

describe("registerIpc readSubagentTranscript", () => {
  beforeEach(() => {
    resetProjectSessionState();
    vi.clearAllMocks();
    electronMocks.getAllWindows.mockReturnValue([]);
  });

  const PARENT_TOOL_CALL_ID = "task-1";
  const SESSION_FILE = "/tmp/project-a/session-a.jsonl";

  function register(overrides: {
    projectSessionCatalog?: Record<string, unknown>;
  }): void {
    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry({
      subscribe: vi.fn(() => () => {}),
      getStatus: vi.fn(() => ({ projectId: "project-a" })),
    }),
    providerManager: {
      getGlobalModelDirectory: vi.fn(),
      saveGlobalModelDirectory: vi.fn(),
      setActiveModelRef: vi.fn(),
      getResolvedGlobalRuntimeConfig: vi.fn(),
      listModels: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: {
      getPreferences: vi.fn(),
      setPreferences: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["uiPreferencesStore"],
    recentProjectsStore: {
      touchProject: vi.fn(),
      listProjects: vi.fn(),
      removeProject: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["recentProjectsStore"],
    permissionRulesStore: {
      getDecision: vi.fn(),
      setRule: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["permissionRulesStore"],
    projectSessionIndexStore: {
      getPointer: vi.fn(),
      setPointer: vi.fn(),
      clearPointer: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionIndexStore"],
    projectSessionCatalog: {
      listProjectSessions: vi.fn(),
      readTranscript: vi.fn(),
      readTranscriptEvents: vi.fn(),
      sessionFileExists: vi.fn(),
      renameSession: vi.fn(),
      getSessionTitle: vi.fn(),
      ...overrides.projectSessionCatalog,
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionCatalog"],
    gitBranchReader: {
      read: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["gitBranchReader"],
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader: mockProjectTextFileReader as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled: vi.fn().mockResolvedValue(undefined),
    } as unknown as Parameters<typeof registerIpc>[0]["codewaveMcpStore"],
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn(),
      saveGlobalConfig: vi.fn(),
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });
  }

  function getHandler(channel: string): (event: unknown, input: unknown) => Promise<unknown> {
    const handle = electronMocks.handle.mock.calls.find(
      ([candidate]) => candidate === channel,
    )?.[1];
    expect(handle).toBeTypeOf("function");
    return handle as (event: unknown, input: unknown) => Promise<unknown>;
  }

  function makeEnvelope(
    event: RuntimeEvent,
    extra?: { parentToolCallId?: string; subagentId?: string },
  ): RuntimeEventEnvelope {
    return {
      handle: TEST_RUNTIME_HANDLE,
      runtimeInstanceId: "runtime",
      generation: 0,
      eventSeq: 0,
      projectId: "project-a",
      agentId: DEFAULT_AGENT_ID,
      sessionId: "session-a",
      event,
      ...extra,
    };
  }

  function setActiveSessionFile(): void {
    setProjectSessionState({
      projectId: "project-a",
      activeProjectPath: "/tmp/project-a",
      currentAgentId: DEFAULT_AGENT_ID,
      currentSessionId: "session-a",
      lastSessionFile: SESSION_FILE,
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
        goal: { enabled: false, objective: null },
        loop: { enabled: false, prompt: null, limitLabel: null },
        approvalPolicy: "approval",
        activePlanFilePath: null,
      },
      modelOverrides: { build: null, plan: null },
    });
  }

  function sa1LifecycleEnvelope(): RuntimeEventEnvelope {
    return makeEnvelope(
      {
        type: "subagent-lifecycle",
        subagentId: "sa-1",
        status: "started",
        agent: "task",
        parentToolCallId: PARENT_TOOL_CALL_ID,
        index: 0,
      },
      { parentToolCallId: PARENT_TOOL_CALL_ID },
    );
  }

  function sa2LifecycleEnvelope(): RuntimeEventEnvelope {
    return makeEnvelope(
      {
        type: "subagent-lifecycle",
        subagentId: "sa-2",
        status: "started",
        agent: "task",
        parentToolCallId: PARENT_TOOL_CALL_ID,
        index: 1,
      },
      { parentToolCallId: PARENT_TOOL_CALL_ID },
    );
  }

  function sa1RawDeltaEnvelope(): RuntimeEventEnvelope {
    return makeEnvelope(
      { type: "text-delta", delta: "hello from sa-1" },
      { parentToolCallId: PARENT_TOOL_CALL_ID, subagentId: "sa-1" },
    );
  }

  function sa2RawDeltaEnvelope(): RuntimeEventEnvelope {
    return makeEnvelope(
      { type: "text-delta", delta: "hello from sa-2" },
      { parentToolCallId: PARENT_TOOL_CALL_ID, subagentId: "sa-2" },
    );
  }

  it("returns only the requested subagent's events, excluding same-parent siblings", async () => {
    const events = [
      sa1LifecycleEnvelope(),
      sa2LifecycleEnvelope(),
      sa1RawDeltaEnvelope(),
      sa2RawDeltaEnvelope(),
    ];
    const readTranscriptEvents = vi.fn().mockResolvedValue(events);
    register({ projectSessionCatalog: { readTranscriptEvents } });
    setActiveSessionFile();

    const result = await getHandler(IPC_CHANNELS.readSubagentTranscript)(
      {},
      { subagentId: "sa-1", parentToolCallId: PARENT_TOOL_CALL_ID },
    );

    expect(result).toEqual({ ok: true, events: [sa1LifecycleEnvelope(), sa1RawDeltaEnvelope()] });
    expect(readTranscriptEvents).toHaveBeenCalledWith(SESSION_FILE);
  });

  it("attributes same-parent sibling events to their own subagentId", async () => {
    const sa2Events = [sa2LifecycleEnvelope(), sa2RawDeltaEnvelope()];
    const readTranscriptEvents = vi
      .fn()
      .mockResolvedValue([sa1LifecycleEnvelope(), ...sa2Events]);
    register({ projectSessionCatalog: { readTranscriptEvents } });
    setActiveSessionFile();

    const result = await getHandler(IPC_CHANNELS.readSubagentTranscript)(
      {},
      { subagentId: "sa-2", parentToolCallId: PARENT_TOOL_CALL_ID },
    );

    expect(result).toEqual({ ok: true, events: sa2Events });
  });

  it("reports an error when no active session file is set", async () => {
    const readTranscriptEvents = vi.fn();
    register({ projectSessionCatalog: { readTranscriptEvents } });

    const result = await getHandler(IPC_CHANNELS.readSubagentTranscript)(
      {},
      { subagentId: "sa-1", parentToolCallId: PARENT_TOOL_CALL_ID },
    );

    expect(result).toEqual({ ok: false, reason: "no active session file" });
    expect(readTranscriptEvents).not.toHaveBeenCalled();
  });
});

describe("registerIpc projectShowFileInFinder / projectInjectFile", () => {
  let projectDir: string;
  let otherProjectDir: string | undefined;

  beforeEach(async () => {
    resetProjectSessionState();
    vi.clearAllMocks();
    electronMocks.getAllWindows.mockReturnValue([]);
    electronMocks.showItemInFolder.mockReset();
    projectDir = await mkdtemp(join(tmpdir(), "code-wave-inject-files-"));
    await mkdir(join(projectDir, "src"), { recursive: true });
    await writeFile(join(projectDir, "src", "a.ts"), "export const a = 1;");
    setProjectSessionState({
      projectId: "project-a",
      activeProjectPath: projectDir,
      currentAgentId: DEFAULT_AGENT_ID,
      currentSessionId: null,
      lastSessionFile: "/tmp/proj/session.jsonl",
      restoreTargetSessionFile: null,
      runtimeState: "awaiting-approval",
      appPhase: "awaiting-approval",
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

  afterEach(async () => {
    if (otherProjectDir) {
      await rm(otherProjectDir, { recursive: true, force: true });
    }
    await rm(projectDir, { recursive: true, force: true });
  });

  function register(overrides: {
    runtimeAdapter?: Record<string, unknown>;
    projectTextFileReader?: { read: ReturnType<typeof vi.fn> };
  }): void {
    registerIpc({ writeLockManager: new WriteLockManager(), runtimeRegistry: createMockRuntimeRegistry({
      subscribe: vi.fn(() => () => {}),
      ...overrides.runtimeAdapter,
    }),
    providerManager: {
      getGlobalModelDirectory: vi.fn(),
      saveGlobalModelDirectory: vi.fn(),
      setActiveModelRef: vi.fn(),
      getResolvedGlobalRuntimeConfig: vi.fn(),
      listModels: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["providerManager"],
    uiPreferencesStore: {
      getPreferences: vi.fn(),
      setPreferences: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["uiPreferencesStore"],
    recentProjectsStore: {
      touchProject: vi.fn(),
      listProjects: vi.fn(),
      removeProject: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["recentProjectsStore"],
    permissionRulesStore: {
      getDecision: vi.fn(),
      setRule: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["permissionRulesStore"],
    projectSessionIndexStore: {
      getPointer: vi.fn(),
      setPointer: vi.fn(),
      clearPointer: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionIndexStore"],
    projectSessionCatalog: {
      listProjectSessions: vi.fn(),
      readTranscript: vi.fn(),
      readTranscriptEvents: vi.fn(),
      sessionFileExists: vi.fn(),
      renameSession: vi.fn(),
      getSessionTitle: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["projectSessionCatalog"],
    gitBranchReader: {
      read: vi.fn(),
    } as unknown as Parameters<typeof registerIpc>[0]["gitBranchReader"],
    projectGitDiffReader: mockProjectGitDiffReader as unknown as Parameters<typeof registerIpc>[0]["projectGitDiffReader"],
    projectTextFileReader:
      (overrides.projectTextFileReader ??
        mockProjectTextFileReader) as unknown as Parameters<typeof registerIpc>[0]["projectTextFileReader"],
    codewaveMcpStore: {
      listServers: vi.fn().mockResolvedValue([]),
      setEnabled: vi.fn().mockResolvedValue(undefined),
    } as unknown as Parameters<typeof registerIpc>[0]["codewaveMcpStore"],
    runtimeConfigStore: {
      getContextCompressionConfig: vi.fn(),
      setContextCompressionConfig: vi.fn(),
      getProjectMemoryConfig: vi.fn(),
      setProjectMemoryConfig: vi.fn(),
      getGlobalConfig: vi.fn(),
      saveGlobalConfig: vi.fn(),
    },
    marketWorkerAdapter: {
      listMarketplaces: vi.fn(),
      listMarketplacePlugins: vi.fn(),
      installMarketplacePlugin: vi.fn(),
      uninstallMarketplacePlugin: vi.fn(),
      setMarketplacePluginEnabled: vi.fn(),
      addMarketplace: vi.fn(),
      removeMarketplace: vi.fn(),
      refreshMarketplaces: vi.fn(),
      shutdown: vi.fn(),
    } as never,
    getWindows: () => [], });
  }

  function getHandler(channel: string): (event: unknown, input: unknown) => Promise<unknown> {
    const handle = electronMocks.handle.mock.calls.find(
      ([candidate]) => candidate === channel,
    )?.[1];
    expect(handle).toBeTypeOf("function");
    return handle as (event: unknown, input: unknown) => Promise<unknown>;
  }

  describe("projectShowFileInFinder", () => {
    it("reveals an existing project file at its real absolute path", async () => {
      register({});
      const handle = getHandler(IPC_CHANNELS.projectShowFileInFinder);

      const result = await handle({}, { projectPath: projectDir, filePath: "src/a.ts" });

      expect(result).toEqual({ ok: true });
      expect(electronMocks.showItemInFolder).toHaveBeenCalledTimes(1);
      expect(electronMocks.showItemInFolder).toHaveBeenCalledWith(
        await realpath(join(projectDir, "src", "a.ts")),
      );
    });

    it("rejects a path escaping the project root", async () => {
      register({});
      const handle = getHandler(IPC_CHANNELS.projectShowFileInFinder);

      const result = await handle({}, { projectPath: projectDir, filePath: "../evil.txt" });

      expect(result).toEqual({
        ok: false,
        reason: "outside-project",
        detail: "Path escapes project: ../evil.txt",
      });
      expect(electronMocks.showItemInFolder).not.toHaveBeenCalled();
    });

    it("rejects a directory path", async () => {
      register({});
      const handle = getHandler(IPC_CHANNELS.projectShowFileInFinder);

      const result = await handle({}, { projectPath: projectDir, filePath: "src" });

      expect(result).toEqual({
        ok: false,
        reason: "directory",
        detail: "Is a directory: src",
      });
      expect(electronMocks.showItemInFolder).not.toHaveBeenCalled();
    });

    it("rejects a missing file", async () => {
      register({});
      const handle = getHandler(IPC_CHANNELS.projectShowFileInFinder);

      const result = await handle({}, { projectPath: projectDir, filePath: "nope.txt" });

      expect(result).toEqual({
        ok: false,
        reason: "missing-file",
        detail: "File not found: nope.txt",
      });
      expect(electronMocks.showItemInFolder).not.toHaveBeenCalled();
    });
  });

  describe("projectInjectFile", () => {
    it("reads the file and injects its content into the active session", async () => {
      const projectTextFileReader = {
        read: vi.fn().mockResolvedValue({ ok: true, content: "hello" }),
      };
      const injectContext = vi.fn().mockResolvedValue({ ok: true });
      register({
        runtimeAdapter: {
          getStatus: vi.fn(() => ({ projectId: "project-a" })),
          injectContext,
        },
        projectTextFileReader,
      });
      const handle = getHandler(IPC_CHANNELS.projectInjectFile);

      const result = await handle({}, { projectPath: projectDir, filePath: "src/a.ts" });

      expect(result).toEqual({ ok: true });
      expect(projectTextFileReader.read).toHaveBeenCalledWith({
        projectPath: projectDir,
        filePath: "src/a.ts",
      });
      expect(injectContext).toHaveBeenCalledWith(
        expect.objectContaining({
          content: "hello",
          source: "src/a.ts",
          sessionFile: "/tmp/proj/session.jsonl",
          focus: null,
          injectedAt: expect.any(Number),
        }),
      );
    });

    it("surfaces reader failures without injecting", async () => {
      const projectTextFileReader = {
        read: vi.fn().mockResolvedValue({ ok: false, reason: "missing-file", detail: "x" }),
      };
      const injectContext = vi.fn();
      register({
        runtimeAdapter: {
          getStatus: vi.fn(() => ({ projectId: "project-a" })),
          injectContext,
        },
        projectTextFileReader,
      });
      const handle = getHandler(IPC_CHANNELS.projectInjectFile);

      const result = await handle({}, { projectPath: projectDir, filePath: "src/a.ts" });

      expect(result).toEqual({ ok: false, reason: "missing-file", detail: "x" });
      expect(injectContext).not.toHaveBeenCalled();
    });

    it("rejects injection when the runtime is not initialized", async () => {
      const projectTextFileReader = { read: vi.fn() };
      const injectContext = vi.fn();
      register({
        runtimeAdapter: {
          getStatus: vi.fn(() => ({})),
          injectContext,
        },
        projectTextFileReader,
      });
      const handle = getHandler(IPC_CHANNELS.projectInjectFile);

      const result = await handle({}, { projectPath: projectDir, filePath: "src/a.ts" });

      expect(result).toEqual({
        ok: false,
        reason: "Runtime not initialized",
        detail: "No active runtime or project",
      });
      expect(projectTextFileReader.read).not.toHaveBeenCalled();
      expect(injectContext).not.toHaveBeenCalled();
    });

    it("rejects injection when the project path does not match the active project", async () => {
      const projectTextFileReader = { read: vi.fn() };
      const injectContext = vi.fn();
      register({
        runtimeAdapter: {
          getStatus: vi.fn(() => ({ projectId: "project-a" })),
          injectContext,
        },
        projectTextFileReader,
      });
      otherProjectDir = await mkdtemp(join(tmpdir(), "code-wave-inject-other-"));
      setProjectSessionState({
        projectId: "project-a",
        activeProjectPath: otherProjectDir,
        currentAgentId: DEFAULT_AGENT_ID,
        currentSessionId: null,
        lastSessionFile: null,
        restoreTargetSessionFile: null,
        runtimeState: "awaiting-approval",
        appPhase: "awaiting-approval",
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
      const handle = getHandler(IPC_CHANNELS.projectInjectFile);

      const result = await handle({}, { projectPath: projectDir, filePath: "src/a.ts" });

      expect(result).toEqual({
        ok: false,
        reason: "project-mismatch",
        detail: "Project path does not match the active project",
      });
      expect(projectTextFileReader.read).not.toHaveBeenCalled();
      expect(injectContext).not.toHaveBeenCalled();
    });
  });
});
