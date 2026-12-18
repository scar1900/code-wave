import { memo, useState } from "react";
import { Copy } from "lucide-react";
import { useT } from "@renderer/i18n/useT";
import { useLocaleTime } from "../time-format";
import type { MessageTimelineItem } from "../conversation-timeline";
import { MessageContent } from "./MessageContent";
import { MessageRenderBoundary } from "./MessageRenderBoundary";

export const MessageItem = memo(
  function MessageItem({ item, enter = false }: { item: MessageTimelineItem; enter?: boolean }) {
  const t = useT();
  const { formatTime } = useLocaleTime();
  const [copied, setCopied] = useState(false);

  async function handleCopyMessage() {
    await navigator.clipboard.writeText(item.text);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  }

  return (
    <article
      className={["message", item.role === "user" ? "user" : "agent"].filter(Boolean).join(" ")}
      data-role={item.role}
      data-streaming={item.isStreaming ? "true" : undefined}
      data-enter={enter ? "true" : undefined}
    >
      <div className="bubble">
        {item.createdAt != null ? (
          <time
            className="message-time"
            dateTime={new Date(item.createdAt).toISOString()}
            title={t("chat.messageActions.timeAria", { time: formatTime(item.createdAt) })}
          >
            {formatTime(item.createdAt)}
          </time>
        ) : null}
        <div className="message-header">
          <div className="message-actions">
            <button
              type="button"
              className="ghost-btn"
              data-action="copy-message"
              onClick={() => void handleCopyMessage()}
            >
              <Copy size={13} />
              {copied ? t("chat.messageActions.copied") : t("chat.messageActions.copyMessage")}
            </button>
          </div>
        </div>
        <div className="message-body">
          <MessageRenderBoundary fallbackText={item.text}>
            <MessageContent role={item.role} text={item.text} isStreaming={item.isStreaming} />
          </MessageRenderBoundary>
        </div>
      </div>
    </article>
  );
  },
  (prev, next) =>
    prev.item.id === next.item.id &&
    prev.item.text === next.item.text &&
    prev.item.isStreaming === next.item.isStreaming &&
    prev.item.createdAt === next.item.createdAt &&
    prev.enter === next.enter,
);
