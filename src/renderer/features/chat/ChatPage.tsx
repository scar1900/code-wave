import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useT } from "@renderer/i18n/useT";
import { useInspectorController } from "@renderer/features/inspector/use-inspector-controller";
import { RightInspector } from "@renderer/features/inspector/RightInspector";
import { useInspectorStore } from "@renderer/features/inspector/inspector-store";
import { useEnvironmentPanelController } from "@renderer/features/environment/use-environment-panel-controller";
import { EnvironmentPanel } from "@renderer/features/environment/EnvironmentPanel";
import { MarketplacePage } from "@renderer/features/marketplace/MarketplacePage";
import { ProjectRail } from "@renderer/features/navigation/ProjectRail";
import { SidebarToggleButton } from "@renderer/features/navigation/SidebarToggleButton";
import {
  readConversationMinWidth,
  useSessionColumnLayout,
} from "@renderer/features/navigation/session-column-layout";
import { OpenProjectButton } from "@renderer/features/project/OpenProjectButton";
import { useReopenProject } from "@renderer/features/project/use-reopen-project";
import { SettingsPage } from "@renderer/features/settings/SettingsPage";
import { StatusBar } from "@renderer/features/status/StatusBar";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";
import { useChatStore } from "./chat-store";
import { Composer } from "./components/Composer";
import { MessageList } from "./components/MessageList";
import { ToolApprovalSheet } from "./components/ToolApprovalSheet";
import { PlanApprovalSheet } from "./components/PlanApprovalSheet";
import { BlockedStatePanel } from "./components/BlockedStatePanel";
import { SubagentModal } from "./components/SubagentModal";
import { QueuedInputArea } from "./components/QueuedInputArea";
import { getRuntimeEventStatePatch } from "./runtime-event-state";
import { refreshComposerCatalog, applyActiveModelThinkingLevel } from "./refresh-composer-catalog";
import { createEmptySessionModelOverrides } from "@shared/types/provider";
import { resolveProviderDisplayName } from "@renderer/features/settings/models-form";
import { createSendMessageInput } from "./send-message";
export function ChatPage() {
  useEnvironmentPanelController();
  const t = useT();

  const view = useUiPreferencesStore((s) => s.view);
  const timeline = useChatStore((s) => s.timeline);
  const projectPath = useChatStore((s) => s.projectPath);
  const isNewSession = timeline.length === 0;
  const activeTitle = useChatStore((s) =>
    s.sessionList.find((session) => session.sessionId === s.currentSessionId)?.title,
  );
  const reopenProject = useReopenProject();
  useInspectorController(projectPath);
  const isOpen = useInspectorStore((s) => s.isOpen);
  const toggleInspector = useInspectorStore((s) => s.toggleInspector);
  const leftOpen = useSessionColumnLayout((s) => s.leftOpen);
  const leftRenderedWidth = useSessionColumnLayout((s) => s.leftRenderedWidth);
  const toggleLeft = useSessionColumnLayout((s) => s.toggleLeft);
  const [isSwitching, setIsSwitching] = useState(false);

  useEffect(() => {
    const reclamp = () => {
      useSessionColumnLayout.getState().reclampRight(window.innerWidth);
    };
    reclamp();
    window.addEventListener("resize", reclamp);
    return () => window.removeEventListener("resize", reclamp);
  }, [leftOpen, leftRenderedWidth]);

  useLayoutEffect(() => {
    const layout = useSessionColumnLayout.getState();
    if (layout.rightResizing) return;
    const measured = readConversationMinWidth();
    if (measured == null) return;
    layout.setConversationMinWidth(measured);
    layout.reclampRight(window.innerWidth);
  }, [leftOpen, leftRenderedWidth, isOpen]);

  useEffect(() => {
    if (isOpen) {
      document.body.classList.add("three-col");
    } else {
      document.body.classList.remove("three-col");
    }
  }, [isOpen]);
  const sessionListFirstLoad = useRef(true);
  const sessionListLoadingRef = useRef(false);

  async function loadProjectSessions(projectPathValue: string | null, projectIdValue: string | null) {
    if (!projectPathValue || !projectIdValue) return;
    sessionListLoadingRef.current = true;
    try {
      const store = useChatStore.getState();
      if (sessionListFirstLoad.current) {
        store.setSessionListLoading(true);
      }
      const { restoreTargetSessionFile } = store;
      const result = await window.codeWave.listProjectSessions({
        projectPath: projectPathValue,
        projectId: projectIdValue,
        currentSessionFile: restoreTargetSessionFile,
      });
      if (result.ok) {
        useChatStore.getState().setSessionList(result.sessions);
        sessionListFirstLoad.current = false;
      } else {
        useChatStore.getState().setSessionListError(result.reason);
      }
    } finally {
      sessionListLoadingRef.current = false;
    }
  }


  useEffect(() => {
    return window.codeWave.subscribeActiveHandleChanged((payload) => {
      const store = useChatStore.getState();
      setIsSwitching(false);
      if (payload.handle) {
        // Prefer the status sent with the broadcast (immediate), fall back to
        // the polled runtimeStatuses (may be stale or absent during bootstrap).
        const status = payload.status ?? store.runtimeStatuses[payload.handle];
        if (!store.sessionsById[payload.handle]) {
          store.registerSession(
            payload.handle,
            status ? { modelOverrides: status.modelOverrides } : undefined,
          );
        }
        useChatStore.getState().setActiveSession(payload.handle, status);
        // A reused runtime may report a policy that differs from the user's
        // current composer preference; push the preference back to the runtime.
        // Only the broadcast snapshot carries approvalPolicy (runtimeStatuses does not).
        const desiredPolicy = useUiPreferencesStore.getState().composerApprovalPolicy;
        const broadcastPolicy = payload.status?.approvalPolicy;
        if (broadcastPolicy && broadcastPolicy !== desiredPolicy) {
          void window.codeWave.setApprovalPolicy(payload.handle, { policy: desiredPolicy }).then((result) => {
            if (result.ok) {
              useChatStore.getState().setSessionControls(result.sessionControls);
            }
          });
        }
        // 时序修复：activeSessionHandle 此刻才注册完成；此前 projectPath
        // effect 里的 applyActiveModelThinkingLevel 会因无句柄早退。
        void applyActiveModelThinkingLevel();
      }
    });
  }, []);

  useEffect(() => {
    void Promise.all([
      window.codeWave.getAppStatus(),
      window.codeWave.getRecentProjects(),
      window.codeWave.getUiPreferences(),
    ]).then(async ([status, recentProjects, uiPrefs]) => {
      const store = useChatStore.getState();
      store.setProjectId(status.projectId);
      store.setProjectPath(status.activeProjectPath);
      store.setCurrentAgentId(status.currentAgentId);
      store.setCurrentSessionId(status.currentSessionId);
      store.setRuntimeState(status.runtimeState);
      store.setAppPhase(status.appPhase);
      store.setPendingApproval(status.pendingApproval);
      store.setLastError(status.lastError);
      store.setRestoreTargetSessionFile(status.restoreTargetSessionFile);
      store.setRecentProjects(recentProjects);
      store.setSessionControls(status.sessionControls);
      // The active session's model overrides come from the main process at
      // mount (persisted across restarts); apply them to the projection.
      useChatStore.setState({
        modelOverrides:
          status.modelOverrides ?? createEmptySessionModelOverrides(),
      });

      void loadProjectSessions(status.activeProjectPath, status.projectId);

      const hydratedLastProjectId = uiPrefs.ok ? uiPrefs.lastProjectId : undefined;

      if (uiPrefs.ok) {
        useUiPreferencesStore.getState().hydrate({
          locale: uiPrefs.locale,
          lastView: uiPrefs.lastView,
          lastProjectId: hydratedLastProjectId,
          composerApprovalPolicy: uiPrefs.composerApprovalPolicy,
        });
      } else {
        useUiPreferencesStore.getState().hydrate({
          locale: useUiPreferencesStore.getState().locale,
          lastView: "chat",
          lastProjectId: undefined,
        });
      }

      // Replay session transcript when an active session exists (initial load,
      // same-session restore, or sidecar reconnect). This ensures the timeline
      // reflects the actual SDK session state, not just the empty Zustand initial
      // state — fixing the "lost history" bug after LLM/network errors.
      if (status.lastSessionFile) {
        try {
          const transcriptResult = await window.codeWave.readSessionTranscriptEvents({
            sessionFile: status.lastSessionFile,
          });
          if (transcriptResult.ok) {
            const replayStore = useChatStore.getState();
            for (const envelope of transcriptResult.events) {
              replayStore.applyRuntimeEvent(envelope.event, {
                currentSessionId: null,
                isRestoring: true,
                now: envelope.at,
              });
            }
            // Set currentSessionId from the transcript so the same-session guard
            // works on the first sendPrompt after app restart with an active session.
            const sessionOpened = transcriptResult.events.find(
              (e) => e.event.type === "session-opened",
            );
            if (sessionOpened && sessionOpened.event.type === "session-opened") {
              replayStore.setCurrentSessionId(sessionOpened.event.sessionId);
            }
          }
        } catch {
          // Replay is best-effort; silent failure is acceptable.
        }
      }

      if (
        hydratedLastProjectId &&
        !status.activeProjectPath &&
        recentProjects.some((p) => p.projectId === hydratedLastProjectId)
      ) {
        const target = recentProjects.find((p) => p.projectId === hydratedLastProjectId);
        if (target) {
          void reopenProject(target.projectPath, target.projectId);
        }
      }
    });

    return window.codeWave.subscribeRuntimeEvents((envelope) => {
      const store = useChatStore.getState();
      let session = store.sessionsById[envelope.handle];
      if (session && envelope.generation !== session.generation) {
        return;
      }
      if (!session) {
        store.registerSession(envelope.handle, {
          generation: envelope.generation,
          projectId: envelope.projectId,
        });
        session = useChatStore.getState().sessionsById[envelope.handle];
        // During initial bootstrap, or while a new runtime is bootstrapping for
        // the selected project, allow the first matching event to establish the
        // active handle. Events from another project must remain background-only.
        const current = useChatStore.getState();
        if (
          !current.activeSessionHandle &&
          (!current.projectId || current.projectId === envelope.projectId)
        ) {
          useChatStore.setState({ activeSessionHandle: envelope.handle });
        }
      }
      const currentState = useChatStore.getState();
      const isActiveHandle =
        envelope.handle === currentState.activeSessionHandle;
      const isActiveProject =
        isActiveHandle &&
        (!currentState.projectId || currentState.projectId === envelope.projectId);

      if (envelope.event.type === "write-lock-requested") {
        useChatStore
          .getState()
          .applyRuntimeEventToSession(envelope.handle, envelope.event);
        return;
      }
      if (envelope.event.type === "write-lock-released") {
        useChatStore
          .getState()
          .applyRuntimeEventToSession(envelope.handle, envelope.event);
        return;
      }

      // Capture the session ID BEFORE applying the runtime patch so the
      // timeline (same session → keep, new session → clear, restore → replay).
      const preEventState = useChatStore.getState();
      const sessionIdBeforeEvent = isActiveProject
        ? preEventState.currentSessionId
        : session?.currentSessionId ?? null;
      const runtimeStateBeforeEvent = isActiveProject
        ? preEventState.runtimeState
        : session?.runtimeState ?? "idle";
      const wasRestoring = isActiveProject
        ? preEventState.pendingRestoredSessionOpen
        : session?.pendingRestoredSessionOpen ?? false;
      if (
        (envelope.event.type === "compression-boundary" ||
          envelope.event.type === "context-usage") &&
        envelope.sessionId !== sessionIdBeforeEvent
      ) {
        if (isActiveProject) {
          return;
        }
      }

      if (isActiveProject) {
        if (preEventState.projectId !== envelope.projectId) {
          preEventState.setProjectId(envelope.projectId);
        }
        if (preEventState.currentAgentId !== envelope.agentId) {
          preEventState.setCurrentAgentId(envelope.agentId);
        }

        // Capture the isRestoring flag BEFORE the runtime patch, because
        // getRuntimeEventStatePatch for session-opened clears
        // pendingRestoredSessionOpen — but the reducer should still see
        // the pre-patch value so same-session events keep the timeline.
        const runtimePatch = getRuntimeEventStatePatch(
          {
            currentSessionId: sessionIdBeforeEvent,
            runtimeState: runtimeStateBeforeEvent,
            pendingApproval: preEventState.pendingApproval,
          },
          envelope,
        );
        if (Object.keys(runtimePatch).length > 0) {
          useChatStore.setState(runtimePatch);
        } else {
          useChatStore.getState().setCurrentSessionId(envelope.sessionId);
        }

        if (envelope.event.type === "context-usage") {
          useChatStore.getState().setContextUsage({
            usedTokens: envelope.event.usedTokens,
            totalTokens: envelope.event.totalTokens,
            compressing: envelope.event.compressing ?? false,
          });
        }

        if (envelope.sessionControls) {
          useChatStore.getState().setSessionControls(envelope.sessionControls);
        }

        if (envelope.event.type === "session-opened") {
          // Update currentSessionId AFTER the timeline reducer has run with the
          // pre-event value, so same-session events keep the timeline.
          useChatStore.getState().setCurrentSessionId(envelope.event.sessionId);
          // Session model overrides ride the session-opened payload — persist
          // them so the model picker and thinking-level resolution reflect the
          // session's assigned models.
          useChatStore.getState().setSessionModelOverrides(
            envelope.event.modelOverrides ?? createEmptySessionModelOverrides(),
          );
          const st = useChatStore.getState();
          void loadProjectSessions(st.projectPath, st.projectId);
          void refreshComposerCatalog();
        }
      }

      const eventOptions = {
        isRestoring: wasRestoring,
        currentSessionId: sessionIdBeforeEvent,
        parentToolCallId: envelope.parentToolCallId,
        subagentId: envelope.subagentId,
        now: envelope.at,
      };
      if (isActiveProject) {
        useChatStore.getState().applyRuntimeEvent(envelope.event, eventOptions);
      }
      useChatStore
        .getState()
        .applyRuntimeEventToSession(envelope.handle, envelope.event, eventOptions);

      if (
        isActiveProject &&
        envelope.event.type === "tool-end" &&
        !envelope.event.isError &&
        (envelope.event.toolName === "edit" || envelope.event.toolName === "write")
      ) {
        useInspectorStore.getState().refreshProjectDiff();
      }

      if (isActiveProject) {
        if (envelope.event.type === "plan-approval-requested") {
          useChatStore.getState().setPlanAwaitingApproval(true);
          if (envelope.event.planFilePath) {
            useChatStore.getState().setSessionControls({
              ...useChatStore.getState().sessionControls,
              activePlanFilePath: envelope.event.planFilePath,
            });
          }
        }

        const wasStreaming = runtimeStateBeforeEvent === "streaming";
        const nowReady =
          envelope.event.type === "status" && envelope.event.runtimeState === "ready";

        const planAwaiting = useChatStore.getState().planAwaitingApproval;
        const compressingNow = useChatStore.getState().isCompressing;
        if (wasStreaming && nowReady && !planAwaiting && !compressingNow) {
          const st = useChatStore.getState();
          const queued = st.queuedMessages;
          if (queued.length > 0) {
            const [next, ...rest] = queued;
            useChatStore.setState({ queuedMessages: rest });

            const sendInput = createSendMessageInput({
              text: next.text,
              images: next.images ?? [],
              appPhase: "ready",
              thinkingLevel: st.selectedThinkingLevel,
            });
            if (sendInput) {
              const handle = st.activeSessionHandle;
              if (!handle) {
                return;
              }
              st.appendUserMessage(next.text);
              st.setRuntimeState("streaming");
              st.setAppPhase("streaming");
              window.codeWave.sendMessage(handle, sendInput).then((result) => {
                if (!result.ok) {
                  useChatStore.getState().applyRuntimeEvent({
                    type: "text-delta",
                    delta: result.reason,
                  });
                  useChatStore
                    .getState()
                    .applyRuntimeEvent({ type: "status", runtimeState: "error" });
                  useChatStore.getState().setRuntimeState("error");
                  useChatStore.getState().setLastError(result.reason);
                  useChatStore.getState().setAppPhase("runtime-error");
                }
              });
            }
          }
        }
      }

      // Keep registered session state in sync with the active projection so
      // setActiveSession can faithfully restore it when the user switches back.
      if (isActiveProject) {
        useChatStore.getState().syncActiveSessionState();
      }
    });
  }, [reopenProject]);

  useEffect(() => {
    if (!projectPath) {
      useChatStore.getState().setModelDirectoryStatus({
        modelDirectoryConfigured: false,
        activeModelLabel: null,
      });
      return;
    }

    void window.codeWave.getModelDirectory().then((directory) => {
      const activeProvider = directory.activeModelRef
        ? directory.providers.find(
            (provider) => provider.id === directory.activeModelRef?.providerId,
          )
        : null;
      const activeModel = activeProvider?.models.find(
        (model) => model.id === directory.activeModelRef?.modelId,
      );

      const store = useChatStore.getState();
      store.setModelDirectoryStatus({
        modelDirectoryConfigured: directory.isConfigured,
        activeModelLabel:
          activeProvider && activeModel
            ? `${resolveProviderDisplayName(activeProvider)}/${activeModel.modelLabel}`
            : null,
      });

      // 句柄未注册时此处调用会早退；真正的应用时机在 subscribeActiveHandleChanged 回调里。
      void applyActiveModelThinkingLevel();
    });
  }, [projectPath]);

  return (
    <>
      <main className={view === "chat" ? "app" : "app hidden"}>
        <ProjectRail />
        <div className={leftOpen ? "main" : "main is-sidebar-collapsed"}>
          <StatusBar
            leading={
              <>
                {!leftOpen ? (
                  <SidebarToggleButton
                    pressed={false}
                    label={t("navigation.toggleSidebar")}
                    onClick={toggleLeft}
                  />
                ) : null}
                <span className="thread-title">
                  {isNewSession ? t("navigation.newChat") : activeTitle || projectPath?.split("/").at(-1)}
                </span>
                <OpenProjectButton />
              </>
            }
          />
          {isSwitching ? (
            <div
              className="welcome-stage"
              role="status"
              aria-live="polite"
              aria-busy="true"
            >
              <div className="switching-bar" aria-hidden="true" />
              <div className="nav-meta">切换中...</div>
            </div>
          ) : isNewSession ? (
            <div className="welcome-stage">
              <div className="welcome-art" aria-hidden="true" />
              <Composer />
            </div>
          ) : (
            <>
              <div className="chat-stage-body">
                <BlockedStatePanel />
                <MessageList />
              </div>
              <PlanApprovalSheet />
              <ToolApprovalSheet />
              <QueuedInputArea />
              <Composer />
            </>
          )}
          {!isOpen && <EnvironmentPanel />}
          <div className="app-actions">
            <button
              type="button"
              className={`icon-btn${isOpen ? " active" : ""}`}
              aria-label={t("chat.inspector.toggle")}
              aria-controls="project-inspector"
              aria-expanded={isOpen}
              aria-pressed={isOpen}
              title={t("chat.inspector.toggle")}
              onClick={toggleInspector}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="3" width="18" height="18" rx="0" />
                <line x1="15" y1="3" x2="15" y2="21" />
              </svg>
            </button>
          </div>
        </div>
        <RightInspector />
      </main>
      <div
        className={
          view === "settings" ? "settings-shell" : "settings-shell hidden"
        }
      >
        <SettingsPage />
      </div>
      <SubagentModal />
      {view === "marketplace" ? <MarketplacePage /> : null}
    </>
  );
}
