import type {
  CompressionBoundaryTimelineItem,
  ContextReadTimelineItem,
  FileChangeTimelineItem,
  ImageTimelineItem,
  MessageTimelineItem,
  SkillStateTimelineItem,
  SubagentTimelineItem,
  ThinkingTimelineItem,
  TimelineItem,
  ToolCallTimelineItem,
  TurnEndTimelineItem,
} from "../conversation-timeline";
import {
  extractSubagentReportedFileChanges,
  summarizeFileChangeItems,
  type FileChangeSummaryGroup,
} from "../file-change-summary";
import type { TurnEndReason } from "@shared/contracts/ipc";

export type ToolLikeItem = ToolCallTimelineItem | ContextReadTimelineItem;

export type RenderItem =
  | { kind: "message"; item: MessageTimelineItem }
  | { kind: "thinking"; item: ThinkingTimelineItem }
  | { kind: "tool-group"; items: ToolLikeItem[] }
  | { kind: "file-change-group"; items: FileChangeTimelineItem[] }
  | { kind: "subagent"; item: SubagentTimelineItem }
  | { kind: "compression-boundary"; item: CompressionBoundaryTimelineItem }
  | { kind: "image"; item: ImageTimelineItem }
  | { kind: "skill-state"; item: SkillStateTimelineItem }
  | { kind: "file-change-summary"; keyId: string; groups: FileChangeSummaryGroup[] }
  | { kind: "turn-end"; item: TurnEndTimelineItem }
  | {
      kind: "turn-work";
      keyId: string;
      items: RenderItem[];
      startedAt: number;
      endedAt: number;
      endReason: TurnEndReason;
    }

export type ToolGroupCategory =
  | "read"
  | "bash"
  | "notifications"
  | "mcp"
  | "skill"
  | "subagent"
  | "default";

const CATEGORY_ORDER: ToolGroupCategory[] = [
  "read",
  "bash",
  "notifications",
  "mcp",
  "skill",
  "subagent",
  "default",
];

function categoryForTool(item: ToolLikeItem): ToolGroupCategory {
  const name = item.toolName;
  if (name === "read" || name === "glob" || name === "grep") return "read";
  if (name === "bash") return "bash";
  if (name === "notifications") return "notifications";
  if (name.startsWith("mcp__")) return "mcp";
  if (name === "skill") return "skill";
  if (name === "task") return "subagent";
  return "default";
}

export function groupTimelineForRender(
  timeline: TimelineItem[],
): RenderItem[] {
  const result: RenderItem[] = [];
  // File changes share one group across tool calls until a visible boundary.
  let phaseFcGroup: { kind: "file-change-group"; items: FileChangeTimelineItem[] } | null = null;
  // Per-turn state: a turn starts at a user message and ends at the next user
  // message, a compression boundary, or the end of the timeline. The file
  // change summary is pinned to its turn so it survives later turns instead
  // of only showing while the assistant reply is the last item.
  let turnHasUser = false;
  let turnFcItems: FileChangeTimelineItem[] = [];
  let turnSubagentReportedFileChanges: FileChangeTimelineItem[] = [];
  let turnLastMessage: MessageTimelineItem | null = null;

  function resetTurn(keepUser = false) {
    turnHasUser = keepUser ? turnHasUser : false;
    turnFcItems = [];
    turnSubagentReportedFileChanges = [];
    turnLastMessage = null;
  }

  // Emits the current turn's file change summary when the turn is complete:
  // it started with a user message and ended with a non-streaming assistant
  // message. Incomplete (streaming / interrupted) turns emit nothing.
  function flushTurnSummary(keepUser = false) {
    if (
      turnHasUser &&
      turnLastMessage !== null &&
      turnLastMessage.role === "assistant" &&
      turnLastMessage.isStreaming === false
    ) {
      const merged = [...turnFcItems, ...turnSubagentReportedFileChanges];
      const groups = summarizeFileChangeItems(merged);
      if (groups.length > 0) {
        result.push({
          kind: "file-change-summary",
          keyId: merged[0].id,
          groups,
        });
      }
    }
    resetTurn(keepUser);
  }

  // Collapses the turn's work (everything after its user message except the
  // final assistant summary) into one "worked" render item. The summary stays
  // outside so the reply remains visible while the work is folded away.
  function collapseTurnWork(marker: TurnEndTimelineItem) {
    // Walk back to this turn's user message render item, stopping at the
    // previous turn's boundary so a defensive path without a user message
    // never swallows the previous turn.
    let userIdx = -1;
    for (let i = result.length - 1; i >= 0; i -= 1) {
      const r = result[i];
      if (r.kind === "turn-work" || r.kind === "turn-end" || r.kind === "compression-boundary") break;
      if (r.kind === "message" && r.item.role === "user") {
        userIdx = i;
        break;
      }
    }
    if (userIdx < 0) {
      result.push({ kind: "turn-end", item: marker });
      return;
    }
    // The summary is the turn's last assistant message render item.
    let summaryIdx = -1;
    for (let i = result.length - 1; i > userIdx; i -= 1) {
      const r = result[i];
      if (r.kind === "message" && r.item.role === "assistant") {
        summaryIdx = i;
        break;
      }
    }
    const summary = summaryIdx >= 0 ? result[summaryIdx] : null;
    // Region = everything after the user message except the summary, which
    // includes the just-flushed file-change summary (it sorts after the
    // assistant message) so it folds into the work item too.
    const region = result.slice(userIdx + 1).filter((r) => r !== summary);
    if (region.length === 0) {
      // Pure Q&A turn (nothing worked on): no empty "worked" bar, keep the
      // original turn-end marker.
      result.push({ kind: "turn-end", item: marker });
      return;
    }
    result.length = userIdx + 1;
    result.push({
      kind: "turn-work",
      keyId: marker.id,
      items: region,
      startedAt: marker.startedAt,
      endedAt: marker.endedAt,
      endReason: marker.endReason,
    });
    if (summary) result.push(summary);
  }

  for (const item of timeline) {
    switch (item.kind) {
      case "message":
        phaseFcGroup = null;
        if (item.role === "user") {
          // A new turn starts here; settle the previous turn's summary first.
          flushTurnSummary();
          turnHasUser = true;
        } else {
          turnLastMessage = item;
        }
        result.push({ kind: "message", item });
        break;
      case "thinking":
        // Finished thinking disappears, so it must not split either group.
        if (item.status === "streaming") {
          phaseFcGroup = null;
          result.push({ kind: "thinking", item });
        }
        break;
      case "file-change":
        if (phaseFcGroup === null) {
          phaseFcGroup = { kind: "file-change-group", items: [] };
          result.push(phaseFcGroup);
        }
        phaseFcGroup.items.push(item);
        turnFcItems.push(item);
        break;
      case "subagent":
        turnSubagentReportedFileChanges.push(...extractSubagentReportedFileChanges(item));
        phaseFcGroup = null;
        result.push({ kind: "subagent", item });
        break;
      case "compression-boundary":
        // Compressed history ends the current turn; the summary stays on the
        // compressed side of the boundary.
        phaseFcGroup = null;
        flushTurnSummary();
        result.push({ kind: "compression-boundary", item });
        break;
      case "turn-end":
        // A turn marker closes the current turn: emit its file change summary
        // first, then collapse everything worked on in this turn.
        phaseFcGroup = null;
        flushTurnSummary(true);
        collapseTurnWork(item);
        break;
      case "image":
        phaseFcGroup = null;
        result.push({ kind: "image", item });
        break;
      case "skill-state":
        phaseFcGroup = null;
        result.push({ kind: "skill-state", item });
        break;
      case "tool-call":
      case "context-read": {
        // Updating an existing file group adds no row between visible tools.
        const last = result[result.length - 1];
        if (last?.kind === "tool-group") last.items.push(item);
        else result.push({ kind: "tool-group", items: [item] });
        break;
      }
    }
  }
  flushTurnSummary();
  return result;
}

export function dedupeFileChangeItems(
  items: FileChangeTimelineItem[],
): FileChangeTimelineItem[] {
  const lastByKey = new Map<string, FileChangeTimelineItem>();
  for (const item of items) {
    lastByKey.set(`${item.operation}|${item.filePath}`, item);
  }
  const seen = new Set<string>();
  const result: FileChangeTimelineItem[] = [];
  for (const item of items) {
    const key = `${item.operation}|${item.filePath}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const last = lastByKey.get(key);
    if (last) result.push(last);
  }
  return result;
}

export function getFileChangeGroupStats(
  items: FileChangeTimelineItem[],
): { added: number; modified: number; deleted: number } {
  const stats = { added: 0, modified: 0, deleted: 0 };
  for (const item of dedupeFileChangeItems(items)) {
    if (item.operation === "added") stats.added += 1;
    else if (item.operation === "modified") stats.modified += 1;
    else stats.deleted += 1;
  }
  return stats;
}

export function collapseRepeatedOperations(
  items: TimelineItem[],
): TimelineItem[] {
  // Step 1: collect mergeable items by key
  const fcGroups = new Map<string, { items: FileChangeTimelineItem[]; lastIndex: number }>();
  const crGroups = new Map<string, { items: ContextReadTimelineItem[]; lastIndex: number }>();
  const tcGroups = new Map<string, { items: ToolCallTimelineItem[]; lastIndex: number }>();

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    switch (item.kind) {
      case "file-change": {
        const key = item.filePath;
        const existing = fcGroups.get(key);
        if (existing) {
          existing.items.push(item);
          existing.lastIndex = i;
        } else {
          fcGroups.set(key, { items: [item], lastIndex: i });
        }
        break;
      }
      case "context-read": {
        const key = item.filePath;
        const existing = crGroups.get(key);
        if (existing) {
          existing.items.push(item);
          existing.lastIndex = i;
        } else {
          crGroups.set(key, { items: [item], lastIndex: i });
        }
        break;
      }
      case "tool-call": {
        const key = item.toolName;
        const existing = tcGroups.get(key);
        if (existing) {
          existing.items.push(item);
          existing.lastIndex = i;
        } else {
          tcGroups.set(key, { items: [item], lastIndex: i });
        }
        break;
      }
    }
  }

  // Step 2: build merge results
  const mergeResult = new Map<number, TimelineItem>();
  const skipIndices = new Set<number>();

  for (const [, group] of fcGroups) {
    const last = group.items[group.items.length - 1];
    const merged: FileChangeTimelineItem = {
      ...last,
      changeCount: group.items.length,
    };
    mergeResult.set(group.lastIndex, merged);
    for (let j = 0; j < group.items.length - 1; j++) {
      skipIndices.add(items.indexOf(group.items[j]));
    }
  }

  for (const [, group] of crGroups) {
    const last = group.items[group.items.length - 1];
    const merged: ContextReadTimelineItem = {
      ...last,
      readCount: group.items.length,
    };
    mergeResult.set(group.lastIndex, merged);
    for (let j = 0; j < group.items.length - 1; j++) {
      skipIndices.add(items.indexOf(group.items[j]));
    }
  }

  for (const [, group] of tcGroups) {
    const last = group.items[group.items.length - 1];
    const merged: ToolCallTimelineItem = {
      ...last,
      callCount: group.items.length,
    };
    mergeResult.set(group.lastIndex, merged);
    for (let j = 0; j < group.items.length - 1; j++) {
      skipIndices.add(items.indexOf(group.items[j]));
    }
  }

  // Step 3: assemble output preserving non-mergeable items
  const result: TimelineItem[] = [];
  for (let i = 0; i < items.length; i++) {
    if (skipIndices.has(i)) continue;
    result.push(mergeResult.get(i) ?? items[i]);
  }
  return result;
}

export function getToolGroupCategories(
  items: ToolLikeItem[],
): { category: ToolGroupCategory; count: number }[] {
  const counts = new Map<ToolGroupCategory, number>();
  for (const item of items) {
    const category = categoryForTool(item);
    counts.set(category, (counts.get(category) ?? 0) + 1);
  }
  return CATEGORY_ORDER.filter((category) => (counts.get(category) ?? 0) > 0)
    .map((category) => ({
      category,
      count: counts.get(category)!,
    }));
}

export function groupKey(items: ToolLikeItem[]): string {
  return items.map((item) => item.id).join("-");
}
