import { useEffect, useRef } from "react";
import { useInspectorStore } from "./inspector-store";

export function useInspectorController(projectPath: string | null) {
  const prevProjectPath = useRef<string | null>(null);

  useEffect(() => {
    if (prevProjectPath.current !== projectPath) {
      prevProjectPath.current = projectPath;
      useInspectorStore.getState().resetForProject(projectPath);
      if (projectPath) {
        useInspectorStore.getState().loadProjectDiff(projectPath);
      }
    }
  }, [projectPath]);

  // Refresh diff every time the inspector opens — the working tree may have
  // changed externally since the last load, and a stale "ready" diff would
  // otherwise hide real changes until a project switch forces a reset. Skip
  // only when a load for the same project is already in flight; its result
  // will be fresh.
  const prevIsOpenRef = useRef(false);
  const isOpen = useInspectorStore((s) => s.isOpen);
  useEffect(() => {
    const justOpened = isOpen && !prevIsOpenRef.current;
    prevIsOpenRef.current = isOpen;
    if (justOpened && projectPath) {
      const diff = useInspectorStore.getState().diff;
      const isLoadingSameProject =
        diff.status === "loading" && diff.projectPath === projectPath;
      if (!isLoadingSameProject) {
        useInspectorStore.getState().loadProjectDiff(projectPath);
      }
    }

    // Refresh the active tab when the inspector opens so the preview matches
    // the current disk/web state. Skip only when the active file is already
    // mid-read (openFilePreview just kicked it off) to avoid double-reading.
    if (justOpened) {
      const s = useInspectorStore.getState();
      const activeFile = s.fileTabs.find((t) => t.id === s.activeTabId);
      if (!activeFile || activeFile.content.status !== "loading") {
        s.activateTab(s.activeTabId);
      }
    }
  }, [isOpen, projectPath]);
}
