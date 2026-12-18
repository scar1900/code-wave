import { useCallback } from "react";
import { useChatStore } from "@renderer/features/chat/chat-store";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";
import { type RuntimeHandle } from "@shared/contracts/ipc";
import { refreshComposerCatalog } from "@renderer/features/chat/refresh-composer-catalog";

export function useReopenProject() {
  return useCallback(async (projectPath: string, projectId: string, targetHandle?: RuntimeHandle) => {
    const store = useChatStore.getState();
    store.beginProjectSwitch(projectId, projectPath);

    const openResult = await window.codeWave.openRecentProject(projectPath);
    if (!openResult.ok) {
      return;
    }

    const directory = await window.codeWave.getModelDirectory();
    const activeProvider = directory.activeModelRef
      ? directory.providers.find(
          (provider) => provider.id === directory.activeModelRef?.providerId,
        )
      : null;
    const activeModel = activeProvider?.models.find(
      (model) => model.id === directory.activeModelRef?.modelId,
    );

    useChatStore.getState().setModelDirectoryStatus({
      modelDirectoryConfigured: directory.isConfigured,
      activeModelLabel:
        activeProvider && activeModel
          ? `${activeProvider.label}/${activeModel.modelLabel}`
          : null,
    });

    if (!directory.isConfigured) {
      useChatStore.getState().setAppPhase("provider-not-configured");
      useUiPreferencesStore.getState().setView("settings");
      return;
    }

    const runtimeResult = await window.codeWave.initializeRuntime({
      projectPath,
      projectId,
    });

    if (!runtimeResult.ok) {
      const failStore = useChatStore.getState();
      failStore.setRuntimeState("error");
      failStore.setLastError(runtimeResult.detail ?? runtimeResult.reason);
      failStore.setAppPhase(
        runtimeResult.reason === "restore-failed" ? "restore-failed" : "runtime-error",
      );
      if (runtimeResult.reason === "provider-not-configured") {
        useUiPreferencesStore.getState().setView("settings");
      }
      return;
    }

    const readyStore = useChatStore.getState();
    readyStore.setSessionListLoading(true);
    const sessionsResult = await window.codeWave.listProjectSessions({
      projectPath,
      projectId,
      currentSessionFile: null,
    });
    if (sessionsResult.ok) {
      useChatStore.getState().setSessionList(sessionsResult.sessions);
    } else {
      useChatStore.getState().setSessionListError(sessionsResult.reason);
    }

    useChatStore.getState().setRuntimeState("ready");

    // Refresh recent projects list after reopening a project
    window.codeWave
      .getRecentProjects()
      .then((p) => useChatStore.getState().setRecentProjects(p))
      .catch(() => {});
    useChatStore.getState().setAppPhase("ready");

    await refreshComposerCatalog();
    if (targetHandle) {
      const focusResult = await window.codeWave.setActiveRuntime(targetHandle);
      if (focusResult.ok) {
        const statuses = await window.codeWave.listRuntimeStatuses();
        const targetStatus = statuses.find((s) => s.handle === targetHandle);
        if (targetStatus) {
          useChatStore.getState().setActiveSession(targetHandle, targetStatus);
        }
      }
    }
  }, []);
}
