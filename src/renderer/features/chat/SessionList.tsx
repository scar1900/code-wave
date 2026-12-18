import { useMemo } from "react";
import type { AppPhase, RuntimeState, SessionListItem } from "@shared/contracts/ipc";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";
import {
  canStartNewRunning,
  isSessionRunning,
} from "./chat-store";

type RuntimeStatus = {
  runtimeState: RuntimeState;
  appPhase: AppPhase;
};

type SessionListProps = {
  sessions: SessionListItem[];
  activeSessionId: string | null;
  onSelectSession: (
    session: SessionListItem,
    mode: "restore" | "readonly" | "focus",
  ) => void;
  onStartNewSession: () => void;
  runningStates: RuntimeStatus[];
  runningSessionIds?: readonly string[];
  sessionRuntimeStates?: Record<string, RuntimeStatus | undefined>;
};

const COPY = {
  "zh-CN": {
    active: "活跃会话",
    history: "历史会话",
    newSession: "新建会话",
    readonly: "只读查看",
    limitReached: "并行会话最多 3 个，请先结束一个正在运行的会话。",
  },
  "en-US": {
    active: "Active sessions",
    history: "History",
    newSession: "New session",
    readonly: "View only",
    limitReached: "Up to 3 sessions can run in parallel. End a running session first.",
  },
} as const;

function formatUpdatedAt(updatedAt: string, locale: "zh-CN" | "en-US"): string {
  const date = new Date(updatedAt);
  return Number.isNaN(date.getTime())
    ? updatedAt
    : date.toLocaleString(locale, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
}

function loadingStatus() {
  return (
    <svg
      aria-label="Running"
      className="session-list-spinner"
      viewBox="0 0 16 16"
      width="14"
      height="14"
      role="img"
    >
      <circle
        cx="8"
        cy="8"
        r="6"
        fill="none"
        opacity="0.25"
        stroke="currentColor"
        strokeWidth="2"
      />
      <path
        d="M8 2a6 6 0 0 1 6 6"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="2"
      >
        <animateTransform
          attributeName="transform"
          dur="0.8s"
          from="0 8 8"
          repeatCount="indefinite"
          to="360 8 8"
          type="rotate"
        />
      </path>
    </svg>
  );
}

export function SessionList({
  sessions,
  activeSessionId,
  onSelectSession,
  onStartNewSession,
  runningStates,
  runningSessionIds: providedRunningSessionIds,
  sessionRuntimeStates,
}: SessionListProps) {
  const locale = useUiPreferencesStore((state) => state.locale);
  const copy = COPY[locale];
  const runningSessionIds = useMemo(() => {
    if (providedRunningSessionIds) {
      return new Set(providedRunningSessionIds);
    }

    const ids = new Set<string>();

    for (const session of sessions) {
      const status = sessionRuntimeStates?.[session.sessionId];
      if (status && isSessionRunning(status)) {
        ids.add(session.sessionId);
      }
    }

    // L1 has one active runtime. Until per-session statuses are supplied, its
    // status belongs to the current session selected by the catalog.
    if (runningStates.some(isSessionRunning) && !sessionRuntimeStates) {
      const current = sessions.find((session) => session.isCurrent);
      if (current) ids.add(current.sessionId);
    }

    return ids;
  }, [providedRunningSessionIds, runningStates, sessionRuntimeStates, sessions]);

  const { activeSessions, historySessions } = useMemo(() => {
    const byUpdatedAtDescending = (a: SessionListItem, b: SessionListItem) =>
      (new Date(b.updatedAt).getTime() || 0) -
      (new Date(a.updatedAt).getTime() || 0);
    const sorted = [...sessions].sort(byUpdatedAtDescending);

    return {
      activeSessions: sorted.filter((session) =>
        runningSessionIds.has(session.sessionId),
      ),
      historySessions: sorted.filter(
        (session) => !runningSessionIds.has(session.sessionId),
      ),
    };
  }, [runningSessionIds, sessions]);

  function showLimitReached() {
    window.alert(copy.limitReached);
  }

  function handleStartNewSession() {
    if (!canStartNewRunning(runningStates)) {
      showLimitReached();
      return;
    }
    onStartNewSession();
  }

  function handleRestore(session: SessionListItem, isRunning: boolean) {
    if (isRunning) {
      onSelectSession(session, "focus");
      return;
    }
    if (!canStartNewRunning(runningStates)) {
      showLimitReached();
      return;
    }
    onSelectSession(session, "restore");
  }

  function renderSession(session: SessionListItem, isRunning: boolean) {
    const isActive = session.sessionId === activeSessionId ||
      (activeSessionId === null && session.isCurrent);

    return (
      <li key={session.sessionFile} className="session-list-entry">
        <button
          aria-current={isActive ? "page" : undefined}
          className={[
            "session-item",
            "session-list-select",
            isActive ? "active" : "",
            isRunning ? "session-list-running" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          type="button"
          onClick={() => handleRestore(session, isRunning)}
        >
          <span className="session-title-row">
            {isRunning ? loadingStatus() : null}
            <span className="session-title">{session.title}</span>
          </span>
          <span className="session-time">
            {formatUpdatedAt(session.updatedAt, locale)}
          </span>
        </button>
        {!isRunning ? (
          <button
            className="session-list-readonly"
            type="button"
            onClick={() => onSelectSession(session, "readonly")}
          >
            {copy.readonly}
          </button>
        ) : null}
      </li>
    );
  }

  return (
    <section aria-label={copy.history} className="session-list">
      <button className="nav-item" type="button" onClick={handleStartNewSession}>
        {copy.newSession}
      </button>
      {activeSessions.length > 0 ? (
        <section aria-labelledby="active-sessions-heading" className="session-list-section">
          <h2 className="sidebar-title" id="active-sessions-heading">
            {copy.active}
          </h2>
          <ul className="session-list-items" role="list">
            {activeSessions.map((session) => renderSession(session, true))}
          </ul>
        </section>
      ) : null}
      <section aria-labelledby="history-sessions-heading" className="session-list-section">
        <h2 className="sidebar-title" id="history-sessions-heading">
          {copy.history}
        </h2>
        {historySessions.length > 0 ? (
          <ul className="session-list-items" role="list">
            {historySessions.map((session) => renderSession(session, false))}
          </ul>
        ) : null}
      </section>
    </section>
  );
}

