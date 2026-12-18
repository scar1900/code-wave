import { useT } from "@renderer/i18n/useT";
import type { TurnEndTimelineItem } from "../conversation-timeline";
import { useLocaleTime } from "../time-format";

export function TurnEndItem({
  item,
  enter = false,
}: {
  item: TurnEndTimelineItem;
  enter?: boolean;
}) {
  const t = useT();
  const { formatDuration, formatTime } = useLocaleTime();
  const label = t(`chat.turnEnd.${item.endReason}`);

  return (
    <div className="turn-end" data-reason={item.endReason} data-enter={enter ? "true" : undefined}>
      <span className="turn-end-line" aria-hidden="true" />
      <span className="turn-end-text">
        {t("chat.duration.turnEndSummary", {
          label,
          duration: formatDuration(item.endedAt - item.startedAt),
          time: formatTime(item.endedAt),
        })}
      </span>
    </div>
  );
}
