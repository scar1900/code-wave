import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useChatStore } from "../chat-store";
import { ConversationTimeline } from "./ConversationTimeline";
import { reduceTimeline } from "../runtime-event-reducer";
import type { SubagentTimelineItem, TimelineItem } from "../conversation-timeline";
import { collapseRepeatedOperations } from "./timeline-grouping";
import { useT } from "@renderer/i18n/useT";
import {
  StatusErrorIcon,
  StatusSuccessIcon,
} from "@renderer/shared/tool-icons";
import { PixelGauge } from "./PixelGauge";

/** 紧凑展示子代理进度统计（如 `12 tools · 3 requests · 45.2k tokens`），无数据时返回 null。 */
function formatSubagentProgress(
  progress: SubagentTimelineItem["progress"],
): string | null {
  if (!progress) return null;
  const parts: string[] = [];
  if (progress.toolCount > 0) parts.push(`${progress.toolCount} tools`);
  if (progress.requests > 0) parts.push(`${progress.requests} requests`);
  if (progress.tokens > 0) {
    parts.push(
      progress.tokens >= 1000
        ? `${(progress.tokens / 1000).toFixed(1)}k tokens`
        : `${progress.tokens} tokens`,
    );
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

export function SubagentModal() {
  const t = useT();
  const activeSubagentId = useChatStore((s) => s.activeSubagentId);
  const closeModal = useChatStore((s) => s.closeSubagentModal);
  const setSubagentTimeline = useChatStore((s) => s.setSubagentTimeline);
  const timeline = useChatStore((s) => s.timeline);
  const [followUpMessage, setFollowUpMessage] = useState("");
  const [followUpError, setFollowUpError] = useState<string | null>(null);
  const [followUpSending, setFollowUpSending] = useState(false);

  const subagentItem = useMemo(() => {
    if (!activeSubagentId) return null;
    return timeline.find(
      (item): item is SubagentTimelineItem =>
        item.kind === "subagent" &&
        (item.subagentId === activeSubagentId ||
          (item.subagentId === undefined && item.toolCallId === activeSubagentId)),
    ) ?? null;
  }, [activeSubagentId, timeline]);

  // Fetch historical transcript for completed subagents with empty timeline
  // Fetch historical transcript for completed subagents with empty timeline.
  // Prefer the subagent's own session file (populated by subagent-lifecycle events
  // from the SDK EventBus). Fall back to filtering the parent session log.
  useEffect(() => {
    if (!subagentItem) return;
    if (subagentItem.status === "running") return;
    if (subagentItem.timeline.length > 0) return;

    let cancelled = false;

    (async () => {
      try {
        // Priority 1: read the subagent's own session file (complete conversation)
        if (subagentItem.sessionFile) {
          const result = await window.codeWave.readSessionTranscriptEvents({
            sessionFile: subagentItem.sessionFile,
          });
          if (cancelled || !result.ok) return;

          let replayed: TimelineItem[] = [];
          for (const envelope of result.events) {
            // The subagent modal never renders turn markers.
            if (envelope.event.type === "status") continue;
            replayed = reduceTimeline(replayed, envelope.event, { now: envelope.at });
          }
          setSubagentTimeline(subagentItem.subagentId ?? subagentItem.toolCallId, replayed);
          return;
        }

        // Priority 2: fall back to filtering parent session log by parentToolCallId
        const result = await window.codeWave.readSubagentTranscript({
          subagentId: subagentItem.subagentId ?? subagentItem.toolCallId,
          parentToolCallId: subagentItem.toolCallId,
        });
        if (cancelled || !result.ok) return;

        let replayed: TimelineItem[] = [];
        for (const envelope of result.events) {
          // The subagent modal never renders turn markers.
          if (envelope.event.type === "status") continue;
          replayed = reduceTimeline(replayed, envelope.event, { now: envelope.at });
        }
        setSubagentTimeline(subagentItem.subagentId ?? subagentItem.toolCallId, replayed);
      } catch {
        // Silently fail — the modal will show "no content"
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    subagentItem?.toolCallId,
    subagentItem?.status,
    subagentItem?.timeline.length,
    subagentItem?.sessionFile,
  ]);

  // ESC key handler
  useEffect(() => {
    if (!activeSubagentId) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeModal();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [activeSubagentId, closeModal]);

  const displayTimeline = useMemo(
    () => subagentItem ? collapseRepeatedOperations(subagentItem.timeline) : [],
    [subagentItem],
  );

  if (!activeSubagentId || !subagentItem) return null;
  const canFollowUp =
    subagentItem.status === "completed" || subagentItem.status === "error";

  const handleFollowUpSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const message = followUpMessage.trim();
    if (!message || !canFollowUp || followUpSending) return;
    setFollowUpSending(true);
    setFollowUpError(null);
    // subagentId = SDK registry id（来自事件），parentToolCallId = 卡片定位键（toolCallId）。
    const result = await useChatStore.getState().followUpSubagent(
      subagentItem.subagentId ?? subagentItem.toolCallId,
      message,
      subagentItem.toolCallId,
    );
    setFollowUpSending(false);
    if (result.ok) {
      setFollowUpMessage("");
    } else {
      setFollowUpError(result.reason);
    }
  };

  const icon =
    subagentItem.status === "running" ? (
      <span className="pixel-blink" />
    ) : subagentItem.status === "error" ? (
      <StatusErrorIcon />
    ) : (
      <StatusSuccessIcon />
    );

  const progressLine = formatSubagentProgress(subagentItem.progress);

  const progress = subagentItem.progress;
  const hasContextData =
    progress?.contextTokens != null &&
    progress?.contextWindow != null &&
    progress.contextWindow > 0;
  const contextPercentage = hasContextData
    ? Math.round((progress!.contextTokens! / progress!.contextWindow!) * 100)
    : null;

  return (
    <div
      className="subagent-modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) closeModal();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={t("chat.subagentModal.title", { name: subagentItem.subagentName })}
    >
      <div className="subagent-modal">
        <header className="subagent-modal-header">
          <span className="subagent-modal-header-icon">{icon}</span>
          <span className="subagent-modal-header-name">
            {t("chat.subagentModal.title", { name: subagentItem.subagentName })}
          </span>
          <span className="subagent-modal-header-task">{subagentItem.taskName}</span>
          {subagentItem.status === "running" ? <PixelGauge /> : null}
          <button
            className="subagent-modal-close"
            onClick={closeModal}
            aria-label="Close"
            type="button"
          >
            ×
          </button>
        </header>
        {progressLine ? (
          <div className="subagent-modal-progress subagent-card-task">{progressLine}</div>
        ) : null}
        <div className="subagent-modal-body">
          {subagentItem.status === "running" && displayTimeline.length === 0 ? (
            <div className="subagent-modal-loading">{t("chat.subagentModal.loading")}</div>
          ) : displayTimeline.length === 0 ? (
            <div className="subagent-modal-empty">{t("chat.subagentModal.empty")}</div>
          ) : (
            <ConversationTimeline timeline={displayTimeline} />
          )}
        </div>
        <form className="subagent-modal-followup" onSubmit={handleFollowUpSubmit}>
          <div className="subagent-modal-followup-row">
            <input
              className="subagent-modal-followup-input"
              type="text"
              value={followUpMessage}
              onChange={(e) => setFollowUpMessage(e.target.value)}
              placeholder={canFollowUp ? "输入追加指令…" : "子代理正在运行"}
              disabled={!canFollowUp || followUpSending}
              aria-label="追加指令"
            />
            <button
              className="subagent-modal-followup-send"
              type="submit"
              disabled={
                !canFollowUp || followUpSending || followUpMessage.trim().length === 0
              }
            >
              发送
            </button>
            <span
              className="subagent-modal-context-usage"
              title={hasContextData ? `Context usage: ${progress!.contextTokens} / ${progress!.contextWindow} tokens` : undefined}
            >
              {contextPercentage != null ? `${contextPercentage}%` : "--"}
            </span>
          </div>
          {!canFollowUp ? (
            <div className="subagent-modal-followup-hint">子代理正在运行，完成后可追加指令</div>
          ) : null}
          {followUpError ? (
            <div className="subagent-modal-followup-error">{followUpError}</div>
          ) : null}
        </form>
      </div>
    </div>
  );
}