import type { FileChangeTimelineItem } from "../conversation-timeline";
import { FileChangeRow } from "./FileChangeRow";

export function FileChangeCard({
  item,
  onActivate,
}: {
  item: FileChangeTimelineItem;
  onActivate?: (item: FileChangeTimelineItem) => void;
}) {
  return (
    <article className="file-change-card" data-error={item.isError}>
      <FileChangeRow item={item} onActivate={onActivate} />
    </article>
  );
}
