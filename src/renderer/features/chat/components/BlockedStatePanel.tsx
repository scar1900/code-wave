import { useT } from "@renderer/i18n/useT";
import { useChatStore } from "../chat-store";
import { applyActiveModelThinkingLevel } from "../refresh-composer-catalog";

export function BlockedStatePanel() {
  const t = useT();
  const appPhase = useChatStore((s) => s.appPhase);
  const lastError = useChatStore((s) => s.lastError);
  const projectId = useChatStore((s) => s.projectId);
  const projectPath = useChatStore((s) => s.projectPath);
  const restoreTargetSessionFile = useChatStore((s) => s.restoreTargetSessionFile);
  const hasTimeline = useChatStore((s) => s.timeline.length > 0);

  if (appPhase === "ready" || appPhase === "streaming" || appPhase === "awaiting-approval") {
    return null;
  }

  const isRuntimeError = appPhase === "runtime-error";
  const errorSummary = lastError?.split("\n").find((line) => line.trim().length > 0) ?? null;

  const retryRestore = async () => {
    if (!projectPath || !projectId || !restoreTargetSessionFile) {
      return;
    }
    useChatStore.getState().setAppPhase("session-restoring");
    await window.codeWave.initializeRuntime({
      projectPath,
      projectId,
      restoreSessionFile: restoreTargetSessionFile,
    });
  };

  const startNewSession = async () => {
    if (!projectPath || !projectId) {
      return;
    }
    const store = useChatStore.getState();
    store.beginNewSessionTransition();
    const result = await window.codeWave.startNewSession();
    if (!result.ok) {
      const failStore = useChatStore.getState();
      failStore.setRuntimeState("error");
      failStore.setAppPhase("runtime-error");
      failStore.setLastError(result.reason);
      return;
    }
    // Same race as ProjectRail.handleNewChat: the bootstrap session-opened/
    // status:ready events fire before switchActive flips the active handle, so
    // ChatPage's handle guard drops them. Set ready explicitly on IPC success.
    store.setRuntimeState("ready");
    store.setAppPhase("ready");
    void applyActiveModelThinkingLevel();
  };

  return (
    <section
      className={[
        "panel",
        "blocked-state",
        isRuntimeError && hasTimeline ? "blocked-state-inline" : "",
      ].filter(Boolean).join(" ")}
    >
      <div className="blocked-state-title">{t(`status.appPhase.${appPhase}`)}</div>
      {errorSummary ? <div className="blocked-state-copy">{errorSummary}</div> : null}
      {lastError ? (
        <details className="blocked-state-details">
          <summary>{t("chat.recovery.viewErrorDetail")}</summary>
          <pre className="blocked-state-detail-text">{lastError}</pre>
        </details>
      ) : null}
      <div className="blocked-state-actions">
        {appPhase === "restore-failed" ? (
          <>
            <button className="button" type="button" onClick={() => void retryRestore()}>
              {t("chat.recovery.retryRestore")}
            </button>
            <button className="button button-secondary" type="button" onClick={() => void startNewSession()}>
              {t("chat.recovery.startNewSession")}
            </button>
          </>
        ) : null}
        {appPhase === "runtime-error" && projectPath && projectId ? (
          <button className="button button-secondary" type="button" onClick={() => void startNewSession()}>
            {t("chat.recovery.startNewSession")}
          </button>
        ) : null}
      </div>
    </section>
  );
}
