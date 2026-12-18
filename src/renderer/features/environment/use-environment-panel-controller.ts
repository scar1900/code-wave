import { useEffect } from "react";
import { useChatStore } from "@renderer/features/chat/chat-store";

export function useEnvironmentPanelController() {
  const projectPath = useChatStore((state) => state.projectPath);
  const runtimeState = useChatStore((state) => state.runtimeState);
  const currentSessionId = useChatStore((state) => state.currentSessionId);
  const hideAt = useChatStore((state) => state.environmentPanel.subagents.hideAt);
  const setGitBranchLoading = useChatStore((state) => state.setGitBranchLoading);
  const setGitBranchResult = useChatStore((state) => state.setGitBranchResult);
  const expireEnvironmentPanelState = useChatStore((state) => state.expireEnvironmentPanelState);

  useEffect(() => {
    if (!projectPath) return;

    let cancelled = false;
    setGitBranchLoading();
    void window.codeWave.getCurrentGitBranch({ projectPath }).then((result) => {
      if (!cancelled) {
        setGitBranchResult(result);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [projectPath, runtimeState, currentSessionId, setGitBranchLoading, setGitBranchResult]);

  useEffect(() => {
    if (!hideAt) return;

    const timeout = window.setTimeout(() => {
      expireEnvironmentPanelState();
    }, Math.max(0, hideAt - Date.now()));

    return () => window.clearTimeout(timeout);
  }, [hideAt, expireEnvironmentPanelState]);
}
