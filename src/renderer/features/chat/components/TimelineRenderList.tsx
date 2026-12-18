import { CompressionBoundaryItem } from "./CompressionBoundaryItem";
import { FileChangeGroup } from "./FileChangeGroup";
import { FileChangeSummary } from "./FileChangeSummary";
import { MessageImage } from "./MessageImage";
import { MessageItem } from "./MessageItem";
import { SkillStateItem } from "./SkillStateItem";
import { SubagentCard } from "./SubagentCard";
import { ThinkingPreview } from "./ThinkingPreview";
import { ToolCallGroup } from "./ToolCallGroup";
import { TurnEndItem } from "./TurnEndItem";
import { TurnWorkItem } from "./TurnWorkItem";
import type { RenderItem } from "./timeline-grouping";
import { enterIdForRenderItem } from "./timeline-enter";
import type { FileChangeTimelineItem } from "../conversation-timeline";

export function TimelineRenderList({
  items,
  enteringIds,
  onSubagentClick,
  onFileChangeActivate,
}: {
  items: RenderItem[];
  enteringIds?: ReadonlySet<string>;
  onSubagentClick?: (subagentId: string) => void;
  onFileChangeActivate?: (item: FileChangeTimelineItem) => void;
}) {
  return (
    <>
      {items.map((renderItem) => {
        const enter = enteringIds?.has(enterIdForRenderItem(renderItem)) ?? false;
        switch (renderItem.kind) {
          case "message":
            return <MessageItem key={renderItem.item.id} item={renderItem.item} enter={enter} />;
          case "thinking":
            return <ThinkingPreview key={renderItem.item.id} item={renderItem.item} enter={enter} />;
          case "tool-group":
            return (
              <ToolCallGroup
                key={renderItem.items[0].id}
                items={renderItem.items}
                enter={enter}
              />
            );
          case "file-change-group":
            return (
              <FileChangeGroup
                key={renderItem.items[0].id}
                items={renderItem.items}
                enter={enter}
                onActivate={onFileChangeActivate}
              />
            );
          case "file-change-summary":
            return (
              <FileChangeSummary
                key={`file-change-summary:${renderItem.keyId}`}
                groups={renderItem.groups}
                enter={enter}
                onActivate={onFileChangeActivate}
              />
            );
          case "subagent":
            return (
              <SubagentCard
                key={renderItem.item.id}
                item={renderItem.item}
                enter={enter}
                onActivate={onSubagentClick}
              />
            );
          case "compression-boundary":
            return (
              <CompressionBoundaryItem
                key={renderItem.item.id}
                item={renderItem.item}
                enter={enter}
              />
            );
          case "turn-end":
            return <TurnEndItem key={renderItem.item.id} item={renderItem.item} enter={enter} />;
          case "turn-work":
            return (
              <TurnWorkItem
                key={renderItem.keyId}
                item={renderItem}
                enter={enter}
                onSubagentClick={onSubagentClick}
                onFileChangeActivate={onFileChangeActivate}
              />
            );
          case "image":
            return <MessageImage key={renderItem.item.id} item={renderItem.item} enter={enter} />;
          case "skill-state":
            return <SkillStateItem key={renderItem.item.id} item={renderItem.item} enter={enter} />;
        }
      })}
    </>
  );
}
