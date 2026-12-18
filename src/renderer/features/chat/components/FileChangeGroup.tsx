import { useMemo, useState } from "react";
import { useT } from "@renderer/i18n/useT";
import type { FileChangeTimelineItem } from "../conversation-timeline";
import {
  dedupeFileChangeItems,
  getFileChangeGroupStats,
} from "./timeline-grouping";
import { FileChangeRow } from "./FileChangeRow";
import { PixelGauge } from "./PixelGauge";
import { pixelPhase, usePixelSettle } from "./use-pixel-settle";

export function FileChangeGroup({
  items,
  enter = false,
  onActivate,
}: {
  items: FileChangeTimelineItem[];
  enter?: boolean;
  onActivate?: (item: FileChangeTimelineItem) => void;
}) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  const deduped = useMemo(() => dedupeFileChangeItems(items), [items]);
  const stats = useMemo(() => getFileChangeGroupStats(deduped), [deduped]);

  const summary = useMemo(() => {
    const parts: string[] = [];
    if (stats.added > 0) {
      parts.push(t("chat.fileChangeGroup.addedFiles", { count: stats.added }));
    }
    if (stats.modified > 0) {
      parts.push(t("chat.fileChangeGroup.editedFiles", { count: stats.modified }));
    }
    if (stats.deleted > 0) {
      parts.push(t("chat.fileChangeGroup.deletedFiles", { count: stats.deleted }));
    }
    return parts.join(" · ");
  }, [t, stats]);

  const running = items.some((item) => item.completed !== true);
  const hasError = items.some((item) => item.isError);
  const settle = usePixelSettle(pixelPhase(running, hasError));

  return (
    <article
      className="file-change-group"
      data-running={running ? "true" : undefined}
      data-enter={enter ? "true" : undefined}
    >
      <header
        className={["file-change-group-header", settle].filter(Boolean).join(" ")}
        role="button"
        tabIndex={0}
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            setExpanded((value) => !value);
          }
        }}
      >
        <span className="file-change-group-arrow" aria-hidden>
          {expanded ? "▼" : "▶"}
        </span>
        <span className="file-change-group-label">{summary}</span>
        {running ? <PixelGauge /> : null}
      </header>
      {expanded && (
        <div className="file-change-group-body">
          {deduped.map((item) => (
            <FileChangeRow key={item.id} item={item} onActivate={onActivate} />
          ))}
        </div>
      )}
    </article>
  );
}
