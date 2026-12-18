import { useEffect, useRef } from "react";
import { useT } from "@renderer/i18n/useT";
import type { ThinkingTimelineItem } from "../conversation-timeline";
import { PixelDots } from "./PixelDots";

export function ThinkingPreview({
  item,
  enter = false,
}: {
  item: ThinkingTimelineItem;
  enter?: boolean;
}) {
  const t = useT();
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = bodyRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [item.text]);
  return (
    <article className="thinking-preview" data-enter={enter ? "true" : undefined} aria-live="polite">
      <header className="thinking-preview-header">
        <PixelDots />
        <span className="pixel-status-label">{t("chat.thinking.label")}</span>
        <span>{t("chat.thinking.streaming")}</span>
      </header>
      <div ref={bodyRef} className="thinking-preview-body">{item.text}</div>
    </article>
  );
}
