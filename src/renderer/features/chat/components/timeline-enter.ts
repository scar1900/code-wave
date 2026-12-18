import { useRef } from "react";
import type { RuntimeState } from "@shared/contracts/ipc";
import type { TimelineItem } from "../conversation-timeline";
import type { RenderItem } from "./timeline-grouping";

export type EnterSnapshot = {
  seen: Set<string>;
  entering: Set<string>;
};

function isActiveItem(item: TimelineItem): boolean {
  switch (item.kind) {
    case "message":
    case "image":
      return item.isStreaming;
    case "thinking":
      return item.status === "streaming";
    case "tool-call":
    case "context-read":
    case "file-change":
      return item.completed !== true;
    case "subagent":
      return item.status === "running";
    case "compression-boundary":
      return item.status === "compressing";
    default:
      return false;
  }
}

export function currentTurnItems(timeline: TimelineItem[]): TimelineItem[] {
  let lastUser = -1;
  for (let i = timeline.length - 1; i >= 0; i--) {
    const item = timeline[i];
    if (item.kind === "message" && item.role === "user") {
      lastUser = i;
      break;
    }
  }
  if (lastUser < 0) return timeline;
  return timeline.slice(lastUser);
}

export function isLiveTimeline(timeline: TimelineItem[], runtimeState?: RuntimeState): boolean {
  if (runtimeState === "streaming") return true;
  return currentTurnItems(timeline).some(isActiveItem);
}

export function nextEnterSnapshot(
  previous: EnterSnapshot | null,
  timeline: TimelineItem[],
  runtimeState?: RuntimeState,
): EnterSnapshot {
  const ids = timeline.map((item) => item.id);
  const fresh =
    previous === null || (ids.length > 0 && ids.every((id) => !previous.seen.has(id)));

  if (fresh) {
    const entering = new Set<string>();
    if (isLiveTimeline(timeline, runtimeState)) {
      for (const item of currentTurnItems(timeline)) entering.add(item.id);
    }
    return { seen: new Set(ids), entering };
  }

  for (const id of ids) {
    if (!previous.seen.has(id)) {
      previous.seen.add(id);
      previous.entering.add(id);
    }
  }
  return previous;
}

export function useEnteringIds(
  timeline: TimelineItem[],
  runtimeState?: RuntimeState,
): Set<string> {
  const snap = useRef<EnterSnapshot | null>(null);
  snap.current = nextEnterSnapshot(snap.current, timeline, runtimeState);
  return snap.current.entering;
}

export function enterIdForRenderItem(item: RenderItem): string {
  switch (item.kind) {
    case "message":
    case "thinking":
    case "subagent":
    case "compression-boundary":
    case "image":
    case "skill-state":
    case "turn-end":
      return item.item.id;
    case "tool-group":
    case "file-change-group":
      return item.items[0]?.id ?? "";
    case "file-change-summary":
    case "turn-work":
      return item.keyId;
  }
}
