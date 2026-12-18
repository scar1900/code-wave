import { useEffect, useRef } from "react";
import { useT } from "@renderer/i18n/useT";
import { ContentFindBar } from "./ContentFindBar";
import { useWebPreviewFind } from "./use-inspector-find";

/**
 * Top-level view for the fullscreen preview BrowserWindow. The main process
 * loads this renderer with `?code-wave-preview-id=<previewId>` and mounts the
 * native WebContentsView below this component's toolbar; we report the host
 * element's bounds so the native view can be sized/positioned to match.
 */
export function PreviewWindow({ previewId }: { previewId: string }) {
  const t = useT();
  const hostRef = useRef<HTMLDivElement | null>(null);
  const find = useWebPreviewFind(previewId);
  const findAnnouncement = !find.query.trim()
    ? ""
    : find.matchCount === 0
      ? t("chat.inspector.findEmpty")
      : t("chat.inspector.findCount", {
          current: Math.max(1, find.ordinal),
          total: find.matchCount,
        });

  // Report the host element's on-screen bounds to the main process so the
  // native WebContentsView can be sized/positioned underneath it.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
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
  }, [previewId]);

  // Reflect activation to the main process on mount, and deactivate on
  // unmount (e.g. when the preview window closes).
  useEffect(() => {
    void window.codeWave
      .setWebPreviewActive({ previewId, active: true, elementPickerEnabled: false })
      .catch(() => {
        // Activation reporting is best-effort.
      });
    return () => {
      void window.codeWave
        .setWebPreviewActive({ previewId, active: false, elementPickerEnabled: false })
        .catch(() => {
          // Deactivation reporting is best-effort.
        });
    };
  }, [previewId]);

  const exitLabel = t("chat.inspector.webExitFullscreen");

  return (
    <div className="preview-window">
      <div className="preview-window-toolbar">
        <span className="preview-window-title">{previewId}</span>
        <button
          type="button"
          className="preview-window-button"
          title={exitLabel}
          aria-label={exitLabel}
          onClick={() => {
            void window.codeWave.setWebPreviewFullscreen({ previewId, fullscreen: false }).catch(() => {
              // Exiting fullscreen is best-effort.
            });
          }}
        >
          <svg
            viewBox="0 0 24 24"
            width="14"
            height="14"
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
        </button>
      </div>
      {find.open ? (
        <div className="inspector-find-row">
          <ContentFindBar
            query={find.query}
            focusNonce={find.focusNonce}
            announcement={findAnnouncement}
            placeholder={t("chat.inspector.findPlaceholder")}
            closeLabel={t("chat.inspector.findClose")}
            onQueryChange={find.onQueryChange}
            onCycle={find.onCycle}
            onClose={find.onClose}
          />
        </div>
      ) : null}
      <div className="preview-window-host" ref={hostRef} />
    </div>
  );
}
