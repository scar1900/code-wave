import { useEffect } from "react";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";
import { ChatPage } from "@renderer/features/chat/ChatPage";
import { PreviewWindow } from "@renderer/features/inspector/PreviewWindow";
import "./app.css";

// The main process loads this renderer inside the fullscreen preview window
// with `?code-wave-preview-id=<previewId>`; read it once at module scope.
const previewId = new URLSearchParams(window.location.search).get("code-wave-preview-id");

export function App() {
  const view = useUiPreferencesStore((s) => s.view);

  useEffect(() => {
    if (view === "chat" || view === "settings" || view === "marketplace") {
      void window.codeWave.setUiPreferences({ lastView: view });
    }
  }, [view]);

  if (previewId) {
    return <PreviewWindow previewId={previewId} />;
  }

  return <ChatPage />;
}
