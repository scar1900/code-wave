import { create } from "zustand";
import type { ChatMessage } from "@shared/types/chat";
import {
  createEmptySessionModelOverrides,
  type ConfiguredModelRef,
  type SessionModelOverrides,
  type ThinkingLevel,
} from "@shared/types/provider";
import {
  DEFAULT_AGENT_ID,
  type AppPhase,
  type ApprovalRequest,
  type FollowUpSubagentResult,
  type GetCurrentGitBranchResult,
  type ImageContent,
  type InjectedSession,
  type RecentProjectRecord,
  type RuntimeEvent,
  type RuntimeGeneration,
  type RuntimeHandle,
  type RuntimeState,
  type RuntimeStatusEntry,
  type RuntimeStatusSnapshot,
  type SessionListItem,
  type SlashCatalogItem,
  type RoleAgentCatalogItem,
  type SessionControlsState,
} from "@shared/contracts/ipc";
import type { TimelineItem, MessageTimelineItem, SubagentTimelineItem } from "./conversation-timeline";
import {
  createInitialTimeline,
  deriveMessages,
  reduceTimeline,
  type ReduceOptions,
} from "./runtime-event-reducer";
import {
  addInjectedSession as addInjectedSessionToPanel,
  advanceEnvironmentPanelState,
  applyGitBranchResult,
  createInitialEnvironmentPanelState,
  isSessionInjected as isSessionInjectedInPanel,
  reduceEnvironmentPanelState,
  removeInjectedSession as removeInjectedSessionFromPanel,
  setTodoRoundExpanded,
  startGitBranchLoad,
  updateInjectedSession as updateInjectedSessionInPanel,
  type EnvironmentPanelState,
  type InjectedSessionPatch,
} from "@renderer/features/environment/environment-panel-state";
import { createInitialComposerDraft, type ComposerDraft } from "./composer-state";
import { getAppPhaseForRuntimeState } from "@shared/contracts/runtime-state";

export const MAX_PARALLEL_RUNNING_SESSIONS = 3;

export function isSessionRunning(s: {
  runtimeState: RuntimeState;
  appPhase: AppPhase;
}): boolean {
  return (
    s.runtimeState === "streaming" ||
    s.runtimeState === "retrying" ||
    s.runtimeState === "awaiting-approval" ||
    s.appPhase === "streaming" ||
    s.appPhase === "retrying" ||
    s.appPhase === "awaiting-approval"
  );
}

export function canStartNewRunning(
  sessions: Array<{ runtimeState: RuntimeState; appPhase: AppPhase }>,
): boolean {
  return (
    sessions.filter(isSessionRunning).length <
    MAX_PARALLEL_RUNNING_SESSIONS
  );
}

export type PromptKey = "inspect" | "nextStep" | "reviewBranch";

export type QueuedMessage = {
  images?: ImageContent[];
  id: string;
  text: string;
  createdAt: number;
};

export type ChatSessionState = {
  handle: RuntimeHandle;
  generation: RuntimeGeneration;
  projectId: string | null;
  projectPath: string | null;
  currentAgentId: string;
  currentSessionId: string | null;
  runtimeState: RuntimeState;
  appPhase: AppPhase;
  lastError: string | null;
  pendingApproval: ApprovalRequest | null;
  restoreTargetSessionFile: string | null;
  timeline: TimelineItem[];
  messages: ChatMessage[];
  selectedThinkingLevel: ThinkingLevel;
  imageGenerationEnabled: boolean;
  imageAutoReferenceEnabled: boolean;
  activeSubagentId: string | null;
  environmentPanel: EnvironmentPanelState;
  composerDraft: ComposerDraft;
  queuedMessages: QueuedMessage[];
  sessionControls: SessionControlsState;
  planAwaitingApproval: boolean;
  retryAttempt: number | null;
  retryMaxAttempts: number | null;
  isCompressing: boolean;
  contextUsage: {
    usedTokens: number;
    totalTokens: number;
    compressing: boolean;
  };
  restoringSessionFile: string | null;
  restoreSessionError: string | null;
  pendingRestoredSessionOpen: boolean;
  isWaitingForWriteLock: boolean;
  modelOverrides: SessionModelOverrides;
};

export type ChatStoreState = {
  projectId: string | null;
  projectPath: string | null;
  currentAgentId: string;
  currentSessionId: string | null;
  runtimeState: RuntimeState;
  appPhase: AppPhase;
  lastError: string | null;
  pendingApproval: ApprovalRequest | null;
  recentProjects: RecentProjectRecord[];
  restoreTargetSessionFile: string | null;
  activeModelLabel: string | null;
  modelDirectoryConfigured: boolean;
  suggestedPromptKeys: PromptKey[];
  timeline: TimelineItem[];
  messages: ChatMessage[];
  selectedThinkingLevel: ThinkingLevel;
  imageGenerationEnabled: boolean;
  imageAutoReferenceEnabled: boolean;
  sessionList: SessionListItem[];
  sessionListExpanded: boolean;
  sessionListLoading: boolean;
  sessionListError: string | null;
  restoringSessionFile: string | null;
  restoreSessionError: string | null;
  activeSubagentId: string | null;
  pendingRestoredSessionOpen: boolean;
  environmentPanel: EnvironmentPanelState;
  composerDraft: ComposerDraft;
  composerCatalog: {
    slashCommands: SlashCatalogItem[];
    roleAgents: RoleAgentCatalogItem[];
    loading: boolean;
    error: string | null;
  };
  queuedMessages: QueuedMessage[];
  enqueueMessage: (text: string, images?: ImageContent[]) => void;
  dequeueMessage: (id: string) => void;
  updateQueuedMessage: (id: string, text: string) => void;
  clearQueuedMessages: () => void;
  modelOverrides: SessionModelOverrides;
  sessionControls: SessionControlsState;
  planAwaitingApproval: boolean;
  retryAttempt: number | null;
  isCompressing: boolean;
  retryMaxAttempts: number | null;
  runtimeStatuses: Record<RuntimeHandle, RuntimeStatusEntry>;
  setGitBranchLoading: () => void;
  setGitBranchResult: (result: GetCurrentGitBranchResult, now?: number) => void;
  expireEnvironmentPanelState: (now?: number) => void;
  setTodoRoundExpanded: (expanded: boolean) => void;
  setProjectId: (projectId: string | null) => void;
  setProjectPath: (projectPath: string | null) => void;
  setCurrentAgentId: (currentAgentId: string) => void;
  setCurrentSessionId: (sessionId: string | null) => void;
  setRuntimeState: (runtimeState: RuntimeState) => void;
  setAppPhase: (appPhase: AppPhase) => void;
  setLastError: (lastError: string | null) => void;
  setPendingApproval: (pendingApproval: ApprovalRequest | null) => void;
  setRecentProjects: (recentProjects: RecentProjectRecord[]) => void;
  setRestoreTargetSessionFile: (path: string | null) => void;
  setModelDirectoryStatus: (input: {
    modelDirectoryConfigured: boolean;
    activeModelLabel: string | null;
  }) => void;
  appendUserMessage: (text: string) => void;
  applyRuntimeEvent: (event: RuntimeEvent, options?: ReduceOptions) => void;
  setSelectedThinkingLevel: (level: ThinkingLevel) => void;
  setImageGenerationEnabled: (enabled: boolean) => void;
  setImageAutoReferenceEnabled: (enabled: boolean) => void;
  appendImageMessage: (
    images: { b64: string; mimeType: string; cachedPath: string }[],
  ) => void;
  beginProjectSwitch: (projectId: string | null, projectPath: string) => void;
  beginNewSessionTransition: () => void;
  resetMessages: () => void;
  setSessionList: (sessions: SessionListItem[]) => void;
  setSessionListExpanded: (expanded: boolean) => void;
  setSessionListLoading: (loading: boolean) => void;
  setSessionListError: (error: string | null) => void;
  beginSessionRestore: (sessionFile: string) => RuntimeHandle | null;
  completeSessionRestore: (handle?: RuntimeHandle | null) => void;
  failSessionRestore: (error: string, handle?: RuntimeHandle | null) => void;
  setComposerDraft: (draft: ComposerDraft) => void;
  setComposerCatalog: (input: {
    slashCommands: SlashCatalogItem[];
    roleAgents: RoleAgentCatalogItem[];
  }) => void;
  setComposerCatalogLoading: (loading: boolean) => void;
  setComposerCatalogError: (error: string | null) => void;
  setSessionControls: (state: SessionControlsState) => void;
  setSessionModelOverride: (
    mode: "build" | "plan",
    ref: ConfiguredModelRef | null,
  ) => void;
  setSessionModelOverrides: (overrides: SessionModelOverrides) => void;
  setPlanAwaitingApproval: (value: boolean) => void;
  contextUsage: { usedTokens: number; totalTokens: number; compressing: boolean };
  setContextUsage: (contextUsage: { usedTokens: number; totalTokens: number; compressing: boolean }) => void;
  modelDirectoryVersion: number;
  incrementModelDirectoryVersion: () => void;
  openSubagentModal: (subagentId: string) => void;
  closeSubagentModal: () => void;
  setSubagentTimeline: (subagentId: string, timeline: TimelineItem[]) => void;
  followUpSubagent: (
    subagentId: string,
    message: string,
    parentToolCallId?: string,
  ) => Promise<FollowUpSubagentResult>;
  addInjectedSession: (session: InjectedSession) => void;
  updateInjectedSession: (id: string, patch: InjectedSessionPatch) => void;
  removeInjectedSession: (id: string) => void;
  isSessionInjected: (sessionFile: string) => boolean;
  startSessionInjection: (input: {
    sessionFile: string;
    sessionTitle: string;
    focus: string | null;
  }) => Promise<void>;
  retryInjectedSession: (id: string) => Promise<void>;
  sessionsById: Record<RuntimeHandle, ChatSessionState>;
  activeSessionHandle: RuntimeHandle | null;
  /**
   * Any transition that clears the top-level projection records its old handle
   * here so the next setActiveSession cannot overwrite that snapshot. The
   * marker is consumed by setActiveSession or cleared by a failed transition.
   */
  sessionTransitionFromHandle: RuntimeHandle | null;
  registerSession: (
    handle: RuntimeHandle,
    seed?: Partial<ChatSessionState>,
  ) => void;
  setActiveSession: (handle: RuntimeHandle, runtimeStatus?: RuntimeStatusEntry | RuntimeStatusSnapshot) => void;
  removeSession: (handle: RuntimeHandle) => void;
  /**
   * 把当前顶层状态（projectId, runtimeState, timeline 等）回写到
   * sessionsById[activeSessionHandle]，使后续 setActiveSession 切回来时
   * 能恢复正确状态。
   */
  syncActiveSessionState: () => void;
  setRuntimeStatuses: (entries: RuntimeStatusEntry[]) => void;
  applyRuntimeEventToSession: (
    handle: RuntimeHandle,
    event: RuntimeEvent,
    options?: ReduceOptions,
  ) => void;
};


type ActiveSessionProjection = Omit<ChatSessionState, "handle" | "generation">;


function userMessageItem(text: string): MessageTimelineItem {
  return {
    kind: "message",
    id: `user-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    role: "user",
    text,
    isStreaming: false,
    createdAt: Date.now(),
  };
}


export const useChatStore = create<ChatStoreState>((set, get) => {
  const createDefaultSession = (
    handle: RuntimeHandle,
    seed?: Partial<ChatSessionState>,
  ): ChatSessionState => ({
    handle,
    generation: 0,
    projectId: null,
    projectPath: null,
    currentAgentId: DEFAULT_AGENT_ID,
    currentSessionId: null,
    runtimeState: "idle",
    appPhase: "project-unselected",
    lastError: null,
    pendingApproval: null,
    restoreTargetSessionFile: null,
    timeline: createInitialTimeline(),
    messages: [],
    selectedThinkingLevel: "medium",
    imageGenerationEnabled: false,
    imageAutoReferenceEnabled: true,
    activeSubagentId: null,
    environmentPanel: createInitialEnvironmentPanelState(),
    composerDraft: createInitialComposerDraft(),
    queuedMessages: [],
    sessionControls: {
      primaryMode: "build",
      goal: { enabled: false, objective: null },
      loop: { enabled: false, prompt: null, limitLabel: null },
      approvalPolicy: "approval",
      activePlanFilePath: null,
    },
    planAwaitingApproval: false,
    retryAttempt: null,
    retryMaxAttempts: null,
    isCompressing: false,
    contextUsage: { usedTokens: 0, totalTokens: 0, compressing: false },
    restoringSessionFile: null,
    restoreSessionError: null,
    pendingRestoredSessionOpen: false,
    isWaitingForWriteLock: false,
    modelOverrides: createEmptySessionModelOverrides(),
    ...seed,
  });

  const updateActiveSession = (
    updater: (state: ChatStoreState) => Partial<ActiveSessionProjection>,
  ) => {
    set((state) => updater(state));
  };

  const snapshotSessionFromProjection = (
    session: ChatSessionState,
    state: ChatStoreState,
  ): ChatSessionState => ({
    ...session,
    projectId: state.projectId,
    projectPath: state.projectPath,
    currentAgentId: state.currentAgentId,
    currentSessionId: state.currentSessionId,
    runtimeState: state.runtimeState,
    appPhase: state.appPhase,
    lastError: state.lastError,
    pendingApproval: state.pendingApproval,
    restoreTargetSessionFile: state.restoreTargetSessionFile,
    timeline: state.timeline,
    messages: state.messages,
    selectedThinkingLevel: state.selectedThinkingLevel,
    imageGenerationEnabled: state.imageGenerationEnabled,
    imageAutoReferenceEnabled: state.imageAutoReferenceEnabled,
    activeSubagentId: state.activeSubagentId,
    environmentPanel: state.environmentPanel,
    composerDraft: state.composerDraft,
    queuedMessages: state.queuedMessages,
    sessionControls: state.sessionControls,
    planAwaitingApproval: state.planAwaitingApproval,
    retryAttempt: state.retryAttempt,
    retryMaxAttempts: state.retryMaxAttempts,
    isCompressing: state.isCompressing,
    contextUsage: state.contextUsage,
    restoringSessionFile: state.restoringSessionFile,
    restoreSessionError: state.restoreSessionError,
    pendingRestoredSessionOpen: state.pendingRestoredSessionOpen,
    modelOverrides: state.modelOverrides,
  });

  const runSessionInjection = async (
    id: string,
    request: { sessionFile: string; focus: string | null; injectedAt: number },
  ): Promise<void> => {
    const applyResult = (patch: InjectedSessionPatch): void => {
      // Late-return guard: a session switch/reset clears injectedSessions, so
      // a stale id must never write its result into the new session.
      if (!get().environmentPanel.injectedSessions.some((item) => item.id === id)) {
        return;
      }
      updateActiveSession((state) => ({
        environmentPanel: updateInjectedSessionInPanel(
          state.environmentPanel,
          id,
          patch,
        ),
      }));
    };
    try {
      const result = await window.codeWave.injectSession({
        sessionFile: request.sessionFile,
        focus: request.focus,
        injectedAt: request.injectedAt,
      });
      if (result.ok) {
        applyResult({
          status: "injected",
          summary: result.summary,
          sessionTitle: result.sessionTitle,
        });
      } else {
        applyResult({ status: "error", error: result.reason });
      }
    } catch (error) {
      applyResult({
        status: "error",
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };

  return {
  projectId: null,
  projectPath: null,
  currentAgentId: DEFAULT_AGENT_ID,
  currentSessionId: null,
  runtimeState: "idle",
  appPhase: "project-unselected",
  lastError: null,
  pendingApproval: null,
  recentProjects: [],
  restoreTargetSessionFile: null,
  activeModelLabel: null,
  modelDirectoryConfigured: false,
  suggestedPromptKeys: ["inspect", "nextStep", "reviewBranch"],
  timeline: createInitialTimeline(),
  messages: [],
  selectedThinkingLevel: "medium",
  imageGenerationEnabled: false,
  imageAutoReferenceEnabled: true,
  sessionList: [],
  sessionListExpanded: false,
  sessionListLoading: false,
  sessionListError: null,
  restoringSessionFile: null,
  restoreSessionError: null,
  activeSubagentId: null,
  pendingRestoredSessionOpen: false,
  environmentPanel: createInitialEnvironmentPanelState(),
  composerDraft: createInitialComposerDraft(),
  composerCatalog: { slashCommands: [], roleAgents: [], loading: false, error: null },
  sessionControls: {
    primaryMode: "build",
    goal: { enabled: false, objective: null },
    loop: { enabled: false, prompt: null, limitLabel: null },
    approvalPolicy: "approval",
    activePlanFilePath: null,
  },
  modelOverrides: createEmptySessionModelOverrides(),
  planAwaitingApproval: false,
  retryAttempt: null,
  isCompressing: false,
  retryMaxAttempts: null,
  sessionTransitionFromHandle: null,
  contextUsage: { usedTokens: 0, totalTokens: 0, compressing: false },
  modelDirectoryVersion: 0,
  queuedMessages: [],
  sessionsById: {},
  activeSessionHandle: null,
  runtimeStatuses: {},
  registerSession: (handle, seed) => {
    const session = createDefaultSession(handle, seed);
    set((state) => ({
      sessionsById: { ...state.sessionsById, [handle]: session },
    }));
  },
  setActiveSession: (handle, runtimeStatus) => {
    set((state) => {
      const oldHandle = state.activeSessionHandle;

      // 1. 保存当前顶层状态到旧 session（handle+generation 保留旧值）。
      // 若 beginNewSessionTransition 已经做了快照（顶层已被清空），跳过此步
      // 避免用空顶层覆盖 sessionsById[oldHandle]。
      const skipOldSave = oldHandle === state.sessionTransitionFromHandle;
      const sessionsById = { ...state.sessionsById };
      if (oldHandle && !skipOldSave) {
        const oldSession = sessionsById[oldHandle];
        if (oldSession) {
          sessionsById[oldHandle] = snapshotSessionFromProjection(oldSession, state);
        }
      }

      // 2. 准备目标 session。存在 runtimeStatus 时用快照校准关键字段
      // （projectId/currentSessionId/runtimeState/appPhase），但保留
      // timeline/messages/draft/queue 等会话内容。
      let newSession = sessionsById[handle];
      if (!newSession) {
        if (!runtimeStatus) {
          return { ...state, activeSessionHandle: handle, sessionsById };
        }
        newSession = createDefaultSession(handle, {
          modelOverrides:
            runtimeStatus.modelOverrides ?? createEmptySessionModelOverrides(),
        });
        sessionsById[handle] = newSession;
      }

      if (runtimeStatus) {
        newSession = {
          ...newSession,
          projectId: runtimeStatus.projectId ?? null,
          currentSessionId: runtimeStatus.sessionId ?? null,
          runtimeState: runtimeStatus.runtimeState,
          appPhase: runtimeStatus.appPhase,
          modelOverrides:
            runtimeStatus.modelOverrides ?? createEmptySessionModelOverrides(),
        };
        sessionsById[handle] = newSession;
      }

      // 3. 从新 session 投影到顶层。
      return {
        sessionsById,
        activeSessionHandle: handle,
        sessionTransitionFromHandle: null,
        projectId: newSession.projectId,
        // projectPath is global (shared across all sessions of the same project)
        // — do NOT project it from session state. The mount Promise sets it
        // from getAppStatus, and the ProjectRail uses it for branch / model loading.
        currentAgentId: newSession.currentAgentId,
        currentSessionId: newSession.currentSessionId,
        runtimeState: newSession.runtimeState,
        appPhase: newSession.appPhase,
        lastError: newSession.lastError,
        pendingApproval: newSession.pendingApproval,
        restoreTargetSessionFile: newSession.restoreTargetSessionFile,
        timeline: newSession.timeline,
        messages: newSession.messages,
        selectedThinkingLevel: newSession.selectedThinkingLevel,
        imageGenerationEnabled: newSession.imageGenerationEnabled,
        imageAutoReferenceEnabled: newSession.imageAutoReferenceEnabled,
        activeSubagentId: newSession.activeSubagentId,
        environmentPanel: newSession.environmentPanel,
        composerDraft: newSession.composerDraft,
        queuedMessages: newSession.queuedMessages,
        sessionControls: newSession.sessionControls,
        planAwaitingApproval: newSession.planAwaitingApproval,
        retryAttempt: newSession.retryAttempt,
        retryMaxAttempts: newSession.retryMaxAttempts,
        isCompressing: newSession.isCompressing,
        contextUsage: newSession.contextUsage,
        restoringSessionFile: newSession.restoringSessionFile,
        restoreSessionError: newSession.restoreSessionError,
        pendingRestoredSessionOpen: newSession.pendingRestoredSessionOpen,
        modelOverrides: newSession.modelOverrides,
      };
    });
  },
  removeSession: (handle) => {
    set((state) => {
      const sessionsById = { ...state.sessionsById };
      delete sessionsById[handle];
      return {
        sessionsById,
        activeSessionHandle:
          state.activeSessionHandle === handle ? null : state.activeSessionHandle,
      };
    });
  },
  syncActiveSessionState: () => {
    set((state) => {
      const handle = state.activeSessionHandle;
      if (!handle) return {};
      // Guard against overwriting old session snapshot during beginNewSessionTransition.
      // When the user starts a new session and a new runtime's bootstrap events arrive
      // before activeHandleChanged, the cleared top-level state must not overwrite the
      // old session's saved snapshot in sessionsById.
      if (handle === state.sessionTransitionFromHandle) return {};
      const session = state.sessionsById[handle];
      if (!session) return {};
      return {
        sessionsById: {
          ...state.sessionsById,
          [handle]: snapshotSessionFromProjection(session, state),
        },
      };
    });
  },
  applyRuntimeEventToSession: (handle, event, options) => {
    set((state) => {
      const session = state.sessionsById[handle];
      if (!session) {
        return {};
      }
      if (event.type === "write-lock-requested") {
        const updated: ChatSessionState = { ...session, isWaitingForWriteLock: true };
        return {
          sessionsById: { ...state.sessionsById, [handle]: updated },
        };
      }
      if (event.type === "write-lock-released") {
        const updated: ChatSessionState = { ...session, isWaitingForWriteLock: false };
        return {
          sessionsById: { ...state.sessionsById, [handle]: updated },
        };
      }
      const timeline = reduceTimeline(session.timeline, event, options ?? {});
      const messages = deriveMessages(timeline);
      // Mirror the active-session patch (ChatPage via getRuntimeEventStatePatch)
      // on the per-session stored state. Without this, a freshly registered
      // session (e.g. created by startNewSession → createParallel) keeps the
      // default appPhase="project-unselected"/runtimeState="idle" even after
      // its bootstrap session-opened/status:ready events arrive; once it
      // becomes active, setActiveSession projects those stale defaults back
      // to top-level and the UI shows "未选择项目". Only status and
      // session-opened are handled here — approval-requested relies on the
      // global approval-request-tracker, which must only be touched once per
      // event (handled at the active-session layer in ChatPage).
      let statePatch: Partial<ChatSessionState> = {};
      if (event.type === "status") {
        statePatch = {
          runtimeState: event.runtimeState,
          appPhase: getAppPhaseForRuntimeState(event.runtimeState),
          lastError: event.runtimeState === "error" ? event.detail ?? null : null,
          pendingApproval:
            event.runtimeState === "awaiting-approval" ? session.pendingApproval : null,
        };
      } else if (event.type === "session-opened") {
        statePatch = {
          currentSessionId: event.sessionId,
          modelOverrides:
            event.modelOverrides ?? createEmptySessionModelOverrides(),
        };
      }
      const updated: ChatSessionState = {
        ...session,
        ...statePatch,
        timeline,
        messages,
      };
      return {
        sessionsById: { ...state.sessionsById, [handle]: updated },
      };
    });
  },
  setRuntimeStatuses: (entries) =>
    set({
      runtimeStatuses: Object.fromEntries(
        entries.map((entry) => [entry.handle, entry]),
      ),
    }),
  enqueueMessage: (text, images) =>
    updateActiveSession((state) => ({
      queuedMessages: [
        ...state.queuedMessages,
        {
          id: `queue-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
          text,
          ...(images?.length ? { images } : {}),
          createdAt: Date.now(),
        },
      ],
    })),
  dequeueMessage: (id) =>
    updateActiveSession((state) => ({
      queuedMessages: state.queuedMessages.filter((m) => m.id !== id),
    })),
  updateQueuedMessage: (id, text) =>
    updateActiveSession((state) => ({
      queuedMessages: state.queuedMessages.map((m) =>
        m.id === id ? { ...m, text } : m,
      ),
    })),
  clearQueuedMessages: () => updateActiveSession(() => ({ queuedMessages: [] })),
  setGitBranchLoading: () =>
    updateActiveSession((state) => ({
      environmentPanel: startGitBranchLoad(state.environmentPanel),
    })),
  setGitBranchResult: (result, now = Date.now()) =>
    updateActiveSession((state) => ({
      environmentPanel: applyGitBranchResult(state.environmentPanel, result, now),
    })),
  expireEnvironmentPanelState: (now = Date.now()) =>
    updateActiveSession((state) => ({
      environmentPanel: advanceEnvironmentPanelState(state.environmentPanel, now),
    })),
  setTodoRoundExpanded: (expanded) =>
    updateActiveSession((state) => ({
      environmentPanel: setTodoRoundExpanded(state.environmentPanel, expanded),
    })),
  setProjectId: (projectId) => updateActiveSession(() => ({ projectId })),
  setProjectPath: (projectPath) => updateActiveSession(() => ({ projectPath })),
  setCurrentAgentId: (currentAgentId) =>
    updateActiveSession(() => ({ currentAgentId })),
  setCurrentSessionId: (currentSessionId) =>
    updateActiveSession(() => ({ currentSessionId })),
  setRuntimeState: (runtimeState) => updateActiveSession(() => ({ runtimeState })),
  setAppPhase: (appPhase) => updateActiveSession(() => ({ appPhase })),
  setLastError: (lastError) => updateActiveSession(() => ({ lastError })),
  setPendingApproval: (pendingApproval) =>
    updateActiveSession(() => ({ pendingApproval })),
  setRecentProjects: (recentProjects) => set({ recentProjects }),
  setRestoreTargetSessionFile: (restoreTargetSessionFile) =>
    updateActiveSession(() => ({ restoreTargetSessionFile })),
  setModelDirectoryStatus: ({ modelDirectoryConfigured, activeModelLabel }) =>
    set({ modelDirectoryConfigured, activeModelLabel }),
  appendUserMessage: (text) =>
    updateActiveSession((state) => {
      const timeline = [...state.timeline, userMessageItem(text)];
      return { timeline, messages: deriveMessages(timeline) };
    }),
  applyRuntimeEvent: (event, options) =>
    set((state) => {
      const timeline = reduceTimeline(state.timeline, event, options ?? {});
      return {
        timeline,
        messages: deriveMessages(timeline),
        environmentPanel: reduceEnvironmentPanelState(state.environmentPanel, event, {
          now: Date.now(),
        }),
      };
    }),
  setSelectedThinkingLevel: (selectedThinkingLevel) =>
    updateActiveSession(() => ({ selectedThinkingLevel })),
  setImageGenerationEnabled: (imageGenerationEnabled) =>
    updateActiveSession(() => ({ imageGenerationEnabled })),
  setImageAutoReferenceEnabled: (imageAutoReferenceEnabled) =>
    updateActiveSession(() => ({ imageAutoReferenceEnabled })),
  appendImageMessage: (images) =>
    set((state) => ({
      timeline: [
        ...state.timeline,
        ...images.map((img, i) => ({
          kind: "image" as const,
          id: "img-" + Date.now() + "-" + i + "-" + Math.random().toString(36).slice(2, 6),
          role: "assistant" as const,
          b64: img.b64,
          mimeType: img.mimeType,
          cachedPath: img.cachedPath,
          isStreaming: false,
        })),
      ],
    })),
  beginProjectSwitch: (projectId, projectPath) =>
    set((state) => {
      const oldHandle = state.activeSessionHandle;
      const sessionsById = { ...state.sessionsById };
      if (oldHandle && sessionsById[oldHandle]) {
        sessionsById[oldHandle] = snapshotSessionFromProjection(
          sessionsById[oldHandle],
          state,
        );
      }

      return {
        projectId,
        projectPath,
        currentAgentId: DEFAULT_AGENT_ID,
        currentSessionId: null,
        runtimeState: "idle",
        appPhase: "runtime-initializing",
        lastError: null,
        pendingApproval: null,
        restoreTargetSessionFile: null,
        restoringSessionFile: null,
        restoreSessionError: null,
        pendingRestoredSessionOpen: false,
        timeline: createInitialTimeline(),
        messages: [],
        queuedMessages: [],
        composerDraft: createInitialComposerDraft(),
        environmentPanel: {
          ...createInitialEnvironmentPanelState(),
          branch: state.environmentPanel.branch,
        },
        sessionControls: {
          ...state.sessionControls,
          activePlanFilePath: null,
        },
        planAwaitingApproval: false,
        isCompressing: false,
        contextUsage: { usedTokens: 0, totalTokens: 0, compressing: false },
        modelOverrides: createEmptySessionModelOverrides(),
        sessionsById,
        activeSessionHandle: null,
        sessionTransitionFromHandle: null,
        sessionList: [],
        sessionListLoading: true,
        sessionListError: null,
      };
    }),
  beginNewSessionTransition: () =>
    set((state) => {
      const oldHandle = state.activeSessionHandle;
      const sessionsById = { ...state.sessionsById };
      // 快照：在清空顶层前把当前状态写入旧 session，防止后续 setActiveSession
      // 用空顶层覆盖 sessionsById[oldHandle]。
      if (oldHandle && sessionsById[oldHandle]) {
        sessionsById[oldHandle] = snapshotSessionFromProjection(
          sessionsById[oldHandle],
          state,
        );
      }
      const sessionPatch = {
        currentAgentId: DEFAULT_AGENT_ID,
        currentSessionId: null,
        runtimeState: "idle",
        appPhase: "runtime-initializing",
        lastError: null,
        pendingApproval: null,
        restoreTargetSessionFile: null,
        restoringSessionFile: null,
        pendingRestoredSessionOpen: false,
        restoreSessionError: null,
        planAwaitingApproval: false,
        isCompressing: false,
        sessionControls: { ...state.sessionControls, activePlanFilePath: null },
        contextUsage: { usedTokens: 0, totalTokens: 0, compressing: false },
        modelOverrides: createEmptySessionModelOverrides(),
        timeline: createInitialTimeline(),
        messages: [],
        queuedMessages: [],
        composerDraft: createInitialComposerDraft(),
        environmentPanel: {
          ...createInitialEnvironmentPanelState(),
          branch: state.environmentPanel.branch,
        },
      } satisfies Partial<ActiveSessionProjection>;
      return {
        ...sessionPatch,
        sessionsById,
        sessionTransitionFromHandle: oldHandle,
        sessionList: state.sessionList.map((s) => ({ ...s, isCurrent: false })),
      };
    }),
  resetMessages: () =>
    updateActiveSession((state) => ({
      timeline: createInitialTimeline(),
      messages: [],
      queuedMessages: [],
      isCompressing: false,
      contextUsage: { usedTokens: 0, totalTokens: 0, compressing: false },
      composerDraft: createInitialComposerDraft(),
      environmentPanel: {
        ...createInitialEnvironmentPanelState(),
        branch: state.environmentPanel.branch,
      },
    })),
  setSessionList: (sessionList) =>
    set({ sessionList, sessionListLoading: false, sessionListError: null }),
  setSessionListExpanded: (sessionListExpanded) => set({ sessionListExpanded }),
  setSessionListLoading: (sessionListLoading) => set({ sessionListLoading }),
  setSessionListError: (sessionListError) =>
    set({ sessionListError, sessionListLoading: false }),
  beginSessionRestore: (restoringSessionFile) => {
    const handle = get().activeSessionHandle;
    set((state) => {
      const sessionsById = { ...state.sessionsById };
      if (handle && sessionsById[handle]) {
        sessionsById[handle] = snapshotSessionFromProjection(
          sessionsById[handle],
          state,
        );
      }
      return {
        currentSessionId: null,
        runtimeState: "idle",
        appPhase: "session-restoring",
        lastError: null,
        pendingApproval: null,
        restoreTargetSessionFile: restoringSessionFile,
        restoringSessionFile,
        restoreSessionError: null,
        pendingRestoredSessionOpen: true,
        planAwaitingApproval: false,
        isCompressing: false,
        contextUsage: { usedTokens: 0, totalTokens: 0, compressing: false },
        timeline: createInitialTimeline(),
        messages: [],
        composerDraft: createInitialComposerDraft(),
        environmentPanel: {
          ...createInitialEnvironmentPanelState(),
          branch: state.environmentPanel.branch,
        },
        sessionsById,
        sessionTransitionFromHandle: handle,
      };
    });
    return handle;
  },
  completeSessionRestore: (handle) =>
    set((state) => {
      const targetHandle = handle ?? state.activeSessionHandle;
      const patch = {
        runtimeState: "ready" as const,
        appPhase: "ready" as const,
        restoringSessionFile: null,
        restoreSessionError: null,
        restoreTargetSessionFile: null,
        isCompressing: false,
        contextUsage: { usedTokens: 0, totalTokens: 0, compressing: false },
      };
      const session = targetHandle ? state.sessionsById[targetHandle] : undefined;
      const sessionsById =
        targetHandle && session
          ? {
              ...state.sessionsById,
              [targetHandle]: { ...session, ...patch },
            }
          : null;
      return {
        ...(sessionsById ? { sessionsById } : {}),
        ...(state.activeSessionHandle === targetHandle ? patch : {}),
        ...(state.sessionTransitionFromHandle === targetHandle
          ? { sessionTransitionFromHandle: null }
          : {}),
      };
    }),
  failSessionRestore: (restoreSessionError, handle) =>
    set((state) => {
      const targetHandle = handle ?? state.activeSessionHandle;
      const patch = {
        runtimeState: "error" as const,
        appPhase: "restore-failed" as const,
        restoringSessionFile: null,
        pendingRestoredSessionOpen: false,
        restoreSessionError,
        lastError: restoreSessionError,
      };
      const session = targetHandle ? state.sessionsById[targetHandle] : undefined;
      const sessionsById =
        targetHandle && session
          ? {
              ...state.sessionsById,
              [targetHandle]: { ...session, ...patch },
            }
          : null;
      return {
        ...(sessionsById ? { sessionsById } : {}),
        ...(state.activeSessionHandle === targetHandle ? patch : {}),
        ...(state.sessionTransitionFromHandle === targetHandle
          ? { sessionTransitionFromHandle: null }
          : {}),
      };
    }),
  setComposerDraft: (composerDraft) =>
    updateActiveSession(() => ({ composerDraft })),
  setComposerCatalog: ({ slashCommands, roleAgents }) =>
    set({ composerCatalog: { slashCommands, roleAgents, loading: false, error: null } }),
  setComposerCatalogLoading: (loading) =>
    set((state) => ({ composerCatalog: { ...state.composerCatalog, loading } })),
  setComposerCatalogError: (error) =>
    set((state) => ({
      composerCatalog: { ...state.composerCatalog, error, loading: false },
    })),
  setSessionControls: (sessionControls) =>
    updateActiveSession((state) => {
      const leftPlanMode =
        state.sessionControls.primaryMode === "plan" &&
        sessionControls.primaryMode !== "plan";
      return {
        sessionControls,
        planAwaitingApproval: leftPlanMode ? false : state.planAwaitingApproval,
      };
    }),
  setPlanAwaitingApproval: (planAwaitingApproval) =>
    updateActiveSession(() => ({ planAwaitingApproval })),
  setSessionModelOverride: (mode, ref) => {
    const handle = get().activeSessionHandle;
    if (!handle) return;
    const currentSession = get().sessionsById[handle];
    if (!currentSession) return;
    const updated: SessionModelOverrides = {
      ...currentSession.modelOverrides,
      [mode]: ref,
    };
    // Update sessionsById and the top-level projection of the active session.
    set((state) => ({
      sessionsById: {
        ...state.sessionsById,
        [handle]: {
          ...currentSession,
          modelOverrides: updated,
        },
      },
      modelOverrides: updated,
    }));
  },
  setSessionModelOverrides: (overrides) => {
    const handle = get().activeSessionHandle;
    if (!handle) return;
    set((state) => {
      const session = state.sessionsById[handle];
      if (!session) return state;
      return {
        sessionsById: {
          ...state.sessionsById,
          [handle]: { ...session, modelOverrides: overrides },
        },
        modelOverrides: overrides,
      };
    });
  },
  setContextUsage: (contextUsage) =>
    updateActiveSession(() => ({
      contextUsage,
      isCompressing: contextUsage.compressing,
    })),
  incrementModelDirectoryVersion: () =>
    set((s) => ({ modelDirectoryVersion: s.modelDirectoryVersion + 1 })),
  openSubagentModal: (activeSubagentId) =>
    updateActiveSession(() => ({ activeSubagentId })),
  closeSubagentModal: () =>
    updateActiveSession(() => ({ activeSubagentId: null })),
  setSubagentTimeline: (subagentId, subagentTimeline) =>
    updateActiveSession((state) => ({
      timeline: state.timeline.map((item) =>
        item.kind === "subagent" &&
        (item.subagentId === subagentId ||
          (item.subagentId === undefined && item.toolCallId === subagentId))
          ? { ...item, timeline: subagentTimeline }
          : item,
      ),
    })),
  followUpSubagent: async (subagentId, message, parentToolCallId) => {
    const handle = get().activeSessionHandle;
    if (!handle) return { ok: false, reason: "no-active-session" };
    const key = parentToolCallId ?? subagentId;
    // 快照乐观更新前的卡片状态，失败时整体还原（status/progress/嵌套 timeline）。
    const prevItem = get().timeline.find(
      (item): item is SubagentTimelineItem =>
        item.kind === "subagent" &&
        (item.subagentId === subagentId ||
          (item.subagentId === undefined && item.toolCallId === key)),
    );
    const prevCard = prevItem
      ? {
          status: prevItem.status,
          progress: prevItem.progress,
          timeline: prevItem.timeline,
        }
      : null;
    // 乐观更新：立即显示用户消息 + running 态（与 Composer 本地事件注入同一机制）。
    get().applyRuntimeEvent({
      type: "subagent-follow-up",
      subagentId,
      message,
      ...(parentToolCallId ? { parentToolCallId } : {}),
    });
    let result: FollowUpSubagentResult;
    try {
      result = await window.codeWave.followUpSubagent({
        handle,
        subagentId,
        message,
        ...(parentToolCallId ? { parentToolCallId } : {}),
      });
    } catch (error) {
      result = {
        ok: false,
        reason: error instanceof Error ? error.message : String(error),
      };
    }
    if (!result.ok && prevCard) {
      // 失败：撤销乐观更新，还原卡片原状（SDK 事件不会回流，必须本地还原）。
      set((state) => ({
        timeline: state.timeline.map((item) =>
          item.kind === "subagent" &&
          (item.subagentId === subagentId ||
            (item.subagentId === undefined && item.toolCallId === key))
            ? {
                ...item,
                status: prevCard.status,
                progress: prevCard.progress,
                timeline: prevCard.timeline,
              }
            : item,
        ),
      }));
    }
    return result;
  },
  addInjectedSession: (session) =>
    updateActiveSession((state) => ({
      environmentPanel: addInjectedSessionToPanel(state.environmentPanel, session),
    })),
  updateInjectedSession: (id, patch) =>
    updateActiveSession((state) => ({
      environmentPanel: updateInjectedSessionInPanel(
        state.environmentPanel,
        id,
        patch,
      ),
    })),
  removeInjectedSession: (id) =>
    updateActiveSession((state) => ({
      environmentPanel: removeInjectedSessionFromPanel(state.environmentPanel, id),
    })),
  isSessionInjected: (sessionFile) =>
    isSessionInjectedInPanel(get().environmentPanel, sessionFile),
  startSessionInjection: async (input) => {
    if (isSessionInjectedInPanel(get().environmentPanel, input.sessionFile)) {
      return;
    }
    const id = crypto.randomUUID();
    const injectedAt = Date.now();
    updateActiveSession((state) => ({
      environmentPanel: addInjectedSessionToPanel(state.environmentPanel, {
        id,
        sessionFile: input.sessionFile,
        sessionTitle: input.sessionTitle,
        focus: input.focus,
        summary: "",
        injectedAt,
        status: "injecting",
      }),
    }));
    await runSessionInjection(id, {
      sessionFile: input.sessionFile,
      focus: input.focus,
      injectedAt,
    });
  },
  retryInjectedSession: async (id) => {
    const existing = get().environmentPanel.injectedSessions.find(
      (item) => item.id === id,
    );
    if (!existing || existing.status !== "error") {
      return;
    }
    updateActiveSession((state) => ({
      environmentPanel: updateInjectedSessionInPanel(state.environmentPanel, id, {
        status: "injecting",
      }),
    }));
    await runSessionInjection(id, {
      sessionFile: existing.sessionFile,
      focus: existing.focus,
      injectedAt: existing.injectedAt,
    });
  },
  };
});

export function useActiveChatSession(): ChatSessionState | null {
  return useChatStore((s) =>
    s.activeSessionHandle
      ? s.sessionsById[s.activeSessionHandle] ?? null
      : null,
  );
}
