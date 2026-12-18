// node_modules/@oh-my-pi/pi-coding-agent packages are Bun-side only;
// runtime calls execute through the Bun subprocess bridge (@main/runtime/isolation-sdk-bridge); this file never imports the SDK directly.

import { existsSync } from "node:fs";
import * as fs from "node:fs";
import { realpath } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { app, BrowserWindow, clipboard, dialog, ipcMain, shell } from "electron";
import {
  DEFAULT_AGENT_ID,
  IPC_CHANNELS,
  type ApprovalOptionKind,
  type ApprovalRequest,
  type AuthorizeMarketplacePluginInput,
  type AuthorizeProviderOAuthInput,
  type AuthorizeProviderOAuthResult,
  type AuthorizeMcpServerResult,
  type ComposerCatalogResult,
  type FollowUpSubagentInput,
  type FollowUpSubagentResult,
  type GetCurrentGitBranchInput,
  type GetCurrentGitBranchResult,
  type GetMcpAuthStatesResult,
  type GetMcpServersResult,
  type InitializeRuntimeInput,
  type InitializeRuntimeResult,
  type InjectProjectFileResult,
  type InjectSessionInput,
  type InjectSessionResult,
  type ListProjectSessionsInput,
  type ListProjectSessionsResult,
  type ListProviderModelsInput,
  type PickAttachmentsInput,
  type PickAttachmentsResult,
  type ReadSessionTranscriptInput,
  type ReadSessionTranscriptResult,
  type StatAttachmentsInput,
  type StatAttachmentsResult,
  type ReadSessionTranscriptEventsInput,
  type ReadSessionTranscriptEventsResult,
  type ReadSubagentTranscriptInput,
  type ReadSubagentTranscriptResult,
  type RenameSessionInput,
  type RenameSessionResult,
  type RestoreProjectSessionInput,
  type RestoreProjectSessionResult,
  type RuntimeEventEnvelope,
  type AddMarketplaceInput,
  type InstallMarketplacePluginInput,
  type ListMarketplacesResult,
  type ListMarketplacePluginsResult,
  type RefreshMarketplacesResult,
  type RemoveMarketplaceInput,
  type SendMessageInput,
  type SendMessageResult,
  type SessionControlsState,
  type SetActiveModelRefResult,
  type SetPlanModelRefResult,
  type SetMarketplacePluginEnabledInput,
  type SetMcpServerEnabledInput,
  type SetMcpServerEnabledResult,
  type UninstallMarketplacePluginInput,
  type SetApprovalPolicyInput,
  type SetSessionGoalInput,
  type SetSessionLoopInput,
  type SetSessionModeInput,
  type ShowProjectFileInFinderResult,
  type RuntimeHandle,
  type RuntimeNewSessionInput,
  type RuntimeFinalizeInput,
  type RuntimeFinalizeResult,
  type ListPendingIsolationRecordsInput,
  type ListPendingIsolationRecordsResult,
  type MergeIsolationRecordsInput,
  type MergeIsolationRecordsResult,
} from "@shared/contracts/ipc";
import type {
  GenerateImageInput,
  GenerateImageResult,
  SaveImageInput,
  SaveImageResult,
} from "@shared/contracts/ipc";
import type { RuntimeStatusEntry, RuntimeStatusSnapshot } from "@shared/contracts/ipc";
import {
  isExternalSkillProviderId,
  type ExternalSkillProviderId,
  type ExternalSkillProviderToggles,
} from "@shared/contracts/skill-providers";
import {
  SessionRuntimeRegistry,
  SessionRuntimeError,
  type RuntimeEntry,
} from "@main/runtime/session-runtime-registry";
import { IsolationSessionRecordStore } from "@main/runtime/isolation-session-record-store";
import { SessionIsolationManager, pruneStaleIsolationRecords } from "@main/runtime/session-isolation-manager";
import type { WriteLockManager } from "@main/runtime/write-lock-manager";
import { SidecarError, type AgentRuntimeAdapter } from "@main/runtime/agent-runtime-adapter";
import { readPastedFilePaths, pickAttachments, statAttachments } from "@main/runtime/attachment-handlers";
import type { PermissionRulesFileStore } from "@main/runtime/permission-rules-file-store";
import type { ProjectSessionCatalog } from "@main/runtime/project-session-catalog";
import type { ProjectSessionIndexStore } from "@main/runtime/project-session-index-store";
import type { RecentProjectsFileStore } from "@main/runtime/recent-projects-file-store";
import type { UiPreferencesFileStore } from "@main/runtime/ui-preferences-file-store";
import type { ProviderManager } from "@main/runtime/provider-manager";
import { generateImageWithProvider } from "@main/runtime/image-generation";
import { getImageCacheDir } from "@main/platform/paths";
import {
  getProjectSessionState,
  patchProjectSessionState,
} from "@main/runtime/project-session-store";
import {
  getAppPhaseAfterApproval,
  getAppPhaseForRuntimeState,
  getRuntimeStateAfterApproval,
} from "@shared/contracts/runtime-state";
import type { Locale } from "@shared/types/locale";
import { isLocale } from "@shared/types/locale";
import { createProjectId } from "@main/runtime/project-id";
import { encodeProjectPath } from "@main/runtime/runtime-config-store";
import type {
  ConfiguredModelRef,
  ContextCompressionConfig,
  GlobalModelDirectoryState,
  GlobalModelRoutingConfig,
  ProjectMemoryConfig,
  SaveGlobalModelDirectoryInput,
  SupportedProvider,
} from "@shared/types/provider";
import { createEmptySessionModelOverrides } from "@shared/types/provider";
import type { MarketWorkerAdapter } from "@main/runtime/market-worker-adapter";
import type { CodewaveMcpStore } from "@main/runtime/codewave-mcp-store";
import { ProjectGitDiffReader } from "@main/runtime/project-git-diff-reader";
import { ProjectTextFileReader } from "@main/runtime/project-text-file-reader";
import { resolveProjectFilePath } from "@main/runtime/project-file-path";
import { listProjectFiles } from "./list-project-files";
import { registerProjectInspectorIpc } from "./register-project-inspector-ipc";

/** Best-effort cache for session titles resolved during listRuntimeStatuses polling.
 *  Keyed by resolved sessionFile path. Empty string ("") is treated as uncached
 *  to handle race conditions where the session file hasn't been created yet.
 *  Invalidated on successful rename. */
const sessionTitleCache = new Map<string, string>();
type RegisterIpcOptions = {
  runtimeRegistry: SessionRuntimeRegistry;
  writeLockManager: WriteLockManager;
  marketWorkerAdapter: MarketWorkerAdapter;
  providerManager: ProviderManager;
  /**
   * 查询 provider 是否已有持久化 OAuth 凭据（openai-codex 的凭据由 SDK
   * AuthStorage 持久化，不在 keychain）。由主进程装配处注入；暂未接线时
   * ProviderManager 默认视为未授权。
   */
  hasOAuthCredential?: (provider: SupportedProvider) => Promise<boolean>;
  uiPreferencesStore: UiPreferencesFileStore;
  recentProjectsStore: RecentProjectsFileStore;
  permissionRulesStore: PermissionRulesFileStore;
  projectSessionIndexStore: ProjectSessionIndexStore;
  projectSessionCatalog: ProjectSessionCatalog;
  gitBranchReader: {
    read: (projectPath: string) => Promise<GetCurrentGitBranchResult>;
  };
  projectGitDiffReader: ProjectGitDiffReader;
  projectTextFileReader: ProjectTextFileReader;
  codewaveMcpStore: CodewaveMcpStore;
  runtimeConfigStore: {
    getContextCompressionConfig: (projectPath: string) => Promise<ContextCompressionConfig>;
    setContextCompressionConfig: (
      projectPath: string,
      config: ContextCompressionConfig,
    ) => Promise<void>;
    getProjectMemoryConfig: (
      projectPath: string,
    ) => Promise<ProjectMemoryConfig>;
    setProjectMemoryConfig: (
      projectPath: string,
      config: ProjectMemoryConfig,
    ) => Promise<void>;
    getGlobalConfig: () => Promise<import("@shared/types/provider").GlobalRuntimeConfigDocument>;
    saveGlobalConfig: (
      config: import("@shared/types/provider").GlobalRuntimeConfigDocument,
    ) => Promise<void>;
  };
  getWindows?: () => BrowserWindow[];
};

export function registerIpc({
  runtimeRegistry,
  writeLockManager,
  marketWorkerAdapter,
  providerManager,
  hasOAuthCredential,
  uiPreferencesStore,
  recentProjectsStore,
  permissionRulesStore,
  projectSessionIndexStore,
  projectSessionCatalog,
  gitBranchReader,
  projectGitDiffReader,
  projectTextFileReader,
  codewaveMcpStore,
  runtimeConfigStore,
  getWindows = () => BrowserWindow.getAllWindows(),
}: RegisterIpcOptions): void {
  // OAuth 凭据查询由装配处注入；未提供时 ProviderManager 缺省返回 false。
  if (hasOAuthCredential) {
    providerManager.setHasOAuthCredential(hasOAuthCredential);
  }

  const resolvingApprovalRequestIds = new Set<string>();
  const resolvedApprovalRequestIds = new Set<string>();
  const trackedApprovalRequests = new Map<string, ApprovalRequest>();
  const pendingRuntimeInitialize = new Map<
    string,
    Promise<InitializeRuntimeResult>
  >();
  const approvalRequestKey = (handle: RuntimeHandle, requestId: string): string =>
    `${handle}:${requestId}`;
  const getProjectBuiltinSkillToggles = async (
    projectPath: string,
  ): Promise<Record<string, boolean>> => {
    const config = await runtimeConfigStore.getGlobalConfig();
    return config.builtinSkillToggles?.[encodeProjectPath(projectPath)] ?? {};
  };
  const getActiveAdapter = (): AgentRuntimeAdapter | undefined =>
    runtimeRegistry.getActiveEntry()?.adapter;
  /**
   * 授权流程的 browser-open 事件携带浏览器 URL，由 main 统一用系统浏览器打开。
   * 仅接受 http(s) URL（MCP 插件授权与 provider OAuth 授权共用）。
   */
  const openAuthUrlInBrowser = (url: string): void => {
    const isHttp = url.startsWith("http://") || url.startsWith("https://");
    if (isHttp) {
      void shell.openExternal(url).catch((err) => {
        console.error("[shell.openExternal] failed to open browser:", err);
      });
    } else {
      console.error("[shell.openExternal] rejected non-HTTP authorization URL:", url);
    }
  };
  const clearApprovalOverlay = (handle: RuntimeHandle, requestId?: string): void => {
    const current = getProjectSessionState();
    if (
      current.pendingApproval?.handle !== handle ||
      (requestId && current.pendingApproval.requestId !== requestId)
    ) {
      return;
    }
    const runtimeState = getRuntimeStateAfterApproval(current.runtimeState);
    patchProjectSessionState({
      runtimeState,
      appPhase: getAppPhaseAfterApproval(current.runtimeState),
      pendingApproval: null,
      lastError: null,
    });
  };
  const resolveRememberedApproval = async (
    handle: RuntimeHandle,
    adapter: AgentRuntimeAdapter,
    requestId: string,
    decision: Extract<ApprovalOptionKind, "allow_once" | "reject_once">,
  ): Promise<void> => {
    try {
      await adapter.resolveApproval(requestId, decision);
    } catch (error) {
      if (!(error instanceof SidecarError && error.reason === "unknown-approval-request")) {
        throw error;
      }
    }

    trackedApprovalRequests.delete(approvalRequestKey(handle, requestId));
    clearApprovalOverlay(handle, requestId);
  };

  runtimeRegistry.onActiveHandleChanged((handle) => {
    if (!handle) return;
    const entry = runtimeRegistry.getRuntime(handle);
    const adapterStatus = entry?.adapter.getStatus();
    const status: RuntimeStatusSnapshot | undefined = adapterStatus
      ? {
          runtimeState: adapterStatus.runtimeState,
          appPhase: adapterStatus.appPhase,
          projectId: adapterStatus.projectId ?? entry?.projectId,
          sessionId: adapterStatus.currentSessionId,
          modelOverrides: adapterStatus.modelOverrides ?? createEmptySessionModelOverrides(),
          approvalPolicy: adapterStatus.sessionControls?.approvalPolicy,
        }
      : undefined;
    for (const win of BrowserWindow.getAllWindows()) {
      if (win.isDestroyed()) continue;
      win.webContents.send(IPC_CHANNELS.runtimeActiveHandleChanged, { handle, status });
    }
  });

  runtimeRegistry.onRuntimeDisposed((handle) => {
    writeLockManager.releaseAll(handle);
  });

  runtimeRegistry.onRuntimeCreated((entry) => {
    entry.adapter.subscribe(async (event) => {
      const currentEntry = runtimeRegistry.getRuntime(entry.handle);
      if (!currentEntry || currentEntry.lifecycle === "disposed" || currentEntry.lifecycle === "draining") {
        return;
      }

      const enrichedEvent: RuntimeEventEnvelope = {
        ...event,
        handle: entry.handle,
        runtimeInstanceId: currentEntry.runtimeInstanceId ?? event.runtimeInstanceId,
        generation: currentEntry.generation,
        eventSeq: runtimeRegistry.nextEventSeq(entry.handle),
        at: Date.now(),
        event:
          event.event.type === "approval-requested"
            ? {
                ...event.event,
                request: {
                  ...event.event.request,
                  handle: entry.handle,
                  generation: currentEntry.generation,
                },
              }
            : event.event,
      };

      try {
        if (
          (enrichedEvent.event.type === "mcp-auth-status" ||
            enrichedEvent.event.type === "provider-auth-status") &&
          enrichedEvent.event.state === "browser-open" &&
          enrichedEvent.event.url
        ) {
          openAuthUrlInBrowser(enrichedEvent.event.url);
        }

        if (enrichedEvent.event.type === "approval-requested") {
          const request = enrichedEvent.event.request;
          trackedApprovalRequests.set(approvalRequestKey(entry.handle, request.requestId), request);

          const remembered = await permissionRulesStore.getDecision(
            request.projectId,
            request.ruleKey,
          );

          if (remembered === "allow") {
            await resolveRememberedApproval(
              entry.handle,
              entry.adapter,
              request.requestId,
              "allow_once",
            );
            return;
          }

          if (remembered === "deny") {
            await resolveRememberedApproval(
              entry.handle,
              entry.adapter,
              request.requestId,
              "reject_once",
            );
            return;
          }

          broadcastRuntimeEvent(getWindows(), enrichedEvent);
          return;
        }

        // L2 write lock: main 层权威。拦截不 forward 给 renderer。
        if (enrichedEvent.event.type === "write-lock-requested") {
          const { requestId, commandClass } = enrichedEvent.event;
          const isWriteClass =
            commandClass === "write-shell" ||
            commandClass === "patch-apply" ||
            commandClass === "tool-call";
          if (isWriteClass) {
            try {
              const token = await writeLockManager.acquire({
                projectId: enrichedEvent.projectId,
                handle: entry.handle,
                requestId,
              });
              // Sidecar treats this serialized record as opaque and echoes it on release.
              const sidecarToken =
                `${token.projectId}|${token.handle}|${token.requestId}|${token.acquiredAt}`;
              await entry.adapter.resolveWriteLock(requestId, sidecarToken, undefined);
            } catch (err) {
              const errorMsg = err instanceof Error ? err.message : "write-lock-denied";
              try {
                await entry.adapter.resolveWriteLock(requestId, null, errorMsg);
              } catch (resolveErr) {
                console.error("[writeLock.resolve] failed to send denial:", resolveErr);
              }
            }
          } else {
            // read-shell: 无需排队，直接 grant（token=null 表示 grant 无锁）
            try {
              await entry.adapter.resolveWriteLock(requestId, null, undefined);
            } catch (resolveErr) {
              console.error("[writeLock.resolve] read-shell grant failed:", resolveErr);
            }
          }
          return; // 不 forward 给 renderer
        }
        if (enrichedEvent.event.type === "write-lock-cancelled") {
          // turn 中止时 sidecar 主动撤回排队中的写锁请求：撤回 waiter，
          // 若锁已授予则释放僵尸 owner（sidecar 已放弃，无人再释放）。
          writeLockManager.cancelRequest(
            enrichedEvent.projectId,
            entry.handle,
            enrichedEvent.event.requestId,
          );
          return; // 不 forward
        }
        if (enrichedEvent.event.type === "write-lock-released") {
          // 工具执行完的正常释放：只清 owner，grant 下一个 waiter。
          // 不能用 releaseAll（那是 dispose 路径，会 reject 同 handle 的 pending waiter，
          // 导致同 sidecar 的串行后续 write 工具被误判为 disposal 而 reject）。
          writeLockManager.releaseByOwner(enrichedEvent.projectId, entry.handle);
          return; // 不 forward
        }

        if (enrichedEvent.event.type === "session-opened") {
          // 指针与最近项目跟随事件来源的 runtime（entry 的 projectId/projectPath 天然成对），
          // 不读全局单例——否则后台 runtime 的 session-opened 会把记录污染到前台项目。
          const updatedAt = new Date().toISOString();
          await projectSessionIndexStore.setPointer({
            projectId: entry.projectId,
            agentId: enrichedEvent.agentId,
            lastSessionId: enrichedEvent.event.sessionId,
            lastSessionFile: enrichedEvent.event.sessionFile,
            updatedAt,
          });
          await recentProjectsStore.touchProject({
            projectId: entry.projectId,
            projectPath: entry.projectPath,
            lastOpenedAt: updatedAt,
            lastSessionId: enrichedEvent.event.sessionId,
          });

          // 仅活动 runtime 更新前台单例投影，后台 runtime 的会话打开不覆盖前台状态。
          if (entry.handle === runtimeRegistry.getActiveHandle()) {
            patchProjectSessionState({
              currentSessionId: enrichedEvent.event.sessionId,
              lastSessionFile: enrichedEvent.event.sessionFile ?? null,
              modelOverrides: enrichedEvent.event.modelOverrides ?? createEmptySessionModelOverrides(),
            });
          }
        }
        if (enrichedEvent.event.type === "status") {
          const current = getProjectSessionState();
          patchProjectSessionState({
            runtimeState: enrichedEvent.event.runtimeState,
            appPhase: getAppPhaseForRuntimeState(enrichedEvent.event.runtimeState),
            lastError:
              enrichedEvent.event.runtimeState === "error"
                ? enrichedEvent.event.detail ?? null
                : null,
            pendingApproval:
              enrichedEvent.event.runtimeState === "awaiting-approval"
                ? current.pendingApproval
                : null,
          });
          if (
            enrichedEvent.event.runtimeState !== "awaiting-approval" &&
            current.pendingApproval
          ) {
            trackedApprovalRequests.delete(
              approvalRequestKey(current.pendingApproval.handle, current.pendingApproval.requestId),
            );
          }
        }

        broadcastRuntimeEvent(getWindows(), enrichedEvent);
      } catch (error) {
        console.error("[runtimeAdapter.subscribe] Error in event handler:", error);
        patchProjectSessionState({
          appPhase: "runtime-error",
          runtimeState: "error",
          lastError: error instanceof Error ? error.message : String(error),
        });
      }
    });
  });

  ipcMain.handle(IPC_CHANNELS.projectOpen, async () => {
    const result = await dialog.showOpenDialog({
      properties: ["openDirectory"],
    });

    if (result.canceled || result.filePaths.length === 0) {
      return { ok: false, reason: "cancelled" } as const;
    }

    const projectPath = result.filePaths[0];
    const projectId = createProjectId(projectPath);

    patchProjectSessionState({
      projectId,
      activeProjectPath: projectPath,
      currentAgentId: DEFAULT_AGENT_ID,
      currentSessionId: null,
      lastSessionFile: null,
      restoreTargetSessionFile: null,
      runtimeState: "idle",
      appPhase: "runtime-initializing",
      pendingApproval: null,
      lastError: null,
    });

    // 重新打开的项目可能已被归档；解除归档失败（找不到）不影响打开流程。
    await recentProjectsStore.unarchiveProject(projectPath);
    await recentProjectsStore.touchProject({
      projectId,
      projectPath,
      lastOpenedAt: new Date().toISOString(),
    });
    await uiPreferencesStore.setPreferences({ lastProjectId: projectId });

    return { ok: true, projectPath } as const;
  });

  ipcMain.handle(
    IPC_CHANNELS.appGetStatus,
    async () => runtimeRegistry.getActiveEntry()?.adapter.getStatus() ?? getProjectSessionState(),
  );

  function isGetCurrentGitBranchInput(value: unknown): value is GetCurrentGitBranchInput {
    return (
      typeof value === "object" &&
      value !== null &&
      typeof (value as GetCurrentGitBranchInput).projectPath === "string" &&
      (value as GetCurrentGitBranchInput).projectPath.length > 0
    );
  }

  ipcMain.handle(
    IPC_CHANNELS.projectGetGitBranch,
    async (_event, input): Promise<GetCurrentGitBranchResult> => {
      if (!isGetCurrentGitBranchInput(input)) {
        return {
          ok: false,
          reason: "branch-unavailable",
          detail: "Invalid project path",
        };
      }

      return await gitBranchReader.read(input.projectPath);
    },
  );

  function isConfiguredModelRef(value: unknown): value is ConfiguredModelRef {
    return (
      typeof value === "object" &&
      value !== null &&
      typeof (value as ConfiguredModelRef).providerId === "string" &&
      (value as ConfiguredModelRef).providerId.length > 0 &&
      typeof (value as ConfiguredModelRef).modelId === "string" &&
      (value as ConfiguredModelRef).modelId.length > 0
    );
  }

  function isGlobalModelRoutingConfig(value: unknown): value is GlobalModelRoutingConfig {
    return (
      typeof value === "object" &&
      value !== null &&
      typeof (value as GlobalModelRoutingConfig).assignments === "object" &&
      (value as GlobalModelRoutingConfig).assignments !== null
    );
  }

  function isSaveGlobalModelDirectoryInput(
    value: unknown,
  ): value is SaveGlobalModelDirectoryInput {
    if (typeof value !== "object" || value === null) {
      return false;
    }
    const input = value as {
      providers?: unknown;
      activeModelRef?: unknown;
      routing?: unknown;
      mainAgentOrchestrator?: unknown;
      maxParallelSubagents?: unknown;
    };
    return (
      Array.isArray(input.providers) &&
      (isConfiguredModelRef(input.activeModelRef) || input.activeModelRef === null) &&
      isGlobalModelRoutingConfig(input.routing) &&
      typeof input.mainAgentOrchestrator === "boolean" &&
      typeof input.maxParallelSubagents === "number" &&
      Number.isFinite(input.maxParallelSubagents)
    );
  }

  function isSetActiveModelInput(value: unknown): value is { activeModelRef: ConfiguredModelRef } {
    return (
      typeof value === "object" &&
      value !== null &&
      isConfiguredModelRef((value as { activeModelRef?: unknown }).activeModelRef)
    );
  }

  function isSetPlanModelInput(value: unknown): value is { planModelRef: ConfiguredModelRef } {
    return (
      typeof value === "object" &&
      value !== null &&
      isConfiguredModelRef((value as { planModelRef?: unknown }).planModelRef)
    );
  }

  ipcMain.handle(
    IPC_CHANNELS.modelsGetDirectory,
    async () => await providerManager.getGlobalModelDirectory(),
  );

  ipcMain.handle(
    IPC_CHANNELS.modelsSaveDirectory,
    async (_event, input): Promise<GlobalModelDirectoryState | { ok: false; reason: string }> => {
      if (!isSaveGlobalModelDirectoryInput(input)) {
        return { ok: false, reason: "invalid-input" };
      }
      try {
        return await providerManager.saveGlobalModelDirectory(input);
      } catch (error) {
        console.error("[ipc:modelsSaveDirectory]", error);
        return { ok: false, reason: "save-failed" };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.modelsSetActiveModel,
    async (event, handle: RuntimeHandle, input: unknown): Promise<SetActiveModelRefResult> => {
      if (!isSetActiveModelInput(input)) {
        return { ok: false, reason: "invalid-input" };
      }
      try {
        const entry = runtimeRegistry.assertOwned(handle, event.sender.id);
        const result = await entry.adapter.switchActiveModel(input.activeModelRef);
        return {
          ok: true,
          switchedRuntime: result.switched,
          modelOverrides: result.modelOverrides,
        };
      } catch (error) {
        console.error("[ipc:modelsSetActiveModel] switchActiveModel failed:", error);
        return { ok: false, reason: error instanceof Error ? error.message : "switch-failed" };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.modelsSetPlanModel,
    async (event, handle: RuntimeHandle, input: unknown): Promise<SetPlanModelRefResult> => {
      if (!isSetPlanModelInput(input)) {
        return { ok: false, reason: "invalid-input" };
      }
      try {
        const entry = runtimeRegistry.assertOwned(handle, event.sender.id);
        const result = await entry.adapter.switchPlanModel(input.planModelRef);
        return {
          ok: true,
          switchedRuntime: result.switched,
          modelOverrides: result.modelOverrides,
        };
      } catch (error) {
        console.error("[ipc:modelsSetPlanModel] switchPlanModel failed:", error);
        return { ok: false, reason: error instanceof Error ? error.message : "switch-failed" };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.providersListModels,
    async (_event, input: ListProviderModelsInput) =>
      await providerManager.listModels(input),
  );

  function isAuthorizeProviderOAuthInput(
    value: unknown,
  ): value is AuthorizeProviderOAuthInput {
    return (
      typeof value === "object" &&
      value !== null &&
      typeof (value as AuthorizeProviderOAuthInput).provider === "string" &&
      (value as AuthorizeProviderOAuthInput).provider.length > 0
    );
  }

  ipcMain.handle(
    IPC_CHANNELS.providersAuthorizeOAuth,
    async (_event, input: unknown): Promise<AuthorizeProviderOAuthResult> => {
      if (!isAuthorizeProviderOAuthInput(input)) {
        return { ok: false, reason: "invalid-input" };
      }
      if (input.provider !== "openai-codex") {
        return { ok: false, reason: "unsupported-provider" };
      }
      const adapter = getActiveAdapter();
      if (!adapter) {
        return { ok: false, reason: "Runtime not initialized" };
      }
      try {
        return await adapter.authorizeProviderOAuth(input);
      } catch (error) {
        console.error("[ipc:providersAuthorizeOAuth]", error);
        return {
          ok: false,
          reason:
            error instanceof Error ? error.message : "Failed to start authorization",
        };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.imagesGenerate,
    async (_event, input: GenerateImageInput): Promise<GenerateImageResult> => {
      if (!input.prompt || typeof input.prompt !== "string") {
        return { ok: false, reason: "prompt is required" };
      }
      if (!input.providerId) {
        return { ok: false, reason: "providerId is required" };
      }

      const resolved = await providerManager.getResolvedGlobalRuntimeConfig();
      if (!resolved) {
        return { ok: false, reason: "provider-not-configured" };
      }

      const provider = resolved.providers.find((p) => p.id === input.providerId);
      if (!provider) {
        return { ok: false, reason: "provider-not-found" };
      }
      // OAuth 供应商（openai-codex）无 API key，不支持图像生成。
      if (!provider.apiKey) {
        return { ok: false, reason: "api-key-required" };
      }

      try {
        const images = await generateImageWithProvider({
          baseUrl: provider.baseUrl,
          apiKey: provider.apiKey,
          prompt: input.prompt,
          model: input.model,
          cacheDir: getImageCacheDir(),
          referenceImages: input.referenceImages?.map((img) => ({
            data: img.data,
            mimeType: img.mimeType,
          })),
        });
        const adapter = getActiveAdapter();
        if (adapter) {
          void adapter
            .recordImageTurn({
              prompt: input.prompt,
              providerId: input.providerId,
              images: images.map(({ cachedPath, mimeType }) => ({ cachedPath, mimeType })),
            })
            .then((result) => {
              if (!result.ok) {
                console.error("[ipc:imagesGenerate] recordImageTurn failed:", result.reason);
              }
            })
            .catch((error) => {
              console.error("[ipc:imagesGenerate] recordImageTurn failed:", error);
            });
        }
        return { ok: true, images };
      } catch (e) {
        return { ok: false, reason: e instanceof Error ? e.message : String(e) };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.imagesSave,
    async (_event, input: SaveImageInput): Promise<SaveImageResult> => {
      if (!input.cachedPath && !input.b64) {
        return { ok: false, reason: "no-image-source" };
      }

      try {
        const win = getWindows?.()?.[0] ?? undefined;
        const result = await dialog.showSaveDialog(win, {
          title: "保存图片",
          defaultPath: input.suggestedName ?? "codewave-image.png",
          filters: [{ name: "PNG Image", extensions: ["png"] }],
        });
        if (result.canceled) {
          return { ok: false, reason: "cancelled" };
        }

        if (input.cachedPath && existsSync(input.cachedPath)) {
          await fs.promises.copyFile(input.cachedPath, result.filePath!);
        } else {
          await fs.promises.writeFile(
            result.filePath!,
            Buffer.from(input.b64 ?? "", "base64"),
          );
        }
        return { ok: true, savedPath: result.filePath! };
      } catch (e) {
        return { ok: false, reason: e instanceof Error ? e.message : String(e) };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.sessionsListProject,
    async (_event, input: ListProjectSessionsInput): Promise<ListProjectSessionsResult> => {
      try {
        const current = getProjectSessionState();
        const currentSessionFile =
          input.currentSessionFile ??
          current.restoreTargetSessionFile ??
          current.lastSessionFile;
        const sessions = await projectSessionCatalog.listProjectSessions({
          projectPath: input.projectPath,
          currentSessionFile,
        });
        return { ok: true, sessions };
      } catch (error) {
        console.error("[ipc:sessionsListProject]", error);
        return {
          ok: false,
          reason: error instanceof Error ? error.message : "Failed to list project sessions",
        };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.sessionsReadTranscript,
    async (_event, input: ReadSessionTranscriptInput): Promise<ReadSessionTranscriptResult> => {
      try {
        const messages = await projectSessionCatalog.readTranscript(input.sessionFile);
        return { ok: true, messages };
      } catch (error) {
        console.error("[ipc:sessionsReadTranscript]", error);
        return {
          ok: false,
          reason: error instanceof Error ? error.message : "Failed to read session transcript",
        };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.sessionsReadTranscriptEvents,
    async (
      _event,
      input: ReadSessionTranscriptEventsInput,
    ): Promise<ReadSessionTranscriptEventsResult> => {
      try {
        const events = await projectSessionCatalog.readTranscriptEvents(input.sessionFile);
        return { ok: true, events };
      } catch (error) {
        console.error("[ipc:sessionsReadTranscriptEvents]", error);
        return {
          ok: false,
          reason: error instanceof Error ? error.message : "Failed to read transcript events",
        };
      }
    },
  );

  function isRenameSessionInput(value: unknown): value is RenameSessionInput {
    return (
      typeof value === "object" &&
      value !== null &&
      typeof (value as RenameSessionInput).sessionFile === "string" &&
      typeof (value as RenameSessionInput).title === "string"
    );
  }

  ipcMain.handle(
    IPC_CHANNELS.sessionsRename,
    async (_event, input: unknown): Promise<RenameSessionResult> => {
      if (!isRenameSessionInput(input)) {
        return { ok: false, reason: "Invalid input" };
      }
      if (!isAbsolute(input.sessionFile)) {
        return { ok: false, reason: "Invalid session file path" };
      }
      const title = input.title.trim();
      if (!title) {
        return { ok: false, reason: "Session title cannot be empty" };
      }
      try {
        await projectSessionCatalog.renameSession({ sessionFile: input.sessionFile, title });
        sessionTitleCache.delete(input.sessionFile);
        return { ok: true };
      } catch (error) {
        console.error("[ipc:sessionsRename]", error);
        return {
          ok: false,
          reason: error instanceof Error ? error.message : "Failed to rename session",
        };
      }
    },
  );

  function parseInjectSessionInput(
    value: unknown,
  ): { sessionFile: string; focus: string | null; injectedAt: number } | null {
    if (typeof value !== "object" || value === null) {
      return null;
    }
    const input = value as InjectSessionInput;
    if (typeof input.sessionFile !== "string" || !isAbsolute(input.sessionFile)) {
      return null;
    }
    if (
      typeof input.injectedAt !== "number" ||
      !Number.isFinite(input.injectedAt) ||
      input.injectedAt <= 0
    ) {
      return null;
    }
    const focus = typeof input.focus === "string" ? input.focus.trim() : "";
    return {
      sessionFile: input.sessionFile,
      focus: focus.length > 0 ? focus : null,
      injectedAt: input.injectedAt,
    };
  }

  ipcMain.handle(
    IPC_CHANNELS.sessionsInject,
    async (_event, input: unknown): Promise<InjectSessionResult> => {
      const parsed = parseInjectSessionInput(input);
      if (!parsed) {
        return { ok: false, reason: "Invalid input" };
      }
      const adapter = getActiveAdapter();
      if (!adapter?.getStatus().projectId) {
        return { ok: false, reason: "Runtime not initialized" };
      }
      try {
        if (!(await projectSessionCatalog.sessionFileExists(parsed.sessionFile))) {
          return { ok: false, reason: "Session file not found" };
        }

        const [messages, sessionTitle] = await Promise.all([
          projectSessionCatalog.readTranscript(parsed.sessionFile),
          projectSessionCatalog.getSessionTitle(parsed.sessionFile),
        ]);

        // Summarize first; a failed summary must never inject anything.
        const summaryResult = await adapter.summarizeSession({
          messages,
          focus: parsed.focus,
        });
        if (!summaryResult.ok) {
          return { ok: false, reason: summaryResult.reason };
        }

        const injectResult = await adapter.injectContext({
          content: summaryResult.summary,
          source: sessionTitle,
          sessionFile: parsed.sessionFile,
          focus: parsed.focus,
          injectedAt: parsed.injectedAt,
        });
        if (!injectResult.ok) {
          return { ok: false, reason: injectResult.reason };
        }

        return { ok: true, summary: summaryResult.summary, sessionTitle };
      } catch (error) {
        console.error("[ipc:sessionsInject]", error);
        return {
          ok: false,
          reason: error instanceof Error ? error.message : "Failed to inject session",
        };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.readSubagentTranscript,
    async (_event, input: ReadSubagentTranscriptInput): Promise<ReadSubagentTranscriptResult> => {
      try {
        const sessionFile = getProjectSessionState().lastSessionFile;
        if (!sessionFile) {
          return { ok: false, reason: "no active session file" };
        }

        const allEvents = await projectSessionCatalog.readTranscriptEvents(sessionFile);
        const subagentEvents = allEvents.filter((e) => {
          // 父任务关联：优先顶层 envelope.parentToolCallId，回退 lifecycle/progress event 内的 parentToolCallId
          const envParent = e.parentToolCallId
            ?? (e.event.type === 'subagent-lifecycle' || e.event.type === 'subagent-progress' ? e.event.parentToolCallId : undefined);
          if (envParent !== input.parentToolCallId) return false;
          // 子代理身份：优先顶层 envelope.subagentId（原始事件），回退 lifecycle/progress event 内的 subagentId
          const envSubId = e.subagentId
            ?? (e.event.type === 'subagent-lifecycle' || e.event.type === 'subagent-progress' ? e.event.subagentId : undefined);
          return envSubId === input.subagentId;
        });

        return { ok: true, events: subagentEvents };
      } catch (err) {
        return { ok: false, reason: String(err) };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.followUpSubagent,
    async (event, input: FollowUpSubagentInput): Promise<FollowUpSubagentResult> => {
      try {
        const result = await runtimeRegistry
          .assertOwned(input.handle, event.sender.id)
          .adapter.followUpSubagent({
            subagentId: input.subagentId,
            message: input.message,
            parentToolCallId: input.parentToolCallId,
          });
        return result;
      } catch (error) {
        if (error instanceof SessionRuntimeError) {
          return {
            ok: false,
            reason:
              error.code === "not-owner" ? "not-owner"
              : error.code === "stale-generation" ? "stale-generation"
              : "runtime-not-found",
          };
        }
        return { ok: false, reason: error instanceof Error ? error.message : "follow-up-subagent-failed" };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.runtimeInitialize,
    async (
      event,
      input: InitializeRuntimeInput,
    ): Promise<InitializeRuntimeResult> => {
      const projectId = createProjectId(input.projectPath);
      const dedupeKey = `${event.sender.id}:${projectId}:${input.projectPath}`;
      const existing = pendingRuntimeInitialize.get(dedupeKey);
      if (existing) return existing;

      const run = async (): Promise<InitializeRuntimeResult> => {
        const runtimeConfig = await providerManager.getResolvedGlobalRuntimeConfig();
        if (!runtimeConfig) {
          patchProjectSessionState({
            projectId,
            activeProjectPath: input.projectPath,
            appPhase: "provider-not-configured",
            lastError: null,
          });
          return { ok: false, reason: "provider-not-configured" };
        }

        // 只信任显式传入的恢复目标，不回退到全局单例残留——否则切换项目时会
        // 把上一个项目的会话文件恢复到新项目 runtime 上。
        const restoreSessionFile = input.restoreSessionFile ?? null;
        const forceNewSession = input.forceNewSession ?? restoreSessionFile == null;
        patchProjectSessionState({
          projectId,
          activeProjectPath: input.projectPath,
          currentAgentId: DEFAULT_AGENT_ID,
          currentSessionId: null,
          restoreTargetSessionFile: restoreSessionFile ?? null,
          runtimeState: "idle",
          appPhase:
            restoreSessionFile && !forceNewSession
              ? "session-restoring"
              : "runtime-initializing",
          pendingApproval: null,
          lastError: null,
        });

        try {
          const prefs = await uiPreferencesStore.getPreferences();
          const builtinSkillToggles = await getProjectBuiltinSkillToggles(input.projectPath);

          // 跨项目打开：不销毁旧项目 runtime。若无显式恢复或强制新会话，
          // 优先复用该项目的最后活跃 runtime（通过 setActiveHandle 聚焦）。
          if (restoreSessionFile == null && input.forceNewSession !== true) {
            const existingEntry = runtimeRegistry.getProjectActiveEntry(projectId);
            if (existingEntry) {
              runtimeRegistry.setActiveHandle(existingEntry.handle);
              // Reused runtimes keep the policy they booted with; pull them back
              // to the user's current composer preference without blocking open.
              const runtimePolicy = existingEntry.adapter.getStatus().sessionControls?.approvalPolicy;
              if (prefs.composerApprovalPolicy && runtimePolicy !== prefs.composerApprovalPolicy) {
                try {
                  const sessionControls = await existingEntry.adapter.setApprovalPolicy({ policy: prefs.composerApprovalPolicy });
                  patchProjectSessionState({ sessionControls });
                } catch (error) {
                  console.error("[ipc:runtimeInitialize] approval policy sync failed:", error);
                }
              }
              patchProjectSessionState({
                appPhase: "ready",
                runtimeState: "ready",
                lastError: null,
              });
              return {
                ok: true,
                restoreStatus: "fresh",
              };
            }
          }

          // 显式恢复/强制新会话，或该项目无存活 runtime 时，并行创建新 runtime
          await runtimeRegistry.createParallel(
            {
              projectPath: input.projectPath,
              projectId,
              restoreSessionFile,
              forceNewSession,
              ownerWindowId: event.sender.id,
            },
            async (adapter) => {
              await adapter.initializeWithConfig(
                {
                  ...input,
                  projectId,
                  restoreSessionFile,
                  forceNewSession,
                  composerApprovalPolicy: prefs.composerApprovalPolicy,
                  builtinSkillToggles,
                },
                runtimeConfig,
              );
              return {
                runtimeInstanceId: adapter.getRuntimeIdentity().runtimeInstanceId,
              };
            },
          );
          patchProjectSessionState({
            appPhase: "ready",
            runtimeState: "ready",
            lastError: null,
          });
          return {
            ok: true,
            restoreStatus: restoreSessionFile && !forceNewSession ? "restored" : "fresh",
          };
        } catch (error) {
          console.error("[ipc:runtimeInitialize]", error);
          const message = error instanceof Error ? error.message : "Unknown runtime error";
          const restoreFailed = error instanceof SidecarError && error.reason === "restore-failed";
          patchProjectSessionState({
            appPhase: restoreFailed ? "restore-failed" : "runtime-error",
            runtimeState: "error",
            lastError: message,
          });
          return {
            ok: false,
            reason: restoreFailed ? "restore-failed" : "provider-bootstrap-failed",
            detail: message,
          };
        }
      };

      const promise = run().finally(() => {
        pendingRuntimeInitialize.delete(dedupeKey);
      });
      pendingRuntimeInitialize.set(dedupeKey, promise);
      return promise;
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.sessionsRestore,
    async (event, input: RestoreProjectSessionInput): Promise<RestoreProjectSessionResult> => {
      if (!(await projectSessionCatalog.sessionFileExists(input.sessionFile))) {
        return {
          ok: false,
          reason: "missing-session-file",
          detail: `Session file no longer exists: ${input.sessionFile}`,
        };
      }

      let sessionFile: string;
      try {
        sessionFile = await realpath(input.sessionFile);
      } catch {
        return {
          ok: false,
          reason: "missing-session-file",
          detail: `Session file no longer exists: ${input.sessionFile}`,
        };
      }
      const runtimeConfig = await providerManager.getResolvedGlobalRuntimeConfig();
      if (!runtimeConfig) {
        patchProjectSessionState({
          projectId: input.projectId,
          activeProjectPath: input.projectPath,
          restoreTargetSessionFile: sessionFile,
          appPhase: "provider-not-configured",
          lastError: null,
        });
        return { ok: false, reason: "provider-not-configured" };
      }

      patchProjectSessionState({
        projectId: input.projectId,
        activeProjectPath: input.projectPath,
        restoreTargetSessionFile: sessionFile,
        runtimeState: "idle",
        appPhase: "session-restoring",
        pendingApproval: null,
        lastError: null,
      });

      try {
        const prefs = await uiPreferencesStore.getPreferences();
        const builtinSkillToggles = await getProjectBuiltinSkillToggles(input.projectPath);
        await runtimeRegistry.createParallel(
          {
            projectPath: input.projectPath,
            projectId: input.projectId,
            restoreSessionFile: sessionFile,
            ownerWindowId: event.sender.id,
          },
          async (adapter) => {
            await adapter.initializeWithConfig(
              {
                projectId: input.projectId,
                projectPath: input.projectPath,
                restoreSessionFile: sessionFile,
                composerApprovalPolicy: prefs.composerApprovalPolicy,
                builtinSkillToggles,
              },
              runtimeConfig,
            );
            return {
              runtimeInstanceId: adapter.getRuntimeIdentity().runtimeInstanceId,
            };
          },
        );
        patchProjectSessionState({
          appPhase: "ready",
          runtimeState: "ready",
          restoreTargetSessionFile: null,
          lastSessionFile: sessionFile,
          lastError: null,
        });
        return { ok: true, sessionFile };
      } catch (error) {
        console.error("[ipc:sessionsRestore]", error);
        const message = error instanceof Error ? error.message : "Unknown runtime error";
        const restoreFailed =
          (error instanceof SidecarError && error.reason === "restore-failed") ||
          (error instanceof SessionRuntimeError && error.message.includes("Session file"));
        patchProjectSessionState({
          appPhase: restoreFailed ? "restore-failed" : "runtime-error",
          runtimeState: "error",
          lastError: message,
        });
        return {
          ok: false,
          reason:
            error instanceof SessionRuntimeError && error.code === "max-parallel-reached"
              ? "max-parallel-reached"
              : restoreFailed
                ? "restore-failed"
                : "runtime-error",
          detail: message,
        };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.runtimeNewSession,
    async (event): Promise<{ ok: true } | { ok: false; reason: string }> => {
      const current = getProjectSessionState();
      if (!current.activeProjectPath || !current.projectId) {
        return { ok: false, reason: "No active project" };
      }
      const runtimeConfig = await providerManager.getResolvedGlobalRuntimeConfig();
      if (!runtimeConfig) {
        return { ok: false, reason: "provider-not-configured" };
      }

      patchProjectSessionState({
        currentSessionId: null,
        lastSessionFile: null,
        restoreTargetSessionFile: null,
        runtimeState: "idle",
        appPhase: "runtime-initializing",
        pendingApproval: null,
        lastError: null,
      });

      try {
        const prefs = await uiPreferencesStore.getPreferences();
        const builtinSkillToggles = await getProjectBuiltinSkillToggles(current.activeProjectPath);
        await runtimeRegistry.createParallel(
          {
            projectPath: current.activeProjectPath,
            projectId: current.projectId,
            forceNewSession: true,
            ownerWindowId: event.sender.id,
          },
          async (adapter) => {
            await adapter.initializeWithConfig(
              {
                projectId: current.projectId!,
                projectPath: current.activeProjectPath!,
                forceNewSession: true,
                composerApprovalPolicy: prefs.composerApprovalPolicy,
                builtinSkillToggles,
              },
              runtimeConfig,
            );
            return {
              runtimeInstanceId: adapter.getRuntimeIdentity().runtimeInstanceId,
            };
          },
        );
        patchProjectSessionState({
          appPhase: "ready",
          runtimeState: "ready",
          lastError: null,
        });
        return { ok: true };
      } catch (error) {
        console.error("[ipc:runtimeNewSession]", error);
        const message = error instanceof Error ? error.message : "Unknown runtime error";
        patchProjectSessionState({
          appPhase: "runtime-error",
          runtimeState: "error",
          lastError: message,
        });
        return {
          ok: false,
          reason:
            error instanceof SessionRuntimeError && error.code === "max-parallel-reached"
              ? "max-parallel-reached"
              : message,
        };
      }
    },
  );
  ipcMain.handle(
    IPC_CHANNELS.runtimeNewSessionWithMode,
    async (event, input: RuntimeNewSessionInput): Promise<{ ok: true } | { ok: false; reason: string }> => {
      const current = getProjectSessionState();
      if (!current.activeProjectPath || !current.projectId) {
        return { ok: false, reason: "No active project" };
      }

      const runningCount = runtimeRegistry.getRunningCount(current.projectId);
      if (input.workspaceMode === "shared-write" && runningCount > 0) {
        return { ok: false, reason: "A running session exists; use isolated-write or read-only mode" };
      }

      if (!(["shared-write", "isolated-write", "read-only"] as const).includes(input.workspaceMode)) {
        return { ok: false, reason: `Invalid workspace mode: ${input.workspaceMode}` };
      }

      const runtimeConfig = await providerManager.getResolvedGlobalRuntimeConfig();
      if (!runtimeConfig) {
        return { ok: false, reason: "provider-not-configured" };
      }

      patchProjectSessionState({
        currentSessionId: null,
        lastSessionFile: null,
        restoreTargetSessionFile: null,
        runtimeState: "idle",
        appPhase: "runtime-initializing",
        pendingApproval: null,
        lastError: null,
      });

      try {
        const prefs = await uiPreferencesStore.getPreferences();
        const builtinSkillToggles = await getProjectBuiltinSkillToggles(current.activeProjectPath);
        await runtimeRegistry.createParallel(
          {
            projectPath: current.activeProjectPath,
            projectId: current.projectId,
            forceNewSession: true,
            ownerWindowId: event.sender.id,
            workspaceMode: input.workspaceMode,
          },
          async (adapter, effectiveCwd) => {
            await adapter.initializeWithConfig(
              {
                projectId: current.projectId!,
                projectPath: current.activeProjectPath!,
                forceNewSession: true,
                composerApprovalPolicy: prefs.composerApprovalPolicy,
                builtinSkillToggles,
                workspaceMode: input.workspaceMode,
                workspaceCwd: effectiveCwd,
              },
              runtimeConfig,
            );
            return {
              runtimeInstanceId: adapter.getRuntimeIdentity().runtimeInstanceId,
            };
          },
        );
        patchProjectSessionState({
          appPhase: "ready",
          runtimeState: "ready",
          lastError: null,
        });
        return { ok: true };
      } catch (error) {
        console.error("[ipc:runtimeNewSessionWithMode]", error);
        const message = error instanceof Error ? error.message : "Unknown runtime error";
        patchProjectSessionState({
          appPhase: "runtime-error",
          runtimeState: "error",
          lastError: message,
        });
        return {
          ok: false,
          reason:
            error instanceof SessionRuntimeError && error.code === "max-parallel-reached"
              ? "max-parallel-reached"
              : message,
        };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.runtimeFinalize,
    async (event, input: RuntimeFinalizeInput): Promise<RuntimeFinalizeResult> => {
      try {
        const entry = runtimeRegistry.assertOwned(input.handle, event.sender.id);
        if (entry.workspaceMode !== "isolated-write" || !entry.isolationHandle || !entry.taskId) {
          return { ok: false, reason: "Session is not an isolated-write session" };
        }
        return { ok: true, changeState: { state: "finalizing" } };
      } catch (error) {
        return { ok: false, reason: error instanceof Error ? error.message : String(error) };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.isolationListPending,
    async (_event, input: ListPendingIsolationRecordsInput): Promise<ListPendingIsolationRecordsResult> => {
      try {
        const pending = (await new IsolationSessionRecordStore(input.projectPath).loadAll()).filter(
          (record) => record.state === "pending-merge",
        );
        const records = await pruneStaleIsolationRecords(
          new SessionIsolationManager(),
          input.projectPath,
          pending,
        );
        return {
          ok: true,
          records: records
            .map(({ taskId, description, branchName, nestedPatchCount, backend, workspaceMode, createdAt, sessionTitle }) => ({
              taskId,
              description,
              branchName,
              nestedPatchCount,
              backend,
              workspaceMode,
              createdAt,
              sessionTitle: sessionTitle ?? null,
            })),
        };
      } catch (error) {
        return { ok: false, reason: error instanceof Error ? error.message : String(error) };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.isolationMerge,
    async (_event, input: MergeIsolationRecordsInput): Promise<MergeIsolationRecordsResult> => {
      try {
        const recordStore = new IsolationSessionRecordStore(input.projectPath);
        const records = await recordStore.loadAll();
        const selectedRecords = records.filter(
          (record) => record.state === "pending-merge" && input.taskIds.includes(record.taskId),
        );
        if (selectedRecords.length !== input.taskIds.length) {
          return { ok: false, reason: "One or more isolation records were not found", state: "failed" };
        }

        const manager = new SessionIsolationManager();
        const repoRoot = await manager.getRepoRoot(input.projectPath);
        const result = await manager.merge(
          repoRoot,
          selectedRecords.map((record) => ({
            branchName: record.branchName,
            taskId: record.taskId,
            ...(record.description ? { description: record.description } : {}),
          })),
        );
        if (result.ok) {
          await recordStore.removeRecords(input.taskIds);
          return { ok: true, merged: input.taskIds, state: "merged" };
        }

        const staleTaskIds = selectedRecords
          .filter((record) => result.skipped.includes(record.branchName))
          .map((record) => record.taskId);
        const partialTaskIds = selectedRecords
          .filter((record) => result.succeeded.includes(record.branchName))
          .map((record) => record.taskId);
        if (partialTaskIds.length > 0 || staleTaskIds.length > 0) {
          await recordStore.removeRecords([...partialTaskIds, ...staleTaskIds]);
        }
        return {
          ok: false,
          reason: result.detail,
          state: result.state,
          detail: result.detail,
        };
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        return { ok: false, reason, state: "failed", detail: reason };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.runtimeSetActive,
    async (event, handle: RuntimeHandle): Promise<{ ok: true } | { ok: false; reason: string }> => {
      try {
        runtimeRegistry.assertOwned(handle, event.sender.id);
        runtimeRegistry.setActiveHandle(handle);
        return { ok: true };
      } catch (err) {
        if (err instanceof SessionRuntimeError) {
          return { ok: false, reason: err.code };
        }
        return { ok: false, reason: err instanceof Error ? err.message : "unknown" };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.runtimeListStatuses,
    async (): Promise<RuntimeStatusEntry[]> => {
      const raw = runtimeRegistry.listRuntimeStatuses();
      return Promise.all(
        raw.map(async (entry) => {
          let title: string | null = null;
          if (entry.sessionFile) {
            const cached = sessionTitleCache.get(entry.sessionFile);
            if (cached !== undefined && cached !== "") {
              title = cached;
            } else {
              try {
                title = await projectSessionCatalog.getSessionTitle(entry.sessionFile);
              } catch {
                title = null;
              }
              sessionTitleCache.set(entry.sessionFile, title ?? "");
            }
          }
          return {
            ...entry,
            sessionTitle: title,
            workspaceMode: "shared-write",
            isolationMetadata: null,
          };
        }),
      );
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.chatSendMessage,
    async (
      event,
      handle: RuntimeHandle,
      input: SendMessageInput,
    ): Promise<SendMessageResult> => {
      try {
        await runtimeRegistry.assertOwned(handle, event.sender.id).adapter.sendMessage(input);
        return { ok: true };
      } catch (error) {
        console.error("[ipc:chatSendMessage]", error);
        return {
          ok: false,
          reason: error instanceof Error ? error.message : "Unknown runtime error",
        };
      }
    },
  );

  // The paste handler must decide whether to preventDefault before it returns.
  ipcMain.on(IPC_CHANNELS.attachmentsPastePaths, async (event) => {
    let paths: string[] = [];
    try {
      if (process.platform === "darwin" && event.senderFrame === event.sender.mainFrame &&
          BrowserWindow.fromWebContents(event.sender)?.isFocused()) {
        // sendSync blocks the renderer until returnValue is set. Bound native reads.
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          paths = await Promise.race([
            readPastedFilePaths(clipboard),
            new Promise<string[]>((resolve) => {
              timer = setTimeout(() => resolve([]), 500);
            }),
          ]);
        } finally {
          clearTimeout(timer);
        }
      }
    } catch {
      // Unavailable native formats must not break default text paste.
    }
    event.returnValue = paths;
  });

  ipcMain.handle(
    IPC_CHANNELS.attachmentsPick,
    async (
      event,
      input: PickAttachmentsInput,
    ): Promise<PickAttachmentsResult> => {
      const win = BrowserWindow.fromWebContents(event.sender);
      if (!win) return { ok: false, reason: "No active window" };
      return pickAttachments(win, input);
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.attachmentsStat,
    async (_event, input: StatAttachmentsInput): Promise<StatAttachmentsResult> => {
      return statAttachments(input);
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.uiPreferencesGet,
    async (): Promise<
      | {
          ok: true;
          locale: Locale;
          lastView: "chat" | "settings" | "marketplace";
          lastProjectId?: string;
          composerApprovalPolicy?: "approval" | "yolo";
          proxyUrl: string;
        }
      | { ok: false; reason: string }
    > => {
      try {
        const prefs = await uiPreferencesStore.getPreferences();
        return {
          ok: true,
          locale: prefs.locale,
          lastView: prefs.lastView,
          ...(prefs.lastProjectId !== undefined
            ? { lastProjectId: prefs.lastProjectId }
            : {}),
          ...(prefs.composerApprovalPolicy !== undefined
            ? { composerApprovalPolicy: prefs.composerApprovalPolicy }
            : {}),
          proxyUrl: prefs.proxyUrl ?? "",
        };
      } catch (error) {
        console.error("[ipc:uiPreferencesGet]", error);
        return {
          ok: false,
          reason: error instanceof Error ? error.message : "Failed to read UI preferences",
        };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.uiPreferencesSet,
    async (
      _event,
      input: {
        locale?: unknown;
        lastView?: unknown;
        lastProjectId?: unknown;
        composerApprovalPolicy?: unknown;
        proxyUrl?: unknown;
      },
    ): Promise<{ ok: true } | { ok: false; reason: string }> => {
      if (input?.locale !== undefined && !isLocale(input.locale)) {
        return { ok: false, reason: "Unsupported locale" };
      }
      const partial: {
        locale?: Locale;
        lastView?: "chat" | "settings" | "marketplace";
        lastProjectId?: string;
        composerApprovalPolicy?: "approval" | "yolo";
        proxyUrl?: string;
      } = {};
      if (input?.locale !== undefined) {
        partial.locale = input.locale;
      }
      if (
        input?.lastView === "chat" ||
        input?.lastView === "settings" ||
        input?.lastView === "marketplace"
      ) {
        partial.lastView = input.lastView;
      }
      if (typeof input?.lastProjectId === "string") {
        partial.lastProjectId = input.lastProjectId;
      }
      if (
        input?.composerApprovalPolicy === "approval" ||
        input?.composerApprovalPolicy === "yolo"
      ) {
        partial.composerApprovalPolicy = input.composerApprovalPolicy;
      }
      if (input?.proxyUrl !== undefined) {
        if (typeof input.proxyUrl !== "string") {
          return {
            ok: false,
            reason: "Proxy URL must start with http:// or https://",
          };
        }
        const trimmedProxyUrl = input.proxyUrl.trim();
        if (trimmedProxyUrl === "") {
          // 空串 = 显式清除代理,恢复直连。
          partial.proxyUrl = "";
        } else if (/^https?:\/\//i.test(trimmedProxyUrl)) {
          partial.proxyUrl = trimmedProxyUrl;
        } else {
          return {
            ok: false,
            reason: "Proxy URL must start with http:// or https://",
          };
        }
      }
      try {
        await uiPreferencesStore.setPreferences(partial);
        return { ok: true };
      } catch (error) {
        console.error("[ipc:uiPreferencesSet]", error);
        return {
          ok: false,
          reason: error instanceof Error ? error.message : "Failed to write UI preferences",
        };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.externalSkillProvidersGet,
    async (): Promise<
      | { ok: true; toggles: ExternalSkillProviderToggles }
      | { ok: false; reason: string }
    > => {
      try {
        const toggles = await uiPreferencesStore.getExternalSkillProviders();
        return { ok: true, toggles };
      } catch (error) {
        console.error("[ipc:externalSkillProvidersGet]", error);
        return {
          ok: false,
          reason: error instanceof Error ? error.message : "Failed to read skill providers",
        };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.externalSkillProvidersSet,
    async (
      _event,
      input: { toggles?: unknown },
    ): Promise<
      | { ok: true; toggles: ExternalSkillProviderToggles }
      | { ok: false; reason: string }
    > => {
      if (!input || typeof input !== "object" || input === null) {
        return { ok: false, reason: "Invalid payload" };
      }
      const incoming = (input as { toggles?: unknown }).toggles;
      if (incoming !== undefined && (typeof incoming !== "object" || incoming === null || Array.isArray(incoming))) {
        return { ok: false, reason: "Invalid toggles payload" };
      }
      const partial: Partial<ExternalSkillProviderToggles> = {};
      if (incoming && typeof incoming === "object") {
        for (const [key, value] of Object.entries(incoming as Record<string, unknown>)) {
          if (isExternalSkillProviderId(key) && typeof value === "boolean") {
            partial[key as ExternalSkillProviderId] = value;
          }
        }
      }
      if (Object.keys(partial).length === 0) {
        try {
          const toggles = await uiPreferencesStore.getExternalSkillProviders();
          return { ok: true, toggles };
        } catch (error) {
          console.error("[ipc:externalSkillProvidersSet:read]", error);
          return {
            ok: false,
            reason: error instanceof Error ? error.message : "Failed to read skill providers",
          };
        }
      }
      try {
        const toggles = await uiPreferencesStore.setExternalSkillProviders(partial);
        return { ok: true, toggles };
      } catch (error) {
        console.error("[ipc:externalSkillProvidersSet:write]", error);
        return {
          ok: false,
          reason: error instanceof Error ? error.message : "Failed to write skill providers",
        };
      }
    },
  );

  ipcMain.handle(IPC_CHANNELS.appRelaunch, async (): Promise<{ ok: true } | { ok: false; reason: string }> => {
    try {
      app.relaunch();
      app.exit(0);
      return { ok: true };
    } catch (error) {
      console.error("[ipc:appRelaunch]", error);
      return {
        ok: false,
        reason: error instanceof Error ? error.message : "Failed to relaunch app",
      };
    }
  });

  ipcMain.handle(
    IPC_CHANNELS.mcpGetServers,
    async (): Promise<GetMcpServersResult> => {
      try {
        const servers = await codewaveMcpStore.listServers();
        return { ok: true, servers };
      } catch (error) {
        console.error("[ipc:mcpGetServers]", error);
        return {
          ok: false,
          reason: error instanceof Error ? error.message : "Failed to list MCP servers",
        };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.mcpSetServerEnabled,
    async (_event, input: SetMcpServerEnabledInput): Promise<SetMcpServerEnabledResult> => {
      try {
        await codewaveMcpStore.setEnabled(input.serverName, input.enabled);
        return { ok: true };
      } catch (error) {
        console.error("[ipc:mcpSetServerEnabled]", error);
        return {
          ok: false,
          reason: error instanceof Error ? error.message : "Failed to update MCP server",
        };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.mcpGetAuthStates,
    async (_event, input: { serverNames?: unknown }): Promise<GetMcpAuthStatesResult> => {
      const adapter = getActiveAdapter();
      if (!adapter) return { ok: false, reason: "Runtime not initialized" };
      const serverNames = Array.isArray(input?.serverNames)
        ? input.serverNames.filter((n): n is string => typeof n === "string")
        : [];
      try {
        return await adapter.getMcpAuthStates(serverNames);
      } catch (error) {
        console.error("[ipc:mcpGetAuthStates]", error);
        return { ok: false, reason: error instanceof Error ? error.message : "Failed to read MCP auth states" };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.mcpAuthorizeServer,
    async (_event, input: unknown): Promise<AuthorizeMcpServerResult> => {
      const serverName = (input as { serverName?: unknown } | null)?.serverName;
      if (typeof serverName !== "string" || serverName.length === 0) {
        return { ok: false, reason: "Invalid input" };
      }
      const adapter = getActiveAdapter();
      if (!adapter) return { ok: false, reason: "Runtime not initialized" };
      try {
        return await adapter.authorizeMcpServer({ serverName });
      } catch (error) {
        console.error("[ipc:mcpAuthorizeServer]", error);
        return { ok: false, reason: error instanceof Error ? error.message : "Failed to start authorization" };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.shellOpenExternal,
    async (_event, url: string): Promise<void> => {
      const isHttp = url.startsWith("http://") || url.startsWith("https://");
      if (!isHttp) {
        throw new Error(`Rejected non-HTTP URL: ${url}`);
      }
      await shell.openExternal(url);
    },
  );

  ipcMain.handle(IPC_CHANNELS.projectsRecentList, async () =>
    await recentProjectsStore.listRecentProjects(),
  );
  ipcMain.handle(IPC_CHANNELS.projectsListArchived, async () =>
    await recentProjectsStore.listArchivedProjects(),
  );

  ipcMain.handle(
    IPC_CHANNELS.projectsArchive,
    async (_event, projectPath: string) =>
      (await recentProjectsStore.archiveProject(projectPath))
        ? ({ ok: true } as const)
        : ({ ok: false, reason: "not-found" } as const),
  );

  ipcMain.handle(
    IPC_CHANNELS.projectsUnarchive,
    async (_event, projectPath: string) =>
      (await recentProjectsStore.unarchiveProject(projectPath))
        ? ({ ok: true } as const)
        : ({ ok: false, reason: "not-found" } as const),
  );

  ipcMain.handle(
    IPC_CHANNELS.projectOpenRecent,
    async (_event, projectPath: string) => {

      const projectId = createProjectId(projectPath);

      patchProjectSessionState({
        projectId,
        activeProjectPath: projectPath,
        currentAgentId: DEFAULT_AGENT_ID,
        currentSessionId: null,
        lastSessionFile: null,
        restoreTargetSessionFile: null,
        runtimeState: "idle",
        appPhase: "runtime-initializing",
        pendingApproval: null,
        lastError: null,
      });

      await recentProjectsStore.touchProject({
        projectId,
        projectPath,
        lastOpenedAt: new Date().toISOString(),
      });
      await uiPreferencesStore.setPreferences({ lastProjectId: projectId });

      return { ok: true, projectPath } as const;
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.runtimeResolveApproval,
    async (
      event,
      handle: RuntimeHandle,
      input: { requestId: string; decision: ApprovalOptionKind; feedback?: string },
    ) => {
      let entry: RuntimeEntry;
      try {
        entry = runtimeRegistry.assertOwned(handle, event.sender.id);
      } catch (err) {
        if (err instanceof SessionRuntimeError) {
          return {
            ok: false as const,
            reason:
              err.code === "not-owner"
                ? "not-owner"
                : err.code === "stale-generation"
                  ? "stale-generation"
                  : "runtime-not-found",
          };
        }
        throw err;
      }

      const statusPending = entry.adapter.getStatus().pendingApproval;
      if (!statusPending || statusPending.requestId !== input.requestId) {
        return { ok: false as const, reason: "unknown-request" };
      }

      const requestKey = approvalRequestKey(handle, input.requestId);
      const pending = trackedApprovalRequests.get(requestKey);
      if (!pending) {
        return { ok: false as const, reason: "unknown-request" };
      }
      if (pending.handle !== handle) {
        return { ok: false as const, reason: "stale-handle" };
      }
      if (pending.generation !== entry.generation) {
        return { ok: false as const, reason: "stale-generation" };
      }

      console.log("[resolveApproval] received", input);
      if (
        resolvingApprovalRequestIds.has(requestKey) ||
        resolvedApprovalRequestIds.has(requestKey)
      ) {
        console.log("[resolveApproval] already handled");
        clearApprovalOverlay(handle, input.requestId);
        return { ok: true } as const;
      }

      resolvingApprovalRequestIds.add(requestKey);
      const trimmedFeedback = input.feedback?.trim();

      if (input.decision === "allow_always" || input.decision === "reject_always") {
        if (!pending.commandClass || !pending.ruleKey) {
          resolvingApprovalRequestIds.delete(requestKey);
          console.log("[resolveApproval] missing rule metadata");
          return { ok: false, reason: "No permission rule metadata on pending approval" } as const;
        }
        console.log("[resolveApproval] persisting rule");
        await permissionRulesStore.setRule({
          projectId: pending.projectId,
          commandClass: pending.commandClass,
          ruleKey: pending.ruleKey,
          decision: input.decision === "allow_always" ? "allow" : "deny",
          updatedAt: new Date().toISOString(),
        });
      }

      console.log("[resolveApproval] calling adapter.resolveApproval");
      try {
        if (trimmedFeedback) {
          await entry.adapter.resolveApproval(
            input.requestId,
            input.decision,
            trimmedFeedback,
          );
        } else {
          await entry.adapter.resolveApproval(input.requestId, input.decision);
        }
      } catch (error) {
        console.error("[resolveApproval] adapter threw", error);
        if (error instanceof SidecarError && error.reason === "unknown-approval-request") {
          resolvingApprovalRequestIds.delete(requestKey);
          resolvedApprovalRequestIds.add(requestKey);
          trackedApprovalRequests.delete(requestKey);
          clearApprovalOverlay(handle, input.requestId);
          return {
            ok: true,
          } as const;
        }
        resolvingApprovalRequestIds.delete(requestKey);
        return {
          ok: false,
          reason: error instanceof Error ? error.message : String(error),
        } as const;
      }
      console.log("[resolveApproval] adapter resolved");
      resolvingApprovalRequestIds.delete(requestKey);
      resolvedApprovalRequestIds.add(requestKey);
      trackedApprovalRequests.delete(requestKey);
      clearApprovalOverlay(handle, input.requestId);
      return { ok: true } as const;
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.composerGetCatalog,
    async (): Promise<ComposerCatalogResult> => {
      const adapter = runtimeRegistry.getActiveEntry()?.adapter;
      if (!adapter) return { ok: false, reason: "Runtime not initialized" };
      try {
        return await adapter.getComposerCatalog();
      } catch (error) {
        console.error("[ipc:composerGetCatalog]", error);
        return {
          ok: false,
          reason: error instanceof Error ? error.message : "Failed to load composer catalog",
        };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.runtimeSetSessionMode,
    async (
      event,
      handle: RuntimeHandle,
      input: SetSessionModeInput,
    ): Promise<{ ok: true; sessionControls: SessionControlsState } | { ok: false; reason: string }> => {
      try {
        const sessionControls = await runtimeRegistry.assertOwned(handle, event.sender.id).adapter.setSessionMode(input);
        patchProjectSessionState({ sessionControls });
        return { ok: true, sessionControls };
      } catch (error) {
        console.error("[ipc:runtimeSetSessionMode]", error);
        return { ok: false, reason: error instanceof Error ? error.message : String(error) };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.runtimeSetSessionGoal,
    async (
      event,
      handle: RuntimeHandle,
      input: SetSessionGoalInput,
    ): Promise<{ ok: true; sessionControls: SessionControlsState } | { ok: false; reason: string }> => {
      try {
        const sessionControls = await runtimeRegistry.assertOwned(handle, event.sender.id).adapter.setSessionGoal(input);
        patchProjectSessionState({ sessionControls });
        return { ok: true, sessionControls };
      } catch (error) {
        console.error("[ipc:runtimeSetSessionGoal]", error);
        return { ok: false, reason: error instanceof Error ? error.message : String(error) };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.runtimeSetSessionLoop,
    async (
      event,
      handle: RuntimeHandle,
      input: SetSessionLoopInput,
    ): Promise<{ ok: true; sessionControls: SessionControlsState } | { ok: false; reason: string }> => {
      try {
        const sessionControls = await runtimeRegistry.assertOwned(handle, event.sender.id).adapter.setSessionLoop(input);
        patchProjectSessionState({ sessionControls });
        return { ok: true, sessionControls };
      } catch (error) {
        console.error("[ipc:runtimeSetSessionLoop]", error);
        return { ok: false, reason: error instanceof Error ? error.message : String(error) };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.runtimeSetApprovalPolicy,
    async (
      event,
      handle: RuntimeHandle,
      input: SetApprovalPolicyInput,
    ): Promise<{ ok: true; sessionControls: SessionControlsState } | { ok: false; reason: string }> => {
      try {
        const sessionControls = await runtimeRegistry.assertOwned(handle, event.sender.id).adapter.setApprovalPolicy(input);
        await uiPreferencesStore.setPreferences({
          composerApprovalPolicy: sessionControls.approvalPolicy,
        });
        patchProjectSessionState({ sessionControls });
        return { ok: true, sessionControls };
      } catch (error) {
        console.error("[ipc:runtimeSetApprovalPolicy]", error);
        return { ok: false, reason: error instanceof Error ? error.message : String(error) };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.runtimeAbortCurrentTurn,
    async (event, handle: RuntimeHandle): Promise<{ ok: true } | { ok: false; reason: string }> => {
      try {
        await runtimeRegistry.assertOwned(handle, event.sender.id).adapter.abortCurrentTurn();
        return { ok: true };
      } catch (error) {
        console.error("[ipc:runtimeAbortCurrentTurn]", error);
        return { ok: false, reason: error instanceof Error ? error.message : String(error) };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.marketplaceList,
    async (): Promise<ListMarketplacesResult> => {
      return await marketWorkerAdapter.listMarketplaces();
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.marketplaceListPlugins,
    async (): Promise<ListMarketplacePluginsResult> => {
      const projectPath =
        getActiveAdapter()?.getStatus().activeProjectPath ?? getProjectSessionState().activeProjectPath;
      if (!projectPath) {
        return { ok: false, reason: "No project selected" };
      }
      return await marketWorkerAdapter.listMarketplacePlugins(projectPath);
    },
  );

  function isInstallMarketplacePluginInput(value: unknown): value is InstallMarketplacePluginInput {
    return (
      typeof value === "object" &&
      value !== null &&
      typeof (value as InstallMarketplacePluginInput).pluginId === "string" &&
      (value as InstallMarketplacePluginInput).pluginId.length > 0
    );
  }

  ipcMain.handle(
    IPC_CHANNELS.marketplaceInstallPlugin,
    async (_event, input: unknown) => {
      if (!isInstallMarketplacePluginInput(input)) {
        return { ok: false, reason: "Invalid plugin ID" };
      }
      return await marketWorkerAdapter.installMarketplacePlugin(input);
    },
  );

  function isUninstallMarketplacePluginInput(value: unknown): value is UninstallMarketplacePluginInput {
    return (
      typeof value === "object" &&
      value !== null &&
      typeof (value as UninstallMarketplacePluginInput).pluginId === "string" &&
      (value as UninstallMarketplacePluginInput).pluginId.length > 0
    );
  }

  ipcMain.handle(
    IPC_CHANNELS.marketplaceUninstallPlugin,
    async (_event, input: unknown) => {
      if (!isUninstallMarketplacePluginInput(input)) {
        return { ok: false, reason: "Invalid plugin ID" };
      }

      const projectPath =
        getActiveAdapter()?.getStatus().activeProjectPath ??
        getProjectSessionState().activeProjectPath ??
        undefined;

      const uninstallResult = await marketWorkerAdapter.uninstallMarketplacePlugin({
        pluginId: input.pluginId,
        projectPath,
      });

      if (!uninstallResult.ok) {
        return uninstallResult;
      }

      const { mcpServerNames, removedMcpServers } = uninstallResult;

      if (removedMcpServers.length > 0) {
        console.log(
          "[ipc:marketplaceUninstallPlugin] removed MCP servers from persistent config:",
          removedMcpServers,
        );
      }

      // Clean any matching entries from Code Wave's own MCP store.
      for (const serverName of mcpServerNames) {
        try {
          await codewaveMcpStore.removeServer(serverName);
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          console.error(
            `[ipc:marketplaceUninstallPlugin] failed to remove "${serverName}" from codewave mcp.json:`,
            detail,
          );
        }
      }

      // Refresh skill roots so skills contributed by the plugin disappear
      // from the active session.
      const adapter = getActiveAdapter();
      try {
        await adapter?.reloadPlugins();
      } catch (error) {
        console.error("[ipc:marketplaceUninstallPlugin] reloadPlugins failed:", error);
      }

      // If the runtime is active and we removed MCP servers, restart it so
      // the MCP manager is rebuilt without the stale servers.
      const session = getProjectSessionState();
      const activeProjectPath = adapter?.getStatus().activeProjectPath ?? session.activeProjectPath;
      const projectId = session.projectId;
      const runtimeState = adapter?.getStatus().runtimeState;
      const runtimeActive =
        runtimeState === "ready" ||
        runtimeState === "streaming" ||
        runtimeState === "awaiting-approval" ||
        runtimeState === "retrying";

      if (
        mcpServerNames.length > 0 &&
        runtimeActive &&
        activeProjectPath &&
        projectId
      ) {
        const runtimeConfig = await providerManager.getResolvedGlobalRuntimeConfig();
        if (runtimeConfig) {
          try {
            await runtimeRegistry.switchActive(
              {
                projectPath: activeProjectPath,
                projectId,
                forceNewSession: true,
                ownerWindowId: _event.sender.id,
              },
              async (newAdapter) => {
                const prefs = await uiPreferencesStore.getPreferences();
                const builtinSkillToggles = await getProjectBuiltinSkillToggles(activeProjectPath);
                await newAdapter.initializeWithConfig(
                  {
                    projectId,
                    projectPath: activeProjectPath,
                    forceNewSession: true,
                    composerApprovalPolicy: prefs.composerApprovalPolicy,
                    builtinSkillToggles,
                  },
                  runtimeConfig,
                );
                return {
                  runtimeInstanceId: newAdapter.getRuntimeIdentity().runtimeInstanceId,
                };
              },
            );
            patchProjectSessionState({
              appPhase: "ready",
              runtimeState: "ready",
              lastError: null,
            });
          } catch (error) {
            console.error(
              "[ipc:marketplaceUninstallPlugin] runtime restart failed:",
              error,
            );
            const message = error instanceof Error ? error.message : "Unknown runtime error";
            patchProjectSessionState({
              appPhase: "runtime-error",
              runtimeState: "error",
              lastError: message,
            });
          }
        }
      }

      return { ok: true };
    },
  );

  function isSetMarketplacePluginEnabledInput(value: unknown): value is SetMarketplacePluginEnabledInput {
    return (
      typeof value === "object" &&
      value !== null &&
      typeof (value as SetMarketplacePluginEnabledInput).pluginId === "string" &&
      (value as SetMarketplacePluginEnabledInput).pluginId.length > 0 &&
      typeof (value as SetMarketplacePluginEnabledInput).enabled === "boolean"
    );
  }

  ipcMain.handle(
    IPC_CHANNELS.marketplaceSetPluginEnabled,
    async (_event, input: unknown) => {
      if (!isSetMarketplacePluginEnabledInput(input)) {
        return { ok: false, reason: "Invalid input" };
      }
      return await marketWorkerAdapter.setMarketplacePluginEnabled(input);
    },
  );

  function isAuthorizeMarketplacePluginInput(
    value: unknown,
  ): value is AuthorizeMarketplacePluginInput {
    return (
      typeof value === "object" &&
      value !== null &&
      typeof (value as AuthorizeMarketplacePluginInput).pluginId === "string" &&
      (value as AuthorizeMarketplacePluginInput).pluginId.length > 0 &&
      typeof (value as AuthorizeMarketplacePluginInput).serverName === "string" &&
      (value as AuthorizeMarketplacePluginInput).serverName.length > 0
    );
  }

  ipcMain.handle(
    IPC_CHANNELS.marketplaceAuthorizePlugin,
    async (_event, input: unknown) => {
      if (!isAuthorizeMarketplacePluginInput(input)) {
        return { ok: false, reason: "Invalid input" };
      }
      try {
        const projectPath =
          getActiveAdapter()?.getStatus().activeProjectPath ?? getProjectSessionState().activeProjectPath;
        if (!projectPath) {
          return { ok: false, reason: "No project selected" };
        }

        const pluginsResult = await marketWorkerAdapter.listMarketplacePlugins(projectPath);
        if (!pluginsResult.ok) {
          return { ok: false, reason: pluginsResult.reason };
        }

        const plugin = pluginsResult.plugins.find((p) => p.id === input.pluginId);
        if (!plugin?.installed) {
          return { ok: false, reason: "Plugin is not installed" };
        }
        if (!plugin.mcpServers?.includes(input.serverName)) {
          return { ok: false, reason: "Server is not part of the selected plugin" };
        }

        const adapter = getActiveAdapter();
        if (!adapter) {
          return { ok: false, reason: "Runtime not initialized" };
        }
        return await adapter.authorizeMcpServer({ serverName: input.serverName });
      } catch (error) {
        console.error("[ipc:marketplaceAuthorizePlugin]", error);
        return {
          ok: false,
          reason: error instanceof Error ? error.message : "Failed to start authorization",
        };
      }
    },
  );

  function isAddMarketplaceInput(value: unknown): value is AddMarketplaceInput {
    return (
      typeof value === "object" &&
      value !== null &&
      typeof (value as AddMarketplaceInput).source === "string" &&
      (value as AddMarketplaceInput).source.length > 0
    );
  }

  ipcMain.handle(
    IPC_CHANNELS.marketplaceAdd,
    async (_event, input: unknown) => {
      if (!isAddMarketplaceInput(input)) {
        return { ok: false, reason: "Invalid marketplace source" };
      }
      return await marketWorkerAdapter.addMarketplace(input);
    },
  );

  function isRemoveMarketplaceInput(value: unknown): value is RemoveMarketplaceInput {
    return (
      typeof value === "object" &&
      value !== null &&
      typeof (value as RemoveMarketplaceInput).name === "string" &&
      (value as RemoveMarketplaceInput).name.length > 0
    );
  }

  ipcMain.handle(
    IPC_CHANNELS.marketplaceRemove,
    async (_event, input: unknown) => {
      if (!isRemoveMarketplaceInput(input)) {
        return { ok: false, reason: "Invalid marketplace name" };
      }
      return await marketWorkerAdapter.removeMarketplace(input);
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.marketplaceRefresh,
    async (): Promise<RefreshMarketplacesResult> => {
      return await marketWorkerAdapter.refreshMarketplaces();
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.runtimeReloadPlugins,
    async (
      event,
      handle: RuntimeHandle,
    ): Promise<{ ok: true } | { ok: false; reason: string }> => {
      try {
        return await runtimeRegistry.assertOwned(handle, event.sender.id).adapter.reloadPlugins();
      } catch (error) {
        console.error("[ipc:runtimeReloadPlugins]", error);
        return {
          ok: false,
          reason: error instanceof Error ? error.message : "Failed to reload plugins",
        };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.contextCompressionGetConfig,
    async (_event, projectPath: string): Promise<ContextCompressionConfig> => {
      try {
        return await runtimeConfigStore.getContextCompressionConfig(projectPath);
      } catch (error) {
        console.error("[ipc:contextCompressionGetConfig]", error);
        return { autoThreshold: 0.8 };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.contextCompressionSetConfig,
    async (
      _event,
      projectPath: string,
      config: ContextCompressionConfig,
    ): Promise<{ ok: true } | { ok: false; reason: string }> => {
      try {
        await runtimeConfigStore.setContextCompressionConfig(projectPath, config);
        const adapter = getActiveAdapter();
        if (adapter) {
          const pushResult = await adapter.updateContextCompressionConfig(config);
          if (!pushResult.ok && pushResult.reason !== "Runtime not initialized") {
            return pushResult;
          }
        }
        return { ok: true };
      } catch (error) {
        console.error("[ipc:contextCompressionSetConfig]", error);
        return {
          ok: false,
          reason:
            error instanceof Error ? error.message : "Failed to save config",
        };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.projectMemoryGetConfig,
    async (_event, projectPath: string): Promise<ProjectMemoryConfig> => {
      try {
        return await runtimeConfigStore.getProjectMemoryConfig(projectPath);
      } catch (error) {
        console.error("[ipc:projectMemoryGetConfig]", error);
        return { enabled: true };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.projectMemorySetConfig,
    async (
      _event,
      projectPath: string,
      config: ProjectMemoryConfig,
    ): Promise<{ ok: true } | { ok: false; reason: string }> => {
      try {
        await runtimeConfigStore.setProjectMemoryConfig(projectPath, config);
        return { ok: true };
      } catch (error) {
        console.error("[ipc:projectMemorySetConfig]", error);
        return {
          ok: false,
          reason:
            error instanceof Error ? error.message : "Failed to save config",
        };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.contextCompressionCompress,
    async (event, handle: RuntimeHandle): Promise<{ ok: true } | { ok: false; reason: string }> => {
      try {
        const result = await runtimeRegistry.assertOwned(handle, event.sender.id).adapter.compressContext();
        return result;
      } catch (error) {
        if (error instanceof SessionRuntimeError) {
          return {
            ok: false,
            reason:
              error.code === "not-owner" ? "not-owner"
              : error.code === "stale-generation" ? "stale-generation"
              : "runtime-not-found",
          };
        }
        return { ok: false, reason: error instanceof Error ? error.message : "compress-failed" };
      }
    },
  );

  ipcMain.handle(IPC_CHANNELS.builtinSkillTogglesGet, async (_event, projectPath: string) => {
    try {
      const config = await runtimeConfigStore.getGlobalConfig();
      const encoded = encodeProjectPath(projectPath);
      return { ok: true, toggles: config.builtinSkillToggles?.[encoded] ?? {} };
    } catch (error) {
      return {
        ok: false,
        reason: error instanceof Error ? error.message : "Failed to read toggles",
      };
    }
  });

  ipcMain.handle(
    IPC_CHANNELS.builtinSkillTogglesSet,
    async (_event, projectPath: string, input) => {
      if (!input || typeof input.toggles !== "object" || Array.isArray(input.toggles)) {
        return { ok: false, reason: "Missing or invalid toggles" };
      }

      try {
        const config = await runtimeConfigStore.getGlobalConfig();
        const encoded = encodeProjectPath(projectPath);
        const allToggles = { ...(config.builtinSkillToggles ?? {}) };
        const current = allToggles[encoded] ?? {};
        const merged: Record<string, boolean> = { ...current };

        for (const [key, value] of Object.entries(input.toggles)) {
          if (typeof value === "boolean") {
            merged[key] = value;
          }
        }

        const cleaned = Object.fromEntries(
          Object.entries(merged).filter(([, value]) => value === true),
        );

        allToggles[encoded] = cleaned;
        await runtimeConfigStore.saveGlobalConfig({
          ...config,
          builtinSkillToggles: allToggles,
        });

        return { ok: true, toggles: cleaned };
      } catch (error) {
        return {
          ok: false,
          reason: error instanceof Error ? error.message : "Failed to write toggles",
        };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.projectListFiles,
    async (_event, input): Promise<
      | { ok: true; files: string[] }
      | { ok: false; reason: string }
    > => {
      if (!input || typeof input.projectPath !== "string" || input.projectPath.trim().length === 0) {
        return { ok: false, reason: "Invalid project path" };
      }
      try {
        const files = await listProjectFiles(input.projectPath);
        return { ok: true, files };
      } catch (error) {
        return {
          ok: false,
          reason: error instanceof Error ? error.message : "Failed to list project files",
        };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.projectShowFileInFinder,
    async (_event, input): Promise<ShowProjectFileInFinderResult> => {
      if (
        !input ||
        typeof input.projectPath !== "string" ||
        input.projectPath.trim().length === 0 ||
        typeof input.filePath !== "string" ||
        input.filePath.trim().length === 0
      ) {
        return { ok: false, reason: "invalid-path", detail: "Missing or empty project path or file path" };
      }
      try {
        const result = await resolveProjectFilePath(input.projectPath, input.filePath);
        if (!result.ok) {
          return result;
        }
        shell.showItemInFolder(result.absolutePath);
        return { ok: true };
      } catch (error) {
        return {
          ok: false,
          reason: "permission-or-read-failure",
          detail: error instanceof Error ? error.message : String(error),
        };
      }
    },
  );

  ipcMain.handle(
    IPC_CHANNELS.projectInjectFile,
    async (_event, input): Promise<InjectProjectFileResult> => {
      if (
        !input ||
        typeof input.projectPath !== "string" ||
        input.projectPath.trim().length === 0 ||
        typeof input.filePath !== "string" ||
        input.filePath.trim().length === 0
      ) {
        return { ok: false, reason: "invalid-path", detail: "Missing or empty project path or file path" };
      }
      try {
        const adapter = getActiveAdapter();
        const current = getProjectSessionState();
        if (!adapter?.getStatus().projectId || !current.activeProjectPath) {
          return { ok: false, reason: "Runtime not initialized", detail: "No active runtime or project" };
        }
        if (resolve(input.projectPath) !== resolve(current.activeProjectPath)) {
          return { ok: false, reason: "project-mismatch", detail: "Project path does not match the active project" };
        }
        const readResult = await projectTextFileReader.read({
          projectPath: input.projectPath,
          filePath: input.filePath,
        });
        if (!readResult.ok) {
          return readResult;
        }
        const injectResult = await adapter.injectContext({
          content: readResult.content,
          source: input.filePath,
          sessionFile: current.lastSessionFile ?? "",
          focus: null,
          injectedAt: Date.now(),
        });
        if (!injectResult.ok) {
          return { ok: false, reason: injectResult.reason };
        }
        return { ok: true };
      } catch (error) {
        return {
          ok: false,
          reason: error instanceof Error ? error.message : "Failed to inject project file",
          detail: error instanceof Error ? error.message : String(error),
        };
      }
    },
  );

  registerProjectInspectorIpc({
    ipcMain,
    projectGitDiffReader,
    projectTextFileReader,
  });
}

function broadcastRuntimeEvent(
  windows: BrowserWindow[],
  event: RuntimeEventEnvelope,
): void {
  for (const window of windows) {
    window.webContents.send(IPC_CHANNELS.runtimeEvent, event);
  }
}
