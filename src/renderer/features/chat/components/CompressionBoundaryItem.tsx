import { useChatStore } from "../chat-store";
import { useT } from "@renderer/i18n/useT";
import type { CompressionBoundaryTimelineItem } from "../conversation-timeline";
import { PixelDots } from "./PixelDots";

export function CompressionBoundaryItem({
  item,
  enter = false,
}: {
  item: CompressionBoundaryTimelineItem;
  enter?: boolean;
}) {
  const t = useT();
  const isCompressing = useChatStore((s) => s.isCompressing);

  const handleRetry = () => {
    if (isCompressing) return;
    const handle = useChatStore.getState().activeSessionHandle;
    if (!handle) return;
    void window.codeWave.compressContext(handle).then((result) => {
      if (result.ok) return;
      if (result.reason === "empty-history") {
        useChatStore
          .getState()
          .setComposerCatalogError(t("chat.composer.contextUsage.emptyHistory"));
      } else if (result.reason === "runtime-not-ready") {
        useChatStore.getState().setComposerCatalogError(result.reason);
      }
    });
  };

  return (
    <div
      className="compression-boundary"
      data-status={item.status}
      data-enter={enter ? "true" : undefined}
    >
      <div className="compression-boundary-line" aria-hidden="true" />
      {item.status === "compressing" ? (
        <div className="compression-boundary-status thinking-indicator" role="status">
          <PixelDots />
          <span className="pixel-status-label">
            {t("chat.composer.contextUsage.boundary.compressing")}
          </span>
        </div>
      ) : null}
      {item.status === "failed" ? (
        <div className="compression-boundary-status compression-boundary-status--failed" role="alert">
          <span>
            {t("chat.composer.contextUsage.boundary.failedPrefix")}{item.errorMessage ?? ""}
          </span>
          <button
            type="button"
            className="compression-boundary-retry"
            disabled={isCompressing}
            onClick={handleRetry}
          >
            {t("chat.composer.contextUsage.boundary.retry")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
