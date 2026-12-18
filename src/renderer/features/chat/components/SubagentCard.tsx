import { memo } from "react";
import { useT } from "@renderer/i18n/useT";
import { StatusSuccessIcon, StatusErrorIcon } from "@renderer/shared/tool-icons";
import type { SubagentTimelineItem } from "../conversation-timeline";
import { PixelGauge } from "./PixelGauge";
import { usePixelSettle, type PixelPhase } from "./use-pixel-settle";

export const SubagentCard = memo(
  function SubagentCard({
    item,
    enter = false,
    onActivate,
  }: {
    item: SubagentTimelineItem;
    enter?: boolean;
    onActivate?: (subagentId: string) => void;
  }) {
    const t = useT();
    const statusLabel =
      item.status === "running"
        ? t("chat.subagentCard.running")
        : item.status === "error"
          ? t("chat.subagentCard.error")
          : t("chat.subagentCard.completed");

    // 运行中的进度文案：优先 currentTool（如 `· bash`），无则 lastIntent，再附 toolCount。
    let progressText: string | null = null;
    if (item.status === "running" && item.progress) {
      const parts: string[] = [];
      const action = item.progress.currentTool
        ? `· ${item.progress.currentTool}`
        : item.progress.lastIntent;
      if (action) parts.push(action);
      if (item.progress.toolCount > 0) parts.push(`${item.progress.toolCount} tools`);
      if (parts.length > 0) progressText = parts.join(" · ");
    }

    const interactive = Boolean(onActivate);
    const phase: PixelPhase =
      item.status === "running" ? "running" : item.status === "error" ? "error" : "ok";
    const settle = usePixelSettle(phase);

    return (
      <article
        className="subagent-card"
        data-status={item.status}
        data-enter={enter ? "true" : undefined}
        aria-live="polite"
        role={interactive ? "button" : undefined}
        tabIndex={interactive ? 0 : undefined}
        onClick={() => onActivate?.(item.subagentId ?? item.toolCallId)}
        onKeyDown={(e) => {
          if (!onActivate) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onActivate(item.subagentId ?? item.toolCallId);
          }
        }}
      >
        <header className="subagent-card-header">
          <span className={["subagent-status", settle].filter(Boolean).join(" ")} data-status={item.status}>
            {item.status === "running" ? (
              <>
                <span className="pixel-blink subagent-card-spinner" />
                <PixelGauge />
              </>
            ) : item.status === "error" ? (
              <StatusErrorIcon size={12} />
            ) : (
              <StatusSuccessIcon size={12} />
            )}
            <span className="subagent-status-text">{statusLabel}</span>
          </span>
          <span className="subagent-card-name">{item.subagentName}</span>
          {interactive ? (
            <svg
              className="subagent-card-chevron"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              <path d="m9 18 6-6-6-6" />
            </svg>
          ) : null}
        </header>
        <div className="subagent-card-task">{item.taskName || "(未命名任务)"}</div>
        {progressText ? (
          <div className="subagent-card-progress subagent-card-task">{progressText}</div>
        ) : null}
      </article>
    );
  },
  (prev, next) =>
    prev.onActivate === next.onActivate &&
    prev.item.id === next.item.id &&
    prev.item.status === next.item.status &&
    prev.item.taskName === next.item.taskName &&
    prev.item.subagentName === next.item.subagentName &&
    prev.item.progress === next.item.progress &&
    prev.enter === next.enter,
);
