import { useT } from "@renderer/i18n/useT";
import { fileIconForPath } from "@renderer/features/navigation/project-files";
import type { ContextReadTimelineItem } from "../conversation-timeline";
import { PixelGauge } from "./PixelGauge";
import { pixelPhase, usePixelSettle } from "./use-pixel-settle";

export function ContextReadCard({ item }: { item: ContextReadTimelineItem }) {
  const t = useT();
  const icon = fileIconForPath(item.filePath);
  const running = item.completed !== true;
  const settle = usePixelSettle(pixelPhase(running, item.isError));
  return (
    <article
      className={["context-read-card", settle].filter(Boolean).join(" ")}
      data-error={item.isError}
      data-running={running ? "true" : undefined}
    >
      <header className="context-read-header">
        <span className="context-read-label">{t("chat.contextRead.reading")}</span>
        <span
          className={["file-icon", "context-read-icon", icon.className].filter(Boolean).join(" ")}
          aria-hidden
        >
          {icon.label}
        </span>
        <span className="context-read-path">{item.filePath}</span>
        <span className="context-read-range">{item.lineRange}</span>
        {item.readCount && item.readCount > 1 ? <span className="op-count-badge">×{item.readCount}</span> : null}
        {running ? <PixelGauge /> : null}
      </header>
      {item.isError && item.errorDetail ? (
        <p className="context-read-error">{item.errorDetail}</p>
      ) : null}
      {item.intent ? <p className="context-read-intent">{item.intent}</p> : null}
    </article>
  );
}
