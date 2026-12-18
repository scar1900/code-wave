import { useEffect, useRef, useState } from "react";
import { useT } from "@renderer/i18n/useT";
import { useChatStore } from "@renderer/features/chat/chat-store";
import { appendTextToComposerDraft } from "@renderer/features/chat/composer-state";
import { useInspectorStore, type InspectorWebTab } from "./inspector-store";

// Lucide-style Maximize2: corners expanding outward.
export function FullscreenExpandIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M8 3H5a2 2 0 0 0-2 2v3" />
      <path d="M21 8V5a2 2 0 0 0-2-2h-3" />
      <path d="M3 16v3a2 2 0 0 0 2 2h3" />
      <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
    </svg>
  );
}

// Lucide-style Minimize2: corners collapsing inward.
export function FullscreenCollapseIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M8 3v3a2 2 0 0 1-2 2H3" />
      <path d="M21 8h-3a2 2 0 0 1-2-2V3" />
      <path d="M3 16h3a2 2 0 0 1 2 2v3" />
      <path d="M16 21v-3a2 2 0 0 1 2-2h3" />
    </svg>
  );
}

// Pixel-arrow nav glyph from the design mock (code-wave-ui/index.html:4235).
function PixelArrowIcon({ flipped = false }: { flipped?: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      style={flipped ? { transform: "scaleX(-1)" } : undefined}
      aria-hidden="true"
    >
      <path
        fill="currentColor"
        d="M6 3h3v3H6z M9 6h3v3H9z M12 9h3v3h-3z M12 12h3v3h-3z M9 15h3v3H9z M6 18h3v3H6z"
      />
    </svg>
  );
}

// Arc-arrow reload glyph (code-wave-ui/index.html:4241).
function ReloadIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
      <path d="M21 3v5h-5" />
    </svg>
  );
}

// Globe glyph for the readonly address and the empty state (index.html:4244).
function GlobeIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z" />
      <path d="M3 12h18" />
      <path d="M12 3a13.5 13.5 0 0 1 0 18 13.5 13.5 0 0 1 0-18Z" />
    </svg>
  );
}

// Crosshair picker glyph (index.html:4248).
function CrosshairIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="currentColor"
        d="M11 2h2v6h-2z M11 16h2v6h-2z M2 11h6v2H2z M16 11h6v2h-6z M10 10h4v4h-4z"
      />
    </svg>
  );
}

// Pulse diagnostics glyph (index.html:4252).
function PulseIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="currentColor"
        d="M2 11h5l2-6 4 14 3-8h6v2h-4.8l-1.2 3.4L11 3 9.2 13H2z"
      />
    </svg>
  );
}

export function WebPreview({ tab, isVisible }: { tab: InspectorWebTab; isVisible: boolean }) {
  const t = useT();
  const [address, setAddress] = useState(tab.snapshot?.url ?? "");
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [pickerNotice, setPickerNotice] = useState<string | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const previewIdRef = useRef(tab.previewId);

  useEffect(() => {
    setAddress(tab.snapshot?.url ?? "");
  }, [tab.snapshot?.url]);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) clearTimeout(noticeTimerRef.current);
    };
  }, []);

  const isReady = tab.status === "ready" && tab.snapshot !== null;

  // Keep the latest previewId so the unmount-only effect can deactivate the
  // view that was actually showing when this component tears down.
  useEffect(() => {
    previewIdRef.current = tab.previewId;
  }, [tab.previewId]);

  // Report the host element's on-screen bounds to the main process so the
  // native WebContentsView can be sized/positioned underneath it.
  useEffect(() => {
    const host = hostRef.current;
    const previewId = tab.previewId;
    // While detached in the fullscreen window the host is unmounted and the
    // standalone window owns the view, so nothing is reported here.
    if (!host || !previewId || tab.isFullscreen) return;
    const report = () => {
      const rect = host.getBoundingClientRect();
      const bounds = {
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      };
      void window.codeWave.setWebPreviewBounds({ previewId, bounds }).catch(() => {
        // Bounds reporting is best-effort.
      });
    };
    const observer = new ResizeObserver(report);
    observer.observe(host);
    report();
    return () => observer.disconnect();
  }, [tab.previewId, tab.isFullscreen]);

  // Reflect visibility/activation and picker state to the main process.
  useEffect(() => {
    const previewId = tab.previewId;
    if (!previewId) return;
    // While detached in the fullscreen window the sidebar view is inactive and
    // the element picker is not offered there.
    const active = isReady && isVisible && !tab.isFullscreen;
    void window.codeWave
      .setWebPreviewActive({
        previewId,
        active,
        elementPickerEnabled: tab.isFullscreen ? false : tab.elementPickerEnabled,
      })
      .catch(() => {
        // Activation reporting is best-effort.
      });
  }, [isReady, isVisible, tab.previewId, tab.elementPickerEnabled, tab.isFullscreen]);

  // On unmount, report the view as inactive.
  useEffect(() => {
    return () => {
      const previewId = previewIdRef.current;
      if (!previewId) return;
      void window.codeWave
        .setWebPreviewActive({ previewId, active: false, elementPickerEnabled: false })
        .catch(() => {
          // Deactivation reporting is best-effort.
        });
    };
  }, []);

  // Consume a one-shot element-picker result delivered through the store.
  useEffect(() => {
    if (!tab.lastPickedElement) return;
    const descriptionText = tab.lastPickedElement.text;
    void navigator.clipboard.writeText(descriptionText).catch(() => {
      // Clipboard is best-effort; never block composer insertion on it.
    });
    const chat = useChatStore.getState();
    chat.setComposerDraft(appendTextToComposerDraft(chat.composerDraft, descriptionText));
    showNotice(t("chat.inspector.webPicked"));
    useInspectorStore.getState().acknowledgeElementPick(tab.id);
  }, [tab.id, tab.lastPickedElement]);

  function showNotice(message: string): void {
    setPickerNotice(message);
    if (noticeTimerRef.current !== null) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setPickerNotice(null), 2000);
  }

  function handleAddressSubmit(e: React.FormEvent): void {
    e.preventDefault();
    const nextUrl = address.trim();
    if (!nextUrl) return;
    useInspectorStore.getState().submitWebTabAddress(tab.id, nextUrl);
  }

  function handleControl(action: "back" | "forward" | "reload"): void {
    void useInspectorStore.getState().controlWebTab(tab.id, action);
  }

  function handleTogglePicker(): void {
    useInspectorStore.getState().setElementPickerEnabled(tab.id, !tab.elementPickerEnabled);
  }

  function handleRetry(): void {
    const state = useInspectorStore.getState();
    state.closeWebTab(tab.id);
    if (tab.source.kind === "local-html") {
      state.openLocalHtmlPreview({
        projectPath: tab.source.projectPath,
        filePath: tab.source.filePath,
      });
    } else {
      state.openWebPreview(tab.source.url);
    }
  }

  function handleClose(): void {
    useInspectorStore.getState().closeWebTab(tab.id);
  }

  return (
    <div className="web-preview">
      <div className="web-preview-pane-header">
        <span className="web-preview-pane-title">
          {tab.source.kind === "web-url" ? t("chat.inspector.webPaneTitle") : tab.label}
        </span>
        <span className="web-preview-pane-meta">
          {tab.source.kind === "web-url"
            ? t("chat.inspector.webPaneMeta")
            : t("chat.inspector.htmlPaneMeta")}
        </span>
      </div>
      <form className="web-preview-toolbar" onSubmit={handleAddressSubmit}>
        <div className="web-preview-nav">
          <button
            type="button"
            className="web-preview-button"
            disabled={!isReady || !(tab.snapshot?.canGoBack ?? false)}
            onClick={() => handleControl("back")}
            title={t("chat.inspector.webBack")}
            aria-label={t("chat.inspector.webBack")}
          >
            <PixelArrowIcon flipped />
          </button>
          <button
            type="button"
            className="web-preview-button"
            disabled={!isReady || !(tab.snapshot?.canGoForward ?? false)}
            onClick={() => handleControl("forward")}
            title={t("chat.inspector.webForward")}
            aria-label={t("chat.inspector.webForward")}
          >
            <PixelArrowIcon />
          </button>
          <button
            type="button"
            className="web-preview-button"
            disabled={!isReady}
            onClick={() => handleControl("reload")}
            title={t("chat.inspector.webReload")}
            aria-label={t("chat.inspector.webReload")}
          >
            <ReloadIcon />
          </button>
        </div>
        {tab.source.kind === "web-url" ? (
          <input
            className="web-preview-address"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder={t("chat.inspector.webAddressSearchPlaceholder")}
            spellCheck={false}
          />
        ) : (
          <div className="web-preview-address-readonly">
            <GlobeIcon />
            <span>{tab.snapshot?.url ?? tab.source.filePath}</span>
          </div>
        )}
        <div className="web-preview-actions">
          <button
            type="button"
            className={`web-preview-button action ${tab.elementPickerEnabled ? "active" : ""}`}
            disabled={!isReady}
            onClick={handleTogglePicker}
            aria-pressed={tab.elementPickerEnabled}
            title={t("chat.inspector.webTogglePicker")}
          >
            <CrosshairIcon />
            {t("chat.inspector.webTogglePicker")}
          </button>
          <button
            type="button"
            className={`web-preview-button action ${showDiagnostics ? "active" : ""}`}
            disabled={!isReady}
            onClick={() => setShowDiagnostics((v) => !v)}
            aria-expanded={showDiagnostics}
            title={t("chat.inspector.webDiagnostics")}
          >
            <PulseIcon />
            {t("chat.inspector.webDiagnostics")}
          </button>
        </div>
      </form>

      <div className="web-preview-body">
        {tab.status === "empty" ? (
          <div className="web-preview-empty">
            <GlobeIcon />
            <span>{t("chat.inspector.webEmptyPlaceholder")}</span>
          </div>
        ) : tab.status === "loading" || (tab.status === "ready" && tab.snapshot === null) ? (
          <div className="file-preview-loading" role="status">
            {t("chat.inspector.loading")}
          </div>
        ) : tab.status === "error" ? (
          <div className="web-preview-error" role="alert">
            <p className="web-preview-error-reason">{tab.errorReason ?? "unknown"}</p>
            <div className="web-preview-error-actions">
              <button type="button" className="btn-secondary btn-sm" onClick={handleRetry}>
                {t("chat.inspector.retry")}
              </button>
              <button type="button" className="btn-secondary btn-sm" onClick={handleClose}>
                {t("chat.inspector.webClose")}
              </button>
            </div>
          </div>
        ) : tab.snapshot !== null ? (
          tab.isFullscreen ? (
            <div className="web-preview-detached">{t("chat.inspector.webExitFullscreen")}</div>
          ) : (
            <div className="web-preview-host" ref={hostRef} />
          )
        ) : null}
        {pickerNotice !== null && (
          <div className="web-preview-notice" role="status">
            {pickerNotice}
          </div>
        )}
      </div>

      {showDiagnostics && (
        <div className="web-preview-diagnostics">
          <h4>{t("chat.inspector.webConsoleErrors")}</h4>
          {tab.consoleEntries.length === 0 ? (
            <p className="web-preview-diagnostics-empty">{t("chat.inspector.webNoConsoleEntries")}</p>
          ) : (
            <ul>
              {tab.consoleEntries.map((entry, i) => (
                <li key={i} className={`web-preview-console-${entry.level}`}>
                  {entry.text}
                </li>
              ))}
            </ul>
          )}
          <h4>{t("chat.inspector.webNetworkFailures")}</h4>
          {tab.networkFailures.length === 0 ? (
            <p className="web-preview-diagnostics-empty">{t("chat.inspector.webNoNetworkFailures")}</p>
          ) : (
            <ul>
              {tab.networkFailures.map((failure, i) => (
                <li key={i}>
                  {failure.method} {failure.url}
                  {failure.errorText ? ` — ${failure.errorText}` : ""}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
