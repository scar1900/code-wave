// 时间线上 skill gate 状态的一行紧凑展示；discovered 已在 reducer 层过滤。
import type { SkillStateTimelineItem } from "../conversation-timeline";

function labelFor(item: SkillStateTimelineItem): string {
  switch (item.phase) {
    case "required":
      return `Required skill: ${item.skillName}`;
    case "loaded":
      return `Loaded skill: ${item.skillName}`;
    case "denied":
      return `Blocked ${item.toolName ?? "tool"}: load ${item.skillName} first`;
    case "stale":
      return `Skill changed: reload ${item.skillName}`;
    case "discovered":
      return `Discovered skill: ${item.skillName}`;
  }
}

export function SkillStateItem({
  item,
  enter = false,
}: {
  item: SkillStateTimelineItem;
  enter?: boolean;
}) {
  return (
    <div
      className="skill-state-item"
      data-phase={item.phase}
      data-enter={enter ? "true" : undefined}
      role="status"
    >
      <span className="skill-state-item-label">{labelFor(item)}</span>
    </div>
  );
}
