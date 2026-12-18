import { useCallback } from "react";
import { useChatStore } from "../chat-store";
import { useT } from "@renderer/i18n/useT";
import { canSendRuntimeMessage } from "../runtime-readiness";

type ContextUsageOverlayProps = {
  onClose: () => void;
};

export function ContextUsageOverlay({ onClose }: ContextUsageOverlayProps) {
  const t = useT();
  const contextUsage = useChatStore((s) => s.contextUsage);
  const appPhase = useChatStore((s) => s.appPhase);
  const projectPath = useChatStore((s) => s.projectPath);
  const modelDirectoryConfigured = useChatStore((s) => s.modelDirectoryConfigured);

  const { usedTokens, totalTokens } = contextUsage;
  const isCompressing = useChatStore((s) => s.isCompressing);
  const percentage = totalTokens > 0 ? Math.round((usedTokens / totalTokens) * 100) : 0;
  const isIdle = canSendRuntimeMessage({ projectPath, modelDirectoryConfigured, appPhase });
  const busy = isCompressing;

  const handleCompress = useCallback(() => {
    if (!isIdle || isCompressing) return;
    const handle = useChatStore.getState().activeSessionHandle;
    if (!handle) return;
    onClose();
    void window.codeWave.compressContext(handle)
      .then((result) => {
        if (result.ok) return;
        const reason = result.reason === "empty-history"
          ? t("chat.composer.contextUsage.emptyHistory")
          : result.reason;
        useChatStore.getState().setComposerCatalogError(reason);
      })
      .catch((err: unknown) => {
        useChatStore.getState().setComposerCatalogError(
          err instanceof Error ? err.message : String(err),
        );
      });
  }, [isIdle, isCompressing, onClose, t]);

  const formatTokens = (n: number) => {
    if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
    return String(n);
  };

  return (
    <div
      className="context-usage-overlay"
      role="dialog"
      aria-modal="false"
      aria-label={t("chat.composer.contextUsage.title")}
    >
      <div className="context-usage-overlay-arrow" aria-hidden="true" />
      <div className="context-usage-overlay-header">
        <span className="context-usage-overlay-title">{t("chat.composer.contextUsage.title")}</span>
        <button
          type="button"
          className="context-usage-overlay-close"
          onClick={onClose}
          aria-label="关闭"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      </div>
      <div className="context-usage-overlay-body">
        <div className="context-usage-summary-row">
          <div className="context-usage-token-value">
            {formatTokens(usedTokens)} <span>/ {formatTokens(totalTokens)}</span>
          </div>
          <div className="context-usage-percentage-pill">{percentage}%</div>
        </div>
        <div className="context-usage-bar">
          <div
            className="context-usage-bar-fill"
            style={{ width: `${percentage}%` }}
          />
        </div>
      </div>
      <div className="context-usage-overlay-footer">
        <button
          type="button"
          className="sheet-btn ghost context-usage-compress-btn"
          onClick={handleCompress}
          disabled={!isIdle || busy}
          title={!isIdle ? t("chat.composer.contextUsage.compressDisabledTooltip") : undefined}
        >
          <span className="sheet-btn-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 8v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8" />
              <path d="m9 14 3-3 3 3" />
              <path d="M12 11v9" />
            </svg>
          </span>
          {busy
            ? t("chat.composer.contextUsage.compressing")
            : t("chat.composer.contextUsage.compress")}
        </button>
      </div>
    </div>
  );
}
