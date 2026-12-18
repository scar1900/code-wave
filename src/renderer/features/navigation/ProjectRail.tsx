import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { Archive, ArchiveRestore, CheckCircle2, ChevronDown, ChevronRight, Folder, GitMerge, Hourglass, LayoutGrid, Link2, Pencil, Plus, Settings, XCircle } from "lucide-react";
import type { PendingIsolationRecord, RecentProjectRecord, RuntimeHandle, RuntimeStatusEntry, SessionListItem } from "@shared/contracts/ipc";
import { useT } from "@renderer/i18n/useT";
import { ThemeToggleButton } from "./ThemeToggleButton";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";
import {
  canStartNewRunning,
  isSessionRunning,
  useChatStore,
} from "@renderer/features/chat/chat-store";
import { applyActiveModelThinkingLevel } from "@renderer/features/chat/refresh-composer-catalog";
import { useReopenProject } from "@renderer/features/project/use-reopen-project";
import { diffAttentionSessions, type AttentionSession } from "./attention-sessions";
import { useAttentionSessionsStore } from "./attention-sessions-store";
import { useProjectFilesModalStore } from "./project-files-modal-store";
import { useInspectorStore } from "@renderer/features/inspector/inspector-store";
import { ProjectFilesModal, type ProjectFilesModalState } from "./ProjectFilesModal";
import { ContextMenu } from "./ContextMenu";
import { RenameSessionAlert } from "./RenameSessionAlert";
import { InjectSessionAlert } from "./InjectSessionAlert";
import { NewSessionWorkspaceAlert } from "./NewSessionWorkspaceAlert";
import { UnarchiveProjectAlert } from "./UnarchiveProjectAlert";
import { ColumnResizeHandle } from "./ColumnResizeHandle";
import { SidebarToggleButton } from "./SidebarToggleButton";
import {
  LEFT_SIDEBAR_COLLAPSE_BELOW,
  LEFT_SIDEBAR_MAX_WIDTH,
  applyLeftSidebarDrag,
  useSessionColumnLayout,
} from "./session-column-layout";

function projectDisplayName(project: RecentProjectRecord) {
  return project.projectPath.split("/").at(-1) ?? project.projectPath;
}

export function ProjectRail() {
  const t = useT();
  const setView = useUiPreferencesStore((s) => s.setView);
  const projectPath = useChatStore((s) => s.projectPath);
  const projectId = useChatStore((s) => s.projectId);
  const recentProjects = useChatStore((s) => s.recentProjects);
  const sessionList = useChatStore((s) => s.sessionList);
  const sessionListExpanded = useChatStore((s) => s.sessionListExpanded);
  const sessionListLoading = useChatStore((s) => s.sessionListLoading);
  const sessionListError = useChatStore((s) => s.sessionListError);
  const restoringSessionFile = useChatStore((s) => s.restoringSessionFile);
  const restoreSessionError = useChatStore((s) => s.restoreSessionError);
  const timelineLength = useChatStore((s) => s.timeline.length);
  const setSessionListExpanded = useChatStore((s) => s.setSessionListExpanded);
  const setSessionListLoading = useChatStore((s) => s.setSessionListLoading);
  const currentSessionId = useChatStore((s) => s.currentSessionId);
  const setSessionList = useChatStore((s) => s.setSessionList);
  const setSessionListError = useChatStore((s) => s.setSessionListError);
  const beginSessionRestore = useChatStore((s) => s.beginSessionRestore);
  const completeSessionRestore = useChatStore((s) => s.completeSessionRestore);
  const failSessionRestore = useChatStore((s) => s.failSessionRestore);
  const beginNewSessionTransition = useChatStore((s) => s.beginNewSessionTransition);
  const setRuntimeState = useChatStore((s) => s.setRuntimeState);
  const setAppPhase = useChatStore((s) => s.setAppPhase);
  const setLastError = useChatStore((s) => s.setLastError);
  const runtimeStatuses = useChatStore((s) => s.runtimeStatuses);
  const attentionBySessionId = useAttentionSessionsStore((s) => s.bySessionId);
  const isNewSession = timelineLength === 0;
  const reopenProject = useReopenProject();
  const startSessionInjection = useChatStore((s) => s.startSessionInjection);
  const [sessionMenu, setSessionMenu] = useState<{
    session: SessionListItem;
    x: number;
    y: number;
    trigger: HTMLButtonElement;
  } | null>(null);
  const setRecentProjects = useChatStore((s) => s.setRecentProjects);
  const [archivedProjects, setArchivedProjects] = useState<RecentProjectRecord[]>([]);
  const [archivedExpanded, setArchivedExpanded] = useState(false);
  const [projectMenu, setProjectMenu] = useState<{
    project: RecentProjectRecord;
    archived: boolean;
    x: number;
    y: number;
    trigger: HTMLElement;
  } | null>(null);
  const [unarchiveTarget, setUnarchiveTarget] = useState<RecentProjectRecord | null>(null);
  const [projectActionError, setProjectActionError] = useState<string | null>(null);
  const [renameTarget, setRenameTarget] = useState<SessionListItem | null>(null);
  const [renamePending, setRenamePending] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [injectTarget, setInjectTarget] = useState<SessionListItem | null>(null);
  const [workspaceAlert, setWorkspaceAlert] = useState(false);
  const [workspacePending, setWorkspacePending] = useState(false);
  const [headStuck, setHeadStuck] = useState(false);
  const headSentinelRef = useRef<HTMLDivElement | null>(null);
  const leftOpen = useSessionColumnLayout((s) => s.leftOpen);
  const leftRenderedWidth = useSessionColumnLayout((s) => s.leftRenderedWidth);
  const leftAnimating = useSessionColumnLayout((s) => s.leftAnimating);
  const toggleLeft = useSessionColumnLayout((s) => s.toggleLeft);
  const finishLeftAnimation = useSessionColumnLayout((s) => s.finishLeftAnimation);
  useEffect(() => {
    const sentinel = headSentinelRef.current;
    if (!sentinel) return;
    const scrollRoot = sentinel.closest(".sidebar-scroll");
    const observer = new IntersectionObserver(
      (entries) => setHeadStuck(!entries[0].isIntersecting),
      { root: scrollRoot, threshold: 0 },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!leftAnimating) return;
    const timer = window.setTimeout(() => {
      useSessionColumnLayout.getState().finishLeftAnimation();
    }, 400);
    return () => window.clearTimeout(timer);
  }, [leftAnimating, leftRenderedWidth]);
  const sessionMenuInjected = useChatStore((s) =>
    sessionMenu ? s.isSessionInjected(sessionMenu.session.sessionFile) : false,
  );
  type ProjectPendingState = {
    records: PendingIsolationRecord[];
    mergePending: boolean;
    mergeError: string | null;
  };
  const [pendingByProjectPath, setPendingByProjectPath] = useState<Record<string, ProjectPendingState>>({});

  // ── Project files modal (per-project cached state) ──
  const filesModalOpen = useProjectFilesModalStore((s) => s.isOpen);
  const closeFilesModal = useProjectFilesModalStore((s) => s.close);
  const [filesModalSnapshot, setFilesModalSnapshot] = useState<{
    state: ProjectFilesModalState;
    loadError: string | null;
  } | null>(null);
  const filesModalCacheRef = useRef(
    new Map<string, ProjectFilesModalState & { loadError: string | null; loading: boolean }>(),
  );
  const filesButtonRef = useRef<HTMLButtonElement | null>(null);

  const reloadPendingForProject = useCallback(async (path: string) => {
    try {
      const result = await window.codeWave.listPendingIsolationRecords({ projectPath: path });
      setPendingByProjectPath((prev) => ({
        ...prev,
        [path]: {
          records: result.ok ? result.records : (prev[path]?.records ?? []),
          mergePending: false,
          mergeError: prev[path]?.mergeError ?? null,
        },
      }));
    } catch {
      // API may be unavailable in some test environments — keep previous state.
    }
  }, []);

  const reloadAllPendingRecords = useCallback(async () => {
    const paths = new Set(recentProjects.map((project) => project.projectPath));
    if (projectPath) paths.add(projectPath);
    await Promise.allSettled(Array.from(paths, (path) => reloadPendingForProject(path)));
  }, [recentProjects, projectPath, reloadPendingForProject]);

  useEffect(() => {
    void reloadAllPendingRecords();
  }, [reloadAllPendingRecords]);

  // Load archived projects once on mount; the API may be missing in some
  // environments, in which case we simply keep an empty list.
  useEffect(() => {
    if (typeof window.codeWave.getArchivedProjects !== "function") return;
    window.codeWave
      .getArchivedProjects()
      .then((records) => setArchivedProjects(records))
      .catch(() => {});
  }, []);

  async function refreshProjectLists() {
    if (typeof window.codeWave.getRecentProjects !== "function") return;
    if (typeof window.codeWave.getArchivedProjects !== "function") return;
    const [recent, archived] = await Promise.all([
      window.codeWave.getRecentProjects(),
      window.codeWave.getArchivedProjects(),
    ]);
    setRecentProjects(recent);
    setArchivedProjects(archived);
  }

  function ensureFilesModalEntry(path: string) {
    let entry = filesModalCacheRef.current.get(path);
    if (!entry) {
      entry = {
        files: null,
        query: "",
        expandedPaths: [],
        scrollTop: 0,
        loadError: null,
        loading: false,
      };
      filesModalCacheRef.current.set(path, entry);
    }
    return entry;
  }

  function mirrorFilesModalEntry(path: string) {
    const entry = ensureFilesModalEntry(path);
    setFilesModalSnapshot((prev) => {
      // 浅比较跳过无变化的重渲：输入/展开/滚动时字段逐一相等则复用旧引用。
      if (
        prev &&
        prev.state.files === entry.files &&
        prev.state.query === entry.query &&
        prev.state.expandedPaths === entry.expandedPaths &&
        prev.state.scrollTop === entry.scrollTop &&
        prev.loadError === entry.loadError
      ) {
        return prev;
      }
      return {
        state: {
          files: entry.files,
          query: entry.query,
          expandedPaths: entry.expandedPaths,
          scrollTop: entry.scrollTop,
        },
        loadError: entry.loadError,
      };
    });
  }

  // Load the file list once per project, the first time its modal opens.
  // Closing and reopening the same project keeps the cached state (query /
  // expandedPaths / scrollTop / files); switching projects discards stale
  // in-flight results via the cancelled flag.
  useEffect(() => {
    if (!filesModalOpen || !projectPath) return;
    const entry = ensureFilesModalEntry(projectPath);
    if (entry.files !== null || entry.loading) return;
    entry.loading = true;
    let cancelled = false;
    if (typeof window.codeWave.listProjectFiles === "function") {
      window.codeWave
        .listProjectFiles({ projectPath })
        .then((result) => {
          if (cancelled) return;
          if (result.ok) {
            entry.files = result.files;
            entry.loadError = null;
          } else {
            entry.loadError = result.reason;
          }
        })
        .catch(() => {
          if (cancelled) return;
          entry.loadError = "listProjectFiles failed";
        })
        .finally(() => {
          entry.loading = false;
          // 加载完成后始终刷新快照，确保弹窗在 files 为 null 期间也拿到最新列表。
          mirrorFilesModalEntry(projectPath);
        });
    } else {
      entry.files = [];
      entry.loadError = null;
      mirrorFilesModalEntry(projectPath);
    }
    return () => {
      cancelled = true;
    };
  }, [filesModalOpen, projectPath]);

  function handleFilesModalOpen() {
    if (projectPath) mirrorFilesModalEntry(projectPath);
    useProjectFilesModalStore.getState().open();
  }

  function handleFilesModalQueryChange(query: string) {
    if (!projectPath) return;
    const entry = ensureFilesModalEntry(projectPath);
    entry.query = query;
    mirrorFilesModalEntry(projectPath);
  }

  function handleFilesModalToggleDirectory(path: string) {
    if (!projectPath) return;
    const entry = ensureFilesModalEntry(projectPath);
    entry.expandedPaths = entry.expandedPaths.includes(path)
      ? entry.expandedPaths.filter((item) => item !== path)
      : [...entry.expandedPaths, path];
    mirrorFilesModalEntry(projectPath);
  }

  function handleFilesModalScroll(scrollTop: number) {
    if (!projectPath) return;
    const entry = ensureFilesModalEntry(projectPath);
    entry.scrollTop = scrollTop;
    mirrorFilesModalEntry(projectPath);
  }

  const visibleSessions = sessionListExpanded ? sessionList : sessionList.slice(0, 10);
  const hasMoreSessions = sessionList.length > 10;

  type RunningSessionView = {
    handle: RuntimeHandle;
    sessionId: string | null;
    title: string | null;
    isCurrent: boolean;
  };

  const runningByProjectId = useMemo(() => {
    const map = new Map<string, RunningSessionView[]>();
    const active = useChatStore.getState().activeSessionHandle;
    for (const entry of Object.values(runtimeStatuses)) {
      if (!isSessionRunning(entry)) continue;
      if (!entry.projectId) continue;
      // 已进入「已停止」列表的会话（如非当前会话待审批）不再显示为运行中。
      if (entry.sessionId && attentionBySessionId[entry.sessionId]) continue;
      const list = map.get(entry.projectId) ?? [];
      list.push({
        handle: entry.handle,
        sessionId: entry.sessionId,
        title: entry.sessionTitle,
        isCurrent: entry.handle === active,
      });
      map.set(entry.projectId, list);
    }
    return map;
  }, [runtimeStatuses, attentionBySessionId]);

  const attentionByProjectId = useMemo(() => {
    const map = new Map<string, AttentionSession[]>();
    for (const entry of Object.values(attentionBySessionId)) {
      const list = map.get(entry.projectId) ?? [];
      list.push(entry);
      map.set(entry.projectId, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => b.stoppedAt - a.stoppedAt);
    }
    return map;
  }, [attentionBySessionId]);

  const runningSessionIds = useMemo(() => {
    const ids = new Set<string>();
    for (const entry of Object.values(runtimeStatuses)) {
      if (isSessionRunning(entry) && entry.sessionId) {
        ids.add(entry.sessionId);
      }
    }
    return ids;
  }, [runtimeStatuses]);

  const runningStatesFromPoll = useMemo(
    () => Object.values(runtimeStatuses),
    [runtimeStatuses],
  );

  const hasRunningSibling = useMemo(
    () => runningStatesFromPoll.some(
      (session) => session.projectId === projectId && isSessionRunning(session),
    ),
    [runningStatesFromPoll, projectId],
  );

  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      try {
        const statuses = await window.codeWave.listRuntimeStatuses();
        if (!cancelled) {
          const store = useChatStore.getState();
          const next = Object.fromEntries(statuses.map((entry) => [entry.handle, entry]));
          const attention = useAttentionSessionsStore.getState();
          const { upserts, removals } = diffAttentionSessions(
            store.runtimeStatuses,
            next,
            store.activeSessionHandle,
            attention.bySessionId,
          );
          attention.applyDiff(upserts, removals);
          store.setRuntimeStatuses(statuses);
        }
      } catch {
        // Runtime status polling is best-effort.
      }
    };
    void poll();
    const id = window.setInterval(() => void poll(), 1500);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);


  async function focusRuntime(handle: RuntimeHandle): Promise<boolean> {
    try {
      const result = await window.codeWave.setActiveRuntime(handle);
      if (!result.ok) return false;

      // setActiveRuntime emits an immediate status snapshot, but the status
      // captured by this render may predate that switch. Re-read the live
      // registry before projecting state so a stale poll cannot overwrite the
      // active-handle event with an older runtimeState/appPhase.
      let status: RuntimeStatusEntry | undefined;
      try {
        const latestStatuses = await window.codeWave.listRuntimeStatuses();
        useChatStore.getState().setRuntimeStatuses(latestStatuses);
        status = latestStatuses.find((entry) => entry.handle === handle);
      } catch {
        // The active-handle broadcast already carries a fresh status snapshot.
      }
      if (status) {
        if (!useChatStore.getState().sessionsById[handle]) {
          useChatStore.getState().registerSession(handle, {
            modelOverrides: status.modelOverrides,
          });
        }
        useChatStore.getState().setActiveSession(handle, status);
      }
      return true;
    } catch {
      return false;
    }
  }

  async function focusRunningSessionByHandle(handle: RuntimeHandle) {
    await focusRuntime(handle);
  }

  // 「已停止」列表项点击：移出列表并切换到对应会话（规则 2）。
  // runtime 还活着就直接聚焦；已销毁且有 sessionFile 则走 restore 回退。
  function handleAttentionClick(project: RecentProjectRecord, item: AttentionSession) {
    useAttentionSessionsStore.getState().remove(item.sessionId);
    if (project.projectId !== projectId) {
      void reopenProject(project.projectPath, project.projectId, item.handle);
      return;
    }
    if (useChatStore.getState().runtimeStatuses[item.handle]) {
      void focusRunningSessionByHandle(item.handle);
      return;
    }
    if (item.sessionFile) {
      void restoreSession({
        sessionId: item.sessionId,
        sessionFile: item.sessionFile,
        updatedAt: "",
        title: item.title ?? "",
        titleSource: "fallback",
        isCurrent: false,
      });
    }
  }
  async function reloadSessions() {
    if (!projectPath || !projectId) return;
    setSessionListLoading(true);
    const { restoreTargetSessionFile } = useChatStore.getState();
    const result = await window.codeWave.listProjectSessions({
      projectPath,
      projectId,
      currentSessionFile: restoreTargetSessionFile,
    });
    if (result.ok) {
      setSessionList(result.sessions);
    } else {
      setSessionListError(result.reason);
    }
  }

  async function handleMergeProject(project: RecentProjectRecord) {
    const state = pendingByProjectPath[project.projectPath];
    const records = state?.records ?? [];
    if (records.length === 0 || state?.mergePending) return;
    setPendingByProjectPath((prev) => ({
      ...prev,
      [project.projectPath]: {
        records: prev[project.projectPath]?.records ?? [],
        mergePending: true,
        mergeError: null,
      },
    }));
    const result = await window.codeWave.mergeIsolationRecords({
      projectPath: project.projectPath,
      taskIds: records.map((record) => record.taskId),
    });
    if (!result.ok) {
      setPendingByProjectPath((prev) => ({
        ...prev,
        [project.projectPath]: {
          records: prev[project.projectPath]?.records ?? [],
          mergePending: false,
          mergeError: result.detail ?? result.reason ?? "Merge failed",
        },
      }));
    }
    await reloadPendingForProject(project.projectPath);
    if (project.projectId === projectId) {
      void reloadSessions();
    }
  }

  // A live runtime is focused in place; its session must never be restored anew.
  async function focusRunningSession(sessionId: string): Promise<boolean> {
    const currentStatuses = useChatStore.getState().runtimeStatuses;
    const status = Object.values(currentStatuses).find(
      (entry) => entry.sessionId === sessionId,
    );
    if (!status || !isSessionRunning(status)) {
      return false;
    }
    // A live runtime must never be restored as a second runtime. If activation
    // fails, keep the existing behavior of avoiding a duplicate restore.
    await focusRuntime(status.handle);
    return true;
  }

  async function restoreSession(session: SessionListItem) {
    // 从历史列表打开会话与点击「已停止」列表项效果一致：都要把它移出该列表。
    useAttentionSessionsStore.getState().remove(session.sessionId);
    if (!projectPath || !projectId || await focusRunningSession(session.sessionId)) {
      return;
    }
    const { sessionFile } = session;
    const restoreHandle = beginSessionRestore(sessionFile);
    const result = await window.codeWave.restoreProjectSession({
      projectPath,
      projectId,
      sessionFile,
    });
    if (result.ok) {
      const eventResult = await window.codeWave.readSessionTranscriptEvents({
        sessionFile,
      });
      if (eventResult.ok) {
        const store = useChatStore.getState();
        for (const env of eventResult.events) {
          store.applyRuntimeEvent(env.event, { isRestoring: true, now: env.at });
        }
        // Set currentSessionId from the transcript so the same-session guard
        // in reduceTimeline works when ensureAgentSession emits another
        // session-opened during the first sendPrompt after restore.
        const sessionOpened = eventResult.events.find(
          (e) => e.event.type === "session-opened",
        );
        if (sessionOpened && sessionOpened.event.type === "session-opened") {
          store.setCurrentSessionId(sessionOpened.event.sessionId);
        }
        store.applyRuntimeEvent(
          { type: "status", runtimeState: "ready" },
          { isRestoring: true },
        );
      }
      completeSessionRestore(restoreHandle);
      void reloadSessions();
      return;
    }
    failSessionRestore(result.detail ?? result.reason, restoreHandle);
  }

  // The poll provides the complete multi-runtime view for this limit check.
  async function startSharedWriteSession() {
    beginNewSessionTransition();
    const result = await window.codeWave.startNewSession();
    if (!result.ok) {
      setRuntimeState("error");
      setAppPhase("runtime-error");
      setLastError(result.reason);
      return;
    }
    // switchActive bootstraps the new runtime while the OLD handle is still
    // active, so its session-opened/status:ready events are dropped by
    // ChatPage's handle guard (activeSessionHandle is still the old handle).
    // The later runtimeActiveHandleChanged only sets the handle (setActiveSession
    // does not project state). Set ready explicitly on IPC success — same
    // pattern as the initial project-open path in use-reopen-project.
    setRuntimeState("ready");
    setAppPhase("ready");
    void reloadSessions();
    void applyActiveModelThinkingLevel();
  }

  async function startIsolatedSession() {
    setWorkspacePending(true);
    beginNewSessionTransition();
    const result = await window.codeWave.startNewSessionWithMode({ workspaceMode: "isolated-write" });
    if (!result.ok) {
      setRuntimeState("error");
      setAppPhase("runtime-error");
      setLastError(result.reason);
    } else {
      setRuntimeState("ready");
      setAppPhase("ready");
      void reloadSessions();
      void applyActiveModelThinkingLevel();
    }
    setWorkspaceAlert(false);
    setWorkspacePending(false);
  }

  async function startReadOnlySession() {
    setWorkspacePending(true);
    beginNewSessionTransition();
    const result = await window.codeWave.startNewSessionWithMode({ workspaceMode: "read-only" });
    if (!result.ok) {
      setRuntimeState("error");
      setAppPhase("runtime-error");
      setLastError(result.reason);
    } else {
      setRuntimeState("ready");
      setAppPhase("ready");
      void reloadSessions();
      void applyActiveModelThinkingLevel();
    }
    setWorkspaceAlert(false);
    setWorkspacePending(false);
  }

  async function handleNewChat() {
    if (!projectPath || !canStartNewRunning(runningStatesFromPoll)) {
      return;
    }

    if (hasRunningSibling) {
      setWorkspaceAlert(true);
      return;
    }

    await startSharedWriteSession();
  }

  function openSessionMenu(event: ReactMouseEvent<HTMLButtonElement>, session: SessionListItem) {
    event.preventDefault();
    setSessionMenu({
      session,
      x: event.clientX,
      y: event.clientY,
      trigger: event.currentTarget,
    });
  }

  function closeSessionMenu(restoreFocus: boolean) {
    const menu = sessionMenu;
    setSessionMenu(null);
    if (restoreFocus) {
      menu?.trigger.focus();
    }
  }

  function handleMenuRename() {
    if (!sessionMenu) return;
    const { session, trigger } = sessionMenu;
    setSessionMenu(null);
    // Move focus back to the trigger so the dialog can save and restore it.
    trigger.focus();
    setRenameError(null);
    setRenameTarget(session);
  }

  function handleMenuInject() {
    if (!sessionMenu) return;
    const { session, trigger } = sessionMenu;
    setSessionMenu(null);
    trigger.focus();
    setInjectTarget(session);
  }

  function openProjectMenu(
    event: ReactMouseEvent<HTMLElement>,
    project: RecentProjectRecord,
    archived: boolean,
  ) {
    event.preventDefault();
    setProjectMenu({
      project,
      archived,
      x: event.clientX,
      y: event.clientY,
      trigger: event.currentTarget,
    });
  }

  function closeProjectMenu(restoreFocus: boolean) {
    const menu = projectMenu;
    setProjectMenu(null);
    if (restoreFocus) {
      menu?.trigger.focus();
    }
  }

  function handleMenuArchive() {
    if (!projectMenu) return;
    const { project, trigger } = projectMenu;
    setProjectMenu(null);
    trigger.focus();
    setProjectActionError(null);
    void handleArchiveProject(project);
  }

  function handleMenuUnarchive() {
    if (!projectMenu) return;
    const { project, trigger } = projectMenu;
    setProjectMenu(null);
    // Move focus back to the trigger so the dialog can save and restore it.
    trigger.focus();
    setUnarchiveTarget(project);
  }

  async function handleArchiveProject(project: RecentProjectRecord) {
    try {
      const result = await window.codeWave.archiveRecentProject(project.projectPath);
      if (result.ok) {
        await refreshProjectLists();
        return;
      }
      setProjectActionError(t("navigation.projectActionFailed"));
    } catch {
      setProjectActionError(t("navigation.projectActionFailed"));
    }
  }

  async function handleUnarchiveConfirm(project: RecentProjectRecord) {
    setUnarchiveTarget(null);
    setProjectActionError(null);
    try {
      const result = await window.codeWave.unarchiveRecentProject(project.projectPath);
      if (result.ok) {
        await refreshProjectLists();
        return;
      }
      setProjectActionError(t("navigation.projectActionFailed"));
    } catch {
      setProjectActionError(t("navigation.projectActionFailed"));
    }
  }

  function requestUnarchive(project: RecentProjectRecord, _trigger: HTMLElement) {
    setProjectActionError(null);
    setUnarchiveTarget(project);
  }

  async function handleRenameConfirm(title: string) {
    const target = renameTarget;
    if (!target || renamePending) return;
    setRenamePending(true);
    setRenameError(null);
    const result = await window.codeWave.renameSession({
      sessionFile: target.sessionFile,
      title,
    });
    if (result.ok) {
      setRenameTarget(null);
      setRenamePending(false);
      await reloadSessions();
      return;
    }
    setRenamePending(false);
    setRenameError(result.reason);
  }

  function handleRenameCancel() {
    if (renamePending) return;
    setRenameTarget(null);
    setRenameError(null);
  }

  function handleInjectConfirm(focus: string | null) {
    const target = injectTarget;
    if (!target) return;
    // Close the dialog immediately; the injection state machine runs in the
    // background and reports progress through the environment panel.
    setInjectTarget(null);
    void startSessionInjection({
      sessionFile: target.sessionFile,
      sessionTitle: target.title,
      focus,
    });
  }

  return (
    <>
    <aside
      className={["sidebar", leftAnimating ? "is-animating" : "", !leftOpen ? "is-collapsed" : ""].filter(Boolean).join(" ")}
      style={{ width: leftRenderedWidth }}
      aria-hidden={!leftOpen}
      inert={!leftOpen ? true : undefined}
      onTransitionEnd={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.propertyName !== "width") return;
        finishLeftAnimation();
      }}
    >
      <div className="brand">
        <span className="brand-name">Code Wave</span>
      </div>
      {leftOpen ? (
        <div className="sidebar-toggle-anchor">
          <SidebarToggleButton
            pressed
            label={t("navigation.toggleSidebar")}
            onClick={toggleLeft}
          />
        </div>
      ) : null}
      {leftOpen ? (
        <ColumnResizeHandle
          edge="right"
          label={t("navigation.resizeSidebar")}
          valueNow={leftRenderedWidth}
          valueMin={LEFT_SIDEBAR_COLLAPSE_BELOW}
          valueMax={LEFT_SIDEBAR_MAX_WIDTH}
          onDragStart={() => useSessionColumnLayout.getState().leftRenderedWidth}
          onDrag={(startWidth, deltaX) => {
            const result = applyLeftSidebarDrag(startWidth + deltaX);
            if (result.action === "collapse") {
              useSessionColumnLayout.getState().collapseLeft();
              return "collapse";
            }
            useSessionColumnLayout.getState().rememberLeftWidth(result.width);
            return "resize";
          }}
        />
      ) : null}

      <div className="sidebar-scroll">
        <div className={["sidebar-head", headStuck ? "is-stuck" : ""].filter(Boolean).join(" ")}>
          <div className="sidebar-head-sentinel" aria-hidden="true" ref={headSentinelRef} />
          <button className="nav-item" type="button" onClick={() => void handleNewChat()}>
            <Plus size={16} />
            {t("navigation.newChat")}
          </button>
        </div>

        <section className="sidebar-section">
          <button
            ref={filesButtonRef}
            type="button"
            className="nav-item"
            onClick={handleFilesModalOpen}
          >
            <Folder size={16} />
            {t("navigation.files")}
          </button>
          <button className="nav-item" type="button" onClick={() => setView("marketplace")}>
            <LayoutGrid size={16} />
            {t("navigation.extensions")}
          </button>
        </section>


        <section className="sidebar-section">
          <div className="sidebar-title">{t("navigation.sections.recent")}</div>
          {recentProjects.length === 0 ? (
            <div className="nav-meta">{t("navigation.noRecentProjects")}</div>
          ) : (
            recentProjects.map((project) => {
              const runningSessions = runningByProjectId.get(project.projectId) ?? [];
              const attentionSessions = attentionByProjectId.get(project.projectId) ?? [];
              const pendingState = pendingByProjectPath[project.projectPath] ?? {
                records: [],
                mergePending: false,
                mergeError: null,
              };
              const pendingRecords = pendingState.records;
              const hasSessionRows = runningSessions.length > 0 || attentionSessions.length > 0;
              return (
                <div key={project.projectId} className="recent-project">
                  <button
                    className={["nav-item", project.projectId === projectId ? "active" : ""].filter(Boolean).join(" ")}
                    type="button"
                    onClick={() => void reopenProject(project.projectPath, project.projectId)}
                    onContextMenu={(event) => openProjectMenu(event, project, false)}
                  >
                    {projectDisplayName(project)}
                  </button>
                  {hasSessionRows || pendingRecords.length > 0 ? (
                    <div className="recent-sessions">
                      {runningSessions.map((view) => (
                        <button
                          key={view.handle}
                          className={["recent-session", view.isCurrent ? "current" : ""].filter(Boolean).join(" ")}
                          type="button"
                          onClick={() => {
                            if (project.projectId === projectId) {
                              void focusRunningSessionByHandle(view.handle);
                            } else {
                              void reopenProject(project.projectPath, project.projectId, view.handle);
                            }
                          }}
                          aria-busy={!view.isCurrent || undefined}
                        >
                          <span className="session-spinner" aria-hidden="true" />
                          <span className="recent-session-title">
                            {view.title?.trim() || t("navigation.untitledSession")}
                          </span>
                        </button>
                      ))}
                      {runningSessions.length > 0 && attentionSessions.length > 0 ? (
                        <div className="session-divider" aria-hidden="true" />
                      ) : null}
                      {attentionSessions.map((item) => (
                        <button
                          key={item.sessionId}
                          className={`recent-session stopped ${item.kind}`}
                          type="button"
                          onClick={() => handleAttentionClick(project, item)}
                        >
                          <span className="session-status" aria-hidden="true">
                            {item.kind === "approval" ? (
                              <Hourglass size={11} />
                            ) : item.kind === "completed" ? (
                              <CheckCircle2 size={11} />
                            ) : (
                              <XCircle size={11} />
                            )}
                          </span>
                          <span className="recent-session-title">
                            {t(`navigation.attentionPrefix.${item.kind}`)}
                            {item.title?.trim() || t("navigation.untitledSession")}
                          </span>
                        </button>
                      ))}
                      {hasSessionRows && pendingRecords.length > 0 ? (
                        <div className="session-divider" aria-hidden="true" />
                      ) : null}
                      {pendingRecords.length > 0 ? (
                        <>
                          {pendingRecords.map((record) => (
                            <div
                              key={record.taskId}
                              className="recent-session pending"
                              title={record.branchName || undefined}
                            >
                              <span className="session-status" aria-hidden="true">
                                <GitMerge size={11} />
                              </span>
                              <span className="recent-session-title">
                                {t("navigation.pendingMergePrefix")}
                                {record.sessionTitle?.trim() || record.description?.trim() || t("navigation.untitledSession")}
                              </span>
                            </div>
                          ))}
                          {pendingState.mergeError ? (
                            <div className="session-error">{pendingState.mergeError}</div>
                          ) : null}
                          <button
                            className="recent-session merge"
                            type="button"
                            onClick={() => void handleMergeProject(project)}
                            disabled={pendingState.mergePending}
                            aria-busy={pendingState.mergePending || undefined}
                          >
                            <span className="session-status" aria-hidden="true">
                              <GitMerge size={11} />
                            </span>
                            <span className="recent-session-title">
                              {pendingState.mergePending ? t("navigation.merging") : t("navigation.mergeChanges")}
                            </span>
                          </button>
                        </>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
          {projectActionError ? (
            <div className="session-error">{projectActionError}</div>
          ) : null}
          {archivedProjects.length > 0 ? (
            <button
              className="nav-item archived-projects-toggle"
              type="button"
              aria-expanded={archivedExpanded}
              onClick={() => setArchivedExpanded(!archivedExpanded)}
            >
              {archivedExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              {t("navigation.sections.archived")}
              <span className="archived-projects-count">
                {t("navigation.archivedCount", { count: archivedProjects.length })}
              </span>
            </button>
          ) : null}
          {archivedExpanded && archivedProjects.length > 0 ? (
            <div className="archived-projects-list">
              {archivedProjects.map((project) => (
                <button
                  key={project.projectId}
                  className={["nav-item", project.projectId === projectId ? "active" : ""].filter(Boolean).join(" ")}
                  type="button"
                  onClick={(event) => requestUnarchive(project, event.currentTarget)}
                  onContextMenu={(event) => openProjectMenu(event, project, true)}
                >
                  {projectDisplayName(project)}
                </button>
              ))}
            </div>
          ) : null}
        </section>

        <section className="sidebar-section">
          <div className="sidebar-title">{t("navigation.sessions")}</div>
          {sessionListLoading ? (
            <div className="nav-meta">{t("navigation.sessionsLoading")}</div>
          ) : sessionListError ? (
            <div className="session-error">
              <span>{sessionListError}</span>
              <button type="button" onClick={() => void reloadSessions()}>
                {t("navigation.sessionsRetry")}
              </button>
            </div>
          ) : visibleSessions.length === 0 ? (
            <div className="nav-meta">{t("navigation.sessionsEmpty")}</div>
          ) : (
            <>
              {visibleSessions.map((session) => (
                <button
                  key={session.sessionFile}
                  className={[
                    "session-item",
                    session.sessionId === currentSessionId && !isNewSession ? "active" : "",
                    runningSessionIds.has(session.sessionId) ? "session-list-running" : "",
                    restoringSessionFile === session.sessionFile ? "restoring" : "",
                  ].filter(Boolean).join(" ")}
                  type="button"
                  onClick={() => void restoreSession(session)}
                  onContextMenu={(event) => openSessionMenu(event, session)}
                  disabled={restoringSessionFile !== null}
                  aria-busy={runningSessionIds.has(session.sessionId) || undefined}
                >
                  <span className="session-title">{session.title}</span>
                  <span className="session-time">
                    {new Date(session.updatedAt).toLocaleString(undefined, {
                      month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
                    })}
                  </span>
                </button>
              ))}
              {hasMoreSessions ? (
                <button className="nav-item" type="button" onClick={() => setSessionListExpanded(!sessionListExpanded)}>
                  {sessionListExpanded ? t("navigation.sessionsCollapse") : t("navigation.sessionsMore")}
                </button>
              ) : null}
            </>
          )}
          {restoreSessionError ? (
            <div className="session-error">{t("navigation.sessionsRestoreFailed")}</div>
          ) : null}
        </section>

      </div>

      <div className="sidebar-footer">
        <button className="nav-item" type="button" onClick={() => setView("settings")}>
          <Settings size={16} />
          {t("navigation.settings")}
        </button>
        <ThemeToggleButton />
      </div>
    </aside>
    {sessionMenu ? (
      <ContextMenu
        position={{ x: sessionMenu.x, y: sessionMenu.y }}
        onClose={() => closeSessionMenu(true)}
        items={[
          {
            key: "rename",
            icon: <Pencil size={14} />,
            label: t("navigation.sessionMenu.rename"),
            onSelect: handleMenuRename,
          },
          ...(!sessionMenu.session.isCurrent && !sessionMenuInjected ? [{
            key: "inject",
            icon: <Link2 size={14} />,
            label: t("navigation.sessionMenu.inject"),
            onSelect: handleMenuInject,
          }] : []),
        ]}
      />
    ) : null}
    {filesModalOpen && projectPath ? (
      <ProjectFilesModal
        projectPath={projectPath}
        state={
          filesModalSnapshot?.state ?? {
            files: null,
            query: "",
            expandedPaths: [],
            scrollTop: 0,
          }
        }
        loadError={filesModalSnapshot?.loadError ?? null}
        onQueryChange={handleFilesModalQueryChange}
        onToggleDirectory={handleFilesModalToggleDirectory}
        onScroll={handleFilesModalScroll}
        onOpenFile={(filePath) => {
          useInspectorStore.getState().openFilePreview({ projectPath, filePath });
          closeFilesModal();
        }}
        onClose={() => {
          closeFilesModal();
          filesButtonRef.current?.focus();
        }}
      />
    ) : null}
    {renameTarget ? (
      <RenameSessionAlert
        sessionTitle={renameTarget.title}
        pending={renamePending}
        error={renameError}
        onConfirm={(title) => void handleRenameConfirm(title)}
        onCancel={handleRenameCancel}
      />
    ) : null}
    {injectTarget ? (
      <InjectSessionAlert
        sessionTitle={injectTarget.title}
        pending={false}
        onConfirm={handleInjectConfirm}
        onCancel={() => setInjectTarget(null)}
      />
    ) : null}
    {workspaceAlert ? (
      <NewSessionWorkspaceAlert
        pending={workspacePending}
        onConfirmIsolated={() => void startIsolatedSession()}
        onConfirmReadOnly={() => void startReadOnlySession()}
        onCancel={() => setWorkspaceAlert(false)}
      />
    ) : null}
    {projectMenu ? (
      <ContextMenu
        position={{ x: projectMenu.x, y: projectMenu.y }}
        onClose={() => closeProjectMenu(true)}
        items={
          projectMenu.archived
            ? [
                {
                  key: "unarchive",
                  icon: <ArchiveRestore size={14} />,
                  label: t("navigation.projectMenu.unarchive"),
                  onSelect: handleMenuUnarchive,
                },
              ]
            : [
                {
                  key: "archive",
                  icon: <Archive size={14} />,
                  label: t("navigation.projectMenu.archive"),
                  onSelect: handleMenuArchive,
                },
              ]
        }
      />
    ) : null}
    {unarchiveTarget ? (
      <UnarchiveProjectAlert
        projectName={projectDisplayName(unarchiveTarget)}
        onConfirm={() => void handleUnarchiveConfirm(unarchiveTarget)}
        onCancel={() => setUnarchiveTarget(null)}
      />
    ) : null}
    </>
  );
}
