import { useState } from "react";
import { useT } from "@renderer/i18n/useT";
import { useLocaleTime } from "../time-format";
import type { FileChangeTimelineItem } from "../conversation-timeline";
import type { RenderItem } from "./timeline-grouping";
import { TimelineRenderList } from "./TimelineRenderList";

type TurnWorkRenderItem = Extract<RenderItem, { kind: "turn-work" }>;

export function TurnWorkItem({
  item,
  enter = false,
  onSubagentClick,
  onFileChangeActivate,
}: {
  item: TurnWorkRenderItem;
  enter?: boolean;
  onSubagentClick?: (subagentId: string) => void;
  onFileChangeActivate?: (item: FileChangeTimelineItem) => void;
}) {
  const t = useT();
  const { formatDuration } = useLocaleTime();
  const [expanded, setExpanded] = useState(false);
  return (
    <section
      className="turn-work"
      data-reason={item.endReason}
      data-expanded={expanded}
      data-enter={enter ? "true" : undefined}
    >
      <button
        type="button"
        className="turn-work-header"
        aria-expanded={expanded}
        onClick={() => setExpanded((v) => !v)}
      >
        <span className="turn-work-chevron" aria-hidden="true">▶</span>
        <span className="turn-work-label">{t("chat.turnWork.label")}</span>
        <span className="turn-work-duration">
          {t("chat.turnWork.duration", { duration: formatDuration(item.endedAt - item.startedAt) })}
        </span>
        {item.endReason !== "completed" && (
          <span className="turn-work-reason">{t(`chat.turnEnd.${item.endReason}`)}</span>
        )}
      </button>
      {expanded && (
        <div className="turn-work-body">
          <TimelineRenderList
            items={item.items}
            onSubagentClick={onSubagentClick}
            onFileChangeActivate={onFileChangeActivate}
          />
        </div>
      )}
    </section>
  );
}
