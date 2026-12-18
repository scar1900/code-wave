vi.mock("@oh-my-pi/pi-natives", () => ({ IsoBackendKind: { AUTO: 0, RCOPY: 1 } }));

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AppStatus } from "@shared/contracts/ipc";
import type { AgentRuntimeAdapter } from "./agent-runtime-adapter";
import type {
  IsolationRecord,
  IsolationSessionRecordStore,
} from "./isolation-session-record-store";
import { computeCodeWaveSessionDir, type ProjectSessionCatalog } from "./project-session-catalog";
import { getProjectSessionState, resetProjectSessionState } from "./project-session-store";
import type { CreateRuntimeInput } from "./session-runtime-registry";
import type { SessionIsolationManager } from "./session-isolation-manager";

const adapterMocks = vi.hoisted(() => {
  const defaultAppStatus: AppStatus = {
    projectId: null,
    activeProjectPath: null,
    currentAgentId: "default",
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
  };
  const adapters: Array<Record<string, unknown>> = [];

  return {
    adapters,
    defaultAppStatus,
    createMockAdapter(overrides: Partial<AgentRuntimeAdapter> = {}) {
      const generation = adapters.length;
      const adapter = {
        getStatus: vi.fn(() => ({
          ...defaultAppStatus,
          sessionControls: { ...defaultAppStatus.sessionControls },
        })),
        subscribe: vi.fn(() => () => {}),
        subscribeStatusChange: vi.fn(() => () => {}),
        getRuntimeIdentity: vi.fn(() => ({
          handle: null,
          runtimeInstanceId: `test-uuid-${generation}`,
          generation,
        })),
        shutdown: vi.fn(async () => {}),
        forceKill: vi.fn(),
        initializeWithConfig: vi.fn(async () => {}),
        ...overrides,
      };
      adapters.push(adapter);
      return adapter as unknown as AgentRuntimeAdapter;
    },
  };
});

vi.mock("node:fs/promises", () => ({
  realpath: vi.fn(async (path: string) => path),
}));

vi.mock("./agent-runtime-adapter", () => {
  return {
    AgentRuntimeAdapter: class {
      constructor() {
        const mock = adapterMocks.createMockAdapter();
        Object.assign(this, mock);
      }
    },
  };
});

import { SessionRuntimeRegistry } from "./session-runtime-registry";

const createInput: CreateRuntimeInput = {
  projectPath: "/workspace/project-a",
  projectId: "project-a",
  ownerWindowId: 1,
};

async function initializeRuntime(
  adapter: AgentRuntimeAdapter,
  runtimeInstanceId: string,
): Promise<{ runtimeInstanceId: string }> {
  await adapter.initializeWithConfig(
    { projectId: "project-a", projectPath: "/workspace/project-a" },
    {} as Parameters<AgentRuntimeAdapter["initializeWithConfig"]>[1],
  );
  return { runtimeInstanceId };
}

function setAdapterStatus(
  adapter: AgentRuntimeAdapter,
  status: AppStatus,
): void {
  vi.mocked(adapter.getStatus).mockReturnValue(status);
  const calls = vi.mocked(adapter.subscribeStatusChange).mock.calls;
  const listener = calls[calls.length - 1]?.[0];
  listener?.(status);
}

describe("SessionRuntimeRegistry", () => {
  beforeEach(() => {
    adapterMocks.adapters.length = 0;
    vi.clearAllMocks();
    resetProjectSessionState();
  });

  it("creates a ready runtime without making it active", async () => {
    const registry = new SessionRuntimeRegistry();

    const entry = await registry.createRuntime(createInput, (adapter) =>
      initializeRuntime(adapter, "runtime-created"),
    );

    expect(registry.getActiveHandle()).toBeNull();
    expect(registry.getRuntime(entry.handle)).toBe(entry);
    expect(entry.lifecycle).toBe("ready");
    expect(entry.runtimeInstanceId).toBe("runtime-created");
    expect(entry.adapter.initializeWithConfig).toHaveBeenCalledOnce();
  });

  it("reads a monotonically increasing generation from each created adapter", async () => {
    const registry = new SessionRuntimeRegistry();

    const first = await registry.createRuntime(createInput, (adapter) =>
      initializeRuntime(adapter, "runtime-one"),
    );
    const second = await registry.createRuntime(
      { ...createInput, ownerWindowId: 2 },
      (adapter) => initializeRuntime(adapter, "runtime-two"),
    );

    expect(first.adapter.getRuntimeIdentity).toHaveBeenCalled();
    expect(second.adapter.getRuntimeIdentity).toHaveBeenCalled();
    expect(second.generation).toBeGreaterThan(first.generation);
  });

  it("disposes an active runtime, force-killing after shutdown failure", async () => {
    const registry = new SessionRuntimeRegistry();
    const activeEntry = await registry.switchActive(createInput, (adapter) =>
      initializeRuntime(adapter, "runtime-active"),
    );
    vi.mocked(activeEntry.adapter.shutdown).mockRejectedValueOnce(
      new Error("shutdown failed"),
    );

    await registry.disposeRuntime(activeEntry.handle);

    expect(registry.getRuntime(activeEntry.handle)).toBeUndefined();
    expect(activeEntry.lifecycle).toBe("disposed");
    expect(registry.getActiveHandle()).toBeNull();
    expect(activeEntry.adapter.shutdown).toHaveBeenCalledOnce();
    expect(activeEntry.adapter.forceKill).toHaveBeenCalledOnce();
  });

  it("switches active runtime, disposes the old runtime, and projects new status", async () => {
    const registry = new SessionRuntimeRegistry();
    const oldEntry = await registry.switchActive(createInput, (adapter) =>
      initializeRuntime(adapter, "runtime-old"),
    );
    const nextStatus: AppStatus = {
      ...adapterMocks.defaultAppStatus,
      projectId: "project-b",
      activeProjectPath: "/workspace/project-b",
      runtimeState: "ready",
      appPhase: "ready",
    };

    const newEntry = await registry.switchActive(
      {
        projectPath: "/workspace/project-b",
        projectId: "project-b",
        ownerWindowId: 2,
      },
      async (adapter) => {
        vi.mocked(adapter.getStatus).mockReturnValue(nextStatus);
        return initializeRuntime(adapter, "runtime-new");
      },
    );

    expect(registry.getActiveHandle()).toBe(newEntry.handle);
    expect(registry.getRuntime(oldEntry.handle)).toBeUndefined();
    expect(oldEntry.lifecycle).toBe("disposed");
    expect(getProjectSessionState()).toEqual(nextStatus);
  });

  it("rejects a concurrent active-runtime switch", async () => {
    const registry = new SessionRuntimeRegistry();
    let beginInitialization!: () => void;
    const initializationStarted = new Promise<void>((resolve) => {
      beginInitialization = resolve;
    });
    let releaseInitialization!: () => void;
    const initializationCanFinish = new Promise<void>((resolve) => {
      releaseInitialization = resolve;
    });

    const firstSwitch = registry.switchActive(createInput, async (adapter) => {
      await adapter.initializeWithConfig(
        { projectId: "project-a", projectPath: "/workspace/project-a" },
        {} as Parameters<AgentRuntimeAdapter["initializeWithConfig"]>[1],
      );
      beginInitialization();
      await initializationCanFinish;
      return { runtimeInstanceId: "runtime-delayed" };
    });
    await initializationStarted;

    await expect(
      registry.switchActive({ ...createInput, ownerWindowId: 2 }, (adapter) =>
        initializeRuntime(adapter, "runtime-rejected"),
      ),
    ).rejects.toMatchObject({ code: "switch-in-progress" });

    releaseInitialization();
    await firstSwitch;
  });

  it("rejects unknown and foreign runtime handles while returning the owner's entry", async () => {
    const registry = new SessionRuntimeRegistry();
    const entry = await registry.createRuntime(createInput, (adapter) =>
      initializeRuntime(adapter, "runtime-owned"),
    );

    try {
      registry.assertOwned("missing-handle", 1);
      expect.unreachable("missing handle must be rejected");
    } catch (error) {
      expect(error).toMatchObject({ code: "runtime-not-found" });
    }

    try {
      registry.assertOwned(entry.handle, 2);
      expect.unreachable("foreign window must be rejected");
    } catch (error) {
      expect(error).toMatchObject({ code: "not-owner" });
    }
    expect(registry.assertOwned(entry.handle, 1)).toBe(entry);
  });

  it("increments event sequence only for registered runtimes", async () => {
    const registry = new SessionRuntimeRegistry();
    const entry = await registry.createRuntime(createInput, (adapter) =>
      initializeRuntime(adapter, "runtime-events"),
    );

    expect(registry.nextEventSeq(entry.handle)).toBe(1);
    expect(registry.nextEventSeq(entry.handle)).toBe(2);
    expect(registry.nextEventSeq("missing-handle")).toBe(-1);
  });

  it("disposes all runtimes and clears the active handle", async () => {
    const registry = new SessionRuntimeRegistry();
    const activeEntry = await registry.switchActive(createInput, (adapter) =>
      initializeRuntime(adapter, "runtime-active"),
    );
    const inactiveEntry = await registry.createRuntime(
      { ...createInput, ownerWindowId: 2 },
      (adapter) => initializeRuntime(adapter, "runtime-inactive"),
    );

    await registry.disposeAll();

    expect(activeEntry.lifecycle).toBe("disposed");
    expect(inactiveEntry.lifecycle).toBe("disposed");
    expect(registry.getRuntime(activeEntry.handle)).toBeUndefined();
    expect(registry.getRuntime(inactiveEntry.handle)).toBeUndefined();
    expect(registry.getActiveHandle()).toBeNull();
  });

  it("settles every disposal even when one shutdown rejects", async () => {
    const registry = new SessionRuntimeRegistry();
    const failingEntry = await registry.createRuntime(createInput, (adapter) =>
      initializeRuntime(adapter, "runtime-failing"),
    );
    const survivingEntry = await registry.createRuntime(
      { ...createInput, ownerWindowId: 2 },
      (adapter) => initializeRuntime(adapter, "runtime-surviving"),
    );
    vi.mocked(failingEntry.adapter.shutdown).mockRejectedValueOnce(
      new Error("graceful shutdown failed"),
    );

    await registry.disposeAll();

    expect(failingEntry.adapter.forceKill).toHaveBeenCalledOnce();
    expect(survivingEntry.adapter.shutdown).toHaveBeenCalledOnce();
    expect(survivingEntry.lifecycle).toBe("disposed");
    expect(registry.getRuntime(survivingEntry.handle)).toBeUndefined();
    expect(registry.getActiveHandle()).toBeNull();
  });

  it("rejects concurrent restoration of the same session file", async () => {
    const registry = new SessionRuntimeRegistry();
    let releaseInitialization!: () => void;
    const initializationCanFinish = new Promise<void>((resolve) => {
      releaseInitialization = resolve;
    });
    let initializationStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      initializationStarted = resolve;
    });
    const restoringInput = {
      ...createInput,
      restoreSessionFile: "/workspace/project-a/.sessions/session.jsonl",
    };

    const firstCreation = registry.createRuntime(restoringInput, async (adapter) => {
      await adapter.initializeWithConfig(
        { projectId: "project-a", projectPath: "/workspace/project-a" },
        {} as Parameters<AgentRuntimeAdapter["initializeWithConfig"]>[1],
      );
      initializationStarted();
      await initializationCanFinish;
      return { runtimeInstanceId: "runtime-restoring" };
    });
    await started;

    await expect(
      registry.createRuntime(restoringInput, (adapter) =>
        initializeRuntime(adapter, "runtime-duplicate"),
      ),
    ).rejects.toThrow("Session file already being restored");

    releaseInitialization();
    await firstCreation;
  });

  it("emits creation and active-handle events for create, switch, and active disposal", async () => {
    const registry = new SessionRuntimeRegistry();
    const createdHandles: string[] = [];
    const activeHandles: Array<string | null> = [];
    registry.onRuntimeCreated((entry) => createdHandles.push(entry.handle));
    registry.onActiveHandleChanged((handle) => activeHandles.push(handle));

    const createdEntry = await registry.createRuntime(createInput, (adapter) =>
      initializeRuntime(adapter, "runtime-created-event"),
    );
    const activeEntry = await registry.switchActive(
      { ...createInput, ownerWindowId: 2 },
      (adapter) => initializeRuntime(adapter, "runtime-active-event"),
    );
    await registry.disposeRuntime(activeEntry.handle);

    expect(createdHandles).toContain(createdEntry.handle);
    expect(createdHandles).toContain(activeEntry.handle);
    expect(activeHandles).toContain(activeEntry.handle);
    expect(activeHandles).toContain(null);
  });

  describe("resolveAndValidateSessionFile 会话目录校验", () => {
    let tempRoot: string;
    let prevConfigDir: string | undefined;

    beforeEach(() => {
      tempRoot = mkdtempSync(join(tmpdir(), "code-wave-registry-sessions-"));
      prevConfigDir = process.env.PI_CONFIG_DIR;
      process.env.PI_CONFIG_DIR = join(tempRoot, "config");
    });

    afterEach(() => {
      if (prevConfigDir === undefined) {
        delete process.env.PI_CONFIG_DIR;
      } else {
        process.env.PI_CONFIG_DIR = prevConfigDir;
      }
      rmSync(tempRoot, { recursive: true, force: true });
    });

    it("接受本项目会话目录内的文件（真实文件系统）", async () => {
      const projectPath = join(tempRoot, "project-a");
      const registry = new SessionRuntimeRegistry();

      const sessionDir = computeCodeWaveSessionDir(projectPath);
      mkdirSync(sessionDir, { recursive: true });
      const sessionFile = join(sessionDir, "session-a.jsonl");
      writeFileSync(sessionFile, "{}\n");

      const entry = await registry.createRuntime(
        { projectPath, projectId: "project-a", ownerWindowId: 1, restoreSessionFile: sessionFile },
        (adapter) => initializeRuntime(adapter, "runtime-restored"),
      );

      expect(entry.lifecycle).toBe("ready");
    });

    it("拒绝其他项目会话目录内的文件", async () => {
      const projectPath = join(tempRoot, "project-a");
      const otherProjectPath = join(tempRoot, "project-b");
      const registry = new SessionRuntimeRegistry();

      const foreignSessionDir = computeCodeWaveSessionDir(otherProjectPath);
      mkdirSync(foreignSessionDir, { recursive: true });
      const foreignSessionFile = join(foreignSessionDir, "session-b.jsonl");
      writeFileSync(foreignSessionFile, "{}\n");

      await expect(
        registry.createRuntime(
          {
            projectPath,
            projectId: "project-a",
            ownerWindowId: 1,
            restoreSessionFile: foreignSessionFile,
          },
          (adapter) => initializeRuntime(adapter, "runtime-should-not-start"),
        ),
      ).rejects.toMatchObject({ code: "runtime-not-found" });
    });
  });
});

describe("SessionRuntimeRegistry L2: multi-active", () => {
  beforeEach(() => {
    adapterMocks.adapters.length = 0;
    vi.clearAllMocks();
    resetProjectSessionState();
  });

  it("createParallel keeps old runtime alive", async () => {
    const registry = new SessionRuntimeRegistry();
    const first = await registry.switchActive(createInput, (adapter) =>
      initializeRuntime(adapter, "runtime-first"),
    );
    const second = await registry.createParallel(
      { ...createInput, projectId: "project-b", ownerWindowId: 2 },
      (adapter) => initializeRuntime(adapter, "runtime-second"),
    );

    expect(registry.getRuntime(first.handle)).toBe(first);
    expect(first.lifecycle).not.toBe("disposed");
    expect(registry.getActiveHandle()).toBe(second.handle);
  });

  it("setActiveHandle switches focus without disposing", async () => {
    const registry = new SessionRuntimeRegistry();
    const first = await registry.createParallel(createInput, (adapter) =>
      initializeRuntime(adapter, "runtime-first"),
    );
    const second = await registry.createParallel(
      { ...createInput, projectId: "project-b", ownerWindowId: 2 },
      (adapter) => initializeRuntime(adapter, "runtime-second"),
    );

    registry.setActiveHandle(first.handle);

    expect(registry.getRuntime(second.handle)).toBe(second);
    expect(second.lifecycle).not.toBe("disposed");
    expect(registry.getActiveHandle()).toBe(first.handle);
  });

  it("createParallel throws max-parallel-reached at 3 running", async () => {
    const registry = new SessionRuntimeRegistry();
    const streamingStatus: AppStatus = {
      ...adapterMocks.defaultAppStatus,
      runtimeState: "streaming",
      appPhase: "streaming",
    };

    for (let index = 0; index < 3; index += 1) {
      const entry = await registry.createParallel(
        { ...createInput, ownerWindowId: index + 1 },
        (adapter) => initializeRuntime(adapter, `runtime-${index}`),
      );
      setAdapterStatus(entry.adapter, streamingStatus);
    }

    await expect(
      registry.createParallel(
        { ...createInput, ownerWindowId: 4 },
        (adapter) => initializeRuntime(adapter, "runtime-four"),
      ),
    ).rejects.toMatchObject({ code: "max-parallel-reached" });
  });

  it("switchActive remains backward compatible (disposes old)", async () => {
    const registry = new SessionRuntimeRegistry();
    const first = await registry.switchActive(createInput, (adapter) =>
      initializeRuntime(adapter, "runtime-first"),
    );
    const second = await registry.switchActive(
      { ...createInput, ownerWindowId: 2 },
      (adapter) => initializeRuntime(adapter, "runtime-second"),
    );

    expect(first.lifecycle).toBe("disposed");
    expect(registry.getRuntime(first.handle)).toBeUndefined();
    expect(registry.getActiveHandle()).toBe(second.handle);
  });

  it("listRuntimeStatuses returns all live entries", async () => {
    const registry = new SessionRuntimeRegistry();
    const first = await registry.createParallel(createInput, (adapter) =>
      initializeRuntime(adapter, "runtime-first"),
    );
    const second = await registry.createParallel(
      { ...createInput, projectId: "project-b", ownerWindowId: 2 },
      (adapter) => initializeRuntime(adapter, "runtime-second"),
    );

    expect(registry.listRuntimeStatuses()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          handle: first.handle,
          runtimeState: "idle",
          appPhase: "project-unselected",
          lifecycle: "ready",
          projectId: "project-a",
          workspaceMode: "shared-write",
          isolationMetadata: null,
        }),
        expect.objectContaining({
          handle: second.handle,
          runtimeState: "idle",
          appPhase: "project-unselected",
          lifecycle: "ready",
          projectId: "project-b",
          workspaceMode: "shared-write",
          isolationMetadata: null,
        }),
      ]),
    );
    expect(registry.listRuntimeStatuses()).toHaveLength(2);
  });

  it("getRunningCount counts streaming+awaiting-approval only", async () => {
    const registry = new SessionRuntimeRegistry();
    const streaming = await registry.createParallel(createInput, (adapter) =>
      initializeRuntime(adapter, "runtime-streaming"),
    );
    const awaitingApproval = await registry.createParallel(
      { ...createInput, projectId: "project-b", ownerWindowId: 2 },
      (adapter) => initializeRuntime(adapter, "runtime-awaiting-approval"),
    );
    const ready = await registry.createParallel(
      { ...createInput, projectId: "project-c", ownerWindowId: 3 },
      (adapter) => initializeRuntime(adapter, "runtime-ready"),
    );

    setAdapterStatus(streaming.adapter, {
      ...adapterMocks.defaultAppStatus,
      runtimeState: "streaming",
      appPhase: "streaming",
    });
    setAdapterStatus(awaitingApproval.adapter, {
      ...adapterMocks.defaultAppStatus,
      runtimeState: "awaiting-approval",
      appPhase: "awaiting-approval",
    });
    setAdapterStatus(ready.adapter, {
      ...adapterMocks.defaultAppStatus,
      runtimeState: "ready",
      appPhase: "ready",
    });

    expect(registry.getRunningCount()).toBe(2);
  });

  it("setActiveHandle throws on unknown handle", () => {
    const registry = new SessionRuntimeRegistry();

    expect(() => registry.setActiveHandle("nonexistent")).toThrow(
      "Runtime handle not found or disposed: nonexistent",
    );
    try {
      registry.setActiveHandle("nonexistent");
      expect.unreachable("unknown runtime handle must be rejected");
    } catch (error) {
      expect(error).toMatchObject({ code: "runtime-not-found" });
    }
  });

  it("getProjectActiveEntry returns last active for project across focus switches", async () => {
    const registry = new SessionRuntimeRegistry();
    const first = await registry.createParallel(createInput, (adapter) =>
      initializeRuntime(adapter, "runtime-a-1"),
    );
    const second = await registry.createParallel(
      { ...createInput, projectId: "project-b", ownerWindowId: 2 },
      (adapter) => initializeRuntime(adapter, "runtime-b-1"),
    );

    registry.setActiveHandle(first.handle);

    expect(registry.getProjectActiveEntry("project-a")?.handle).toBe(first.handle);
    expect(registry.getProjectActiveEntry("project-b")?.handle).toBe(second.handle);
  });

  it("getProjectActiveEntry returns undefined for unknown project", () => {
    const registry = new SessionRuntimeRegistry();
    expect(registry.getProjectActiveEntry("nonexistent")).toBeUndefined();
  });

  it("getRunningCount scoped to project", async () => {
    const registry = new SessionRuntimeRegistry();
    const streamingStatus: AppStatus = {
      ...adapterMocks.defaultAppStatus,
      runtimeState: "streaming",
      appPhase: "streaming",
    };

    const a = await registry.createParallel(createInput, (adapter) =>
      initializeRuntime(adapter, "runtime-a"),
    );
    setAdapterStatus(a.adapter, streamingStatus);
    const b = await registry.createParallel(
      { ...createInput, projectId: "project-b", ownerWindowId: 2 },
      (adapter) => initializeRuntime(adapter, "runtime-b"),
    );
    setAdapterStatus(b.adapter, streamingStatus);

    expect(registry.getRunningCount()).toBe(2);
    expect(registry.getRunningCount("project-a")).toBe(1);
    expect(registry.getRunningCount("project-b")).toBe(1);
    expect(registry.getRunningCount("project-c")).toBe(0);
  });

  it("disposeRuntime cleans project index and falls back to sibling", async () => {
    const registry = new SessionRuntimeRegistry();
    const a1 = await registry.createParallel(createInput, (adapter) =>
      initializeRuntime(adapter, "runtime-a-1"),
    );
    const a2 = await registry.createRuntime(
      { ...createInput, ownerWindowId: 3 },
      (adapter) => initializeRuntime(adapter, "runtime-a-2"),
    );

    registry.setActiveHandle(a1.handle);
    expect(registry.getProjectActiveEntry("project-a")?.handle).toBe(a1.handle);

    await registry.disposeRuntime(a1.handle, "test");

    expect(registry.getProjectActiveEntry("project-a")?.handle).toBe(a2.handle);
  });

  it("disposeAll clears project index", async () => {
    const registry = new SessionRuntimeRegistry();
    await registry.createParallel(createInput, (adapter) =>
      initializeRuntime(adapter, "runtime-a"),
    );
    await registry.createParallel(
      { ...createInput, projectId: "project-b", ownerWindowId: 2 },
      (adapter) => initializeRuntime(adapter, "runtime-b"),
    );

    expect(registry.getProjectActiveEntry("project-a")).toBeDefined();

    await registry.disposeAll();

    expect(registry.getProjectActiveEntry("project-a")).toBeUndefined();
    expect(registry.getProjectActiveEntry("project-b")).toBeUndefined();
  });

  it("setActiveHandle records project index", async () => {
    const registry = new SessionRuntimeRegistry();
    const runtime = await registry.createParallel(createInput, (adapter) =>
      initializeRuntime(adapter, "runtime-a"),
    );

    expect(registry.getProjectActiveEntry("project-a")?.handle).toBe(runtime.handle);
  });
});

describe("SessionRuntimeRegistry idle reclaim", () => {
  beforeEach(() => {
    adapterMocks.adapters.length = 0;
    vi.clearAllMocks();
    resetProjectSessionState();
  });

  it("createParallel reclaims idle runtimes of the same project", async () => {
    const registry = new SessionRuntimeRegistry();
    const first = await registry.createParallel(createInput, (adapter) =>
      initializeRuntime(adapter, "runtime-first"),
    );
    const second = await registry.createParallel(
      { ...createInput, ownerWindowId: 2 },
      (adapter) => initializeRuntime(adapter, "runtime-second"),
    );

    expect(first.adapter.shutdown).toHaveBeenCalledOnce();
    expect(registry.getRuntime(first.handle)).toBeUndefined();
    expect(first.lifecycle).toBe("disposed");
    expect(second.adapter.shutdown).not.toHaveBeenCalled();
    expect(registry.getRuntime(second.handle)).toBe(second);
    expect(second.lifecycle).toBe("ready");
    expect(registry.getActiveHandle()).toBe(second.handle);
  });

  it("createParallel keeps streaming runtimes", async () => {
    const registry = new SessionRuntimeRegistry();
    const first = await registry.createParallel(createInput, (adapter) =>
      initializeRuntime(adapter, "runtime-first"),
    );
    setAdapterStatus(first.adapter, {
      ...adapterMocks.defaultAppStatus,
      runtimeState: "streaming",
      appPhase: "streaming",
    });
    const second = await registry.createParallel(
      { ...createInput, ownerWindowId: 2 },
      (adapter) => initializeRuntime(adapter, "runtime-second"),
    );

    expect(first.adapter.shutdown).not.toHaveBeenCalled();
    expect(registry.getRuntime(first.handle)).toBe(first);
    expect(first.lifecycle).toBe("streaming");
    expect(registry.getRuntime(second.handle)).toBe(second);
    expect(registry.getActiveHandle()).toBe(second.handle);
  });

  it("createParallel does not reclaim other projects' runtimes", async () => {
    const registry = new SessionRuntimeRegistry();
    const first = await registry.createParallel(createInput, (adapter) =>
      initializeRuntime(adapter, "runtime-first"),
    );
    const second = await registry.createParallel(
      { ...createInput, projectId: "project-b", ownerWindowId: 2 },
      (adapter) => initializeRuntime(adapter, "runtime-second"),
    );

    expect(first.adapter.shutdown).not.toHaveBeenCalled();
    expect(registry.getRuntime(first.handle)).toBe(first);
    expect(first.lifecycle).toBe("ready");
    expect(registry.getRuntime(second.handle)).toBe(second);
    expect(second.lifecycle).toBe("ready");
  });
});

describe("SessionRuntimeRegistry isolation preflight", () => {
  it("runs the preflight before preparing an isolated workspace", async () => {
    const prepare = vi.fn(async (_projectPath: string, taskId: string) => ({
      baseline: {
        root: {
          repoRoot: "/workspace/project-a",
          headCommit: "1a2b3c4",
          staged: "",
          unstaged: "",
          untracked: [],
          untrackedPatch: "",
        },
        nested: [],
      },
      handle: {
        mergedDir: `/tmp/merged-${taskId}`,
        backend: 1,
        fellBack: false,
        fallbackReason: null,
      },
      backendInfo: { backend: "1", fellBack: false, fallbackReason: null },
    }));
    const preflight = vi.fn().mockResolvedValue(undefined);
    const registry = new SessionRuntimeRegistry({
      isolationManager: { prepare } as unknown as SessionIsolationManager,
      isolationPreflight: preflight,
    });

    const entry = await registry.createRuntime(
      { ...createInput, workspaceMode: "isolated-write" },
      (adapter) => initializeRuntime(adapter, "runtime-isolated"),
    );

    expect(preflight).toHaveBeenCalledWith("/workspace/project-a");
    expect(prepare.mock.invocationCallOrder[0]!).toBeGreaterThan(
      preflight.mock.invocationCallOrder[0]!,
    );
    expect(entry.workspaceMode).toBe("isolated-write");
  });

  it("fails the runtime without preparing isolation when the preflight rejects", async () => {
    const prepare = vi.fn();
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const registry = new SessionRuntimeRegistry({
      isolationManager: { prepare } as unknown as SessionIsolationManager,
      isolationPreflight: vi
        .fn()
        .mockRejectedValue(new Error("untracked footprint too large")),
    });

    await expect(
      registry.createRuntime(
        { ...createInput, workspaceMode: "isolated-write" },
        (adapter) => initializeRuntime(adapter, "runtime-blocked"),
      ),
    ).rejects.toThrow("untracked footprint too large");

    expect(prepare).not.toHaveBeenCalled();
    expect(registry.listRuntimeStatuses()).toEqual([]);
    expect(consoleError).toHaveBeenCalledWith(
      "[registry.createRuntime] isolation preflight failed:",
      expect.any(Error),
    );
    consoleError.mockRestore();
  });
});

describe("SessionRuntimeRegistry isolation record title", () => {
  it("disposeRuntime persists the resolved session title in the pending-merge record", async () => {
    const prepare = vi.fn(async (_projectPath: string, taskId: string) => ({
      baseline: {
        root: {
          repoRoot: "/workspace/project-a",
          headCommit: "1a2b3c4",
          staged: "",
          unstaged: "",
          untracked: [],
          untrackedPatch: "",
        },
        nested: [],
      },
      handle: {
        mergedDir: `/tmp/merged-${taskId}`,
        backend: 1,
        fellBack: false,
        fallbackReason: null,
      },
      backendInfo: { backend: "1", fellBack: false, fallbackReason: null },
    }));
    const finalize = vi.fn(async () => ({
      ok: true as const,
      state: "committed" as const,
      branchName: "task/abc",
      nestedPatches: [],
    }));
    const records: IsolationRecord[] = [];
    const isolationRecordStoreFactory =
      (() =>
        ({
          addRecord: async (record: IsolationRecord) => {
            records.push(record);
          },
        })) as unknown as (projectPath: string) => IsolationSessionRecordStore;
    const projectSessionCatalog = {
      getSessionTitle: vi.fn(async () => "Isolation session title"),
      drainQueue: vi.fn(async () => {}),
    } as unknown as ProjectSessionCatalog;
    const registry = new SessionRuntimeRegistry({
      isolationManager: { prepare, finalize } as unknown as SessionIsolationManager,
      isolationRecordStoreFactory: isolationRecordStoreFactory,
      projectSessionCatalog,
    });

    const entry = await registry.createRuntime(
      { ...createInput, workspaceMode: "isolated-write" },
      (adapter) => initializeRuntime(adapter, "runtime-record-title"),
    );
    setAdapterStatus(entry.adapter, {
      ...adapterMocks.defaultAppStatus,
      lastSessionFile: "/workspace/project-a/s1.jsonl",
    });
    await registry.disposeRuntime(entry.handle);

    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      taskId: entry.taskId,
      state: "pending-merge",
      sessionTitle: "Isolation session title",
    });
    expect(projectSessionCatalog.getSessionTitle).toHaveBeenCalledWith(
      "/workspace/project-a/s1.jsonl",
    );
  });
});
