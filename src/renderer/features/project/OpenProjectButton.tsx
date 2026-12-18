import { useState } from "react";
import { useChatStore } from "@renderer/features/chat/chat-store";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";
import { useT } from "@renderer/i18n/useT";

export function OpenProjectButton() {
  const [isOpening, setIsOpening] = useState(false);
  const t = useT();

  async function handleOpenProject() {
    setIsOpening(true);

    try {
      const result = await window.codeWave.openProjectDirectory();
      if (!result.ok) {
        return;
      }

      const store = useChatStore.getState();
      store.beginProjectSwitch(null, result.projectPath);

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

      const status = await window.codeWave.getAppStatus();
      if (!status.projectId) {
        const failStore = useChatStore.getState();
        failStore.setRuntimeState("error");
        failStore.setLastError("No project ID returned");
        failStore.setAppPhase("runtime-error");
        useUiPreferencesStore.getState().setView("settings");
        return;
      }
      const projectId = status.projectId;

      const runtimeResult = await window.codeWave.initializeRuntime({
        projectPath: result.projectPath,
        projectId,
      });
      if (!runtimeResult.ok) {
        const failStore = useChatStore.getState();
        failStore.setRuntimeState("error");
        failStore.setLastError(runtimeResult.detail ?? runtimeResult.reason);
        failStore.setAppPhase("runtime-error");
        if (runtimeResult.reason === "provider-not-configured") {
          useUiPreferencesStore.getState().setView("settings");
        }
        return;
      }

      const readyStore = useChatStore.getState();
      readyStore.setRuntimeState("ready");
      window.codeWave
        .getRecentProjects()
        .then((p) => readyStore.setRecentProjects(p))
        .catch(() => {});
      readyStore.setAppPhase("ready");
    } finally {
      setIsOpening(false);
    }
  }

  return (
    <button className="btn-sm" type="button" onClick={() => void handleOpenProject()} disabled={isOpening}>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
        <path fillRule="evenodd" d="M0 2h6v1h2v1h8v10H0zM2 4v8h12V6H7V5H5V4z" />
      </svg>
      {isOpening ? `${t("navigation.openProject")}…` : t("navigation.openProject")}
    </button>
  );
}
