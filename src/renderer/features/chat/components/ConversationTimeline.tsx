import { useMemo } from "react";
import { ThinkingIndicator } from "./ThinkingIndicator";
import { TimelineRenderList } from "./TimelineRenderList";
import { useEnteringIds } from "./timeline-enter";
import { groupTimelineForRender } from "./timeline-grouping";
import type { FileChangeTimelineItem, TimelineItem } from "../conversation-timeline";
import type { RuntimeState } from "@shared/contracts/ipc";

export function ConversationTimeline({
  timeline,
  runtimeState,
  onSubagentClick,
  onFileChangeActivate,
}: {
  timeline: TimelineItem[];
  runtimeState?: RuntimeState;
  onSubagentClick?: (subagentId: string) => void;
  onFileChangeActivate?: (item: FileChangeTimelineItem) => void;
}) {
  // groupTimelineForRender must re-run on every timeline change, including
  // text-delta updates — its RenderItem for messages holds a direct reference
  // to the timeline item, so a stale cache would feed MessageItem an old text
  // and the memo comparator would skip the render. The O(n) pass is not the
  // CPU hot path (appendAssistantDelta and MessageItem memo handle that).
  const items = useMemo(() => groupTimelineForRender(timeline), [timeline]);
  const enteringIds = useEnteringIds(timeline, runtimeState);

  const showIndicator = useMemo(() => {
    if (runtimeState !== "streaming") return false;
    let lastUserIndex = -1;
    for (let i = timeline.length - 1; i >= 0; i--) {
      const item = timeline[i];
      if (item.kind === "message" && item.role === "user") {
        lastUserIndex = i;
        break;
      }
    }
    return lastUserIndex >= 0 && lastUserIndex === timeline.length - 1;
  }, [runtimeState, timeline]);

  return (
    <>
      <TimelineRenderList
        items={items}
        enteringIds={enteringIds}
        onSubagentClick={onSubagentClick}
        onFileChangeActivate={onFileChangeActivate}
      />
      {showIndicator && <ThinkingIndicator />}
    </>
  );
}