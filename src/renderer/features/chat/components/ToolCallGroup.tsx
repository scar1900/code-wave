import { useMemo, useState } from "react";
import { useT } from "@renderer/i18n/useT";
import type { TranslationKey } from "@renderer/i18n/keys";
import type {
  ContextReadTimelineItem,
  ToolCallTimelineItem,
} from "../conversation-timeline";
import { ContextReadCard } from "./ContextReadCard";
import { PixelGauge } from "./PixelGauge";
import { ToolCallRow } from "./ToolCallRow";
import { pixelPhase, usePixelSettle } from "./use-pixel-settle";
import {
  getToolGroupCategories,
  type ToolGroupCategory,
  type ToolLikeItem,
} from "./timeline-grouping";

const LABEL_KEYS: Record<ToolGroupCategory, TranslationKey> = {
  read: "chat.toolCallGroup.read",
  bash: "chat.toolCallGroup.bash",
  notifications: "chat.toolCallGroup.notifications",
  mcp: "chat.toolCallGroup.mcp",
  skill: "chat.toolCallGroup.skill",
  subagent: "chat.toolCallGroup.subagent",
  default: "chat.toolCallGroup.default",
};

function buildSummary(
  items: ToolLikeItem[],
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string,
): string {
  const parts = getToolGroupCategories(items).map(({ category, count }) =>
    t(LABEL_KEYS[category], { count }),
  );
  return parts.join(" · ");
}

export function ToolCallGroup({
  items,
  enter = false,
}: {
  items: ToolLikeItem[];
  enter?: boolean;
}) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  const summary = useMemo(() => buildSummary(items, t), [items, t]);
  const hasError = useMemo(
    () => items.some((item) => item.isError),
    [items],
  );
  const running = items.some((item) => item.completed !== true);
  const settle = usePixelSettle(pixelPhase(running, hasError));

  return (
    <article
      className="tool-call-group"
      data-error={hasError}
      data-running={running ? "true" : undefined}
      data-enter={enter ? "true" : undefined}
    >
      <header
        className={["tool-call-group-header", settle].filter(Boolean).join(" ")}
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
        <span className="tool-call-group-arrow" aria-hidden>
          {expanded ? "▼" : "▶"}
        </span>
        <span className="tool-call-group-summary">{summary}</span>
        {running ? <PixelGauge /> : null}
      </header>
      {expanded && (
        <div className="tool-call-group-body">
          {items.map((item) => {
            switch (item.kind) {
              case "tool-call":
                return (
                  <ToolCallRow
                    key={item.id}
                    item={item as ToolCallTimelineItem}
                  />
                );
              case "context-read":
                return (
                  <ContextReadCard
                    key={item.id}
                    item={item as ContextReadTimelineItem}
                  />
                );
            }
          })}
        </div>
      )}
    </article>
  );
}
