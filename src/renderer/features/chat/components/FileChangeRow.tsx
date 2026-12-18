import type {
  FileChangeOperation,
  FileChangeTimelineItem,
} from "../conversation-timeline";
import { useState } from "react";
import { Copy } from "lucide-react";
import { useT } from "@renderer/i18n/useT";
import { PixelGauge } from "./PixelGauge";
import { pixelPhase, usePixelSettle } from "./use-pixel-settle";

const OPERATION_LETTERS: Record<FileChangeOperation, string> = {
  added: "A",
  modified: "M",
  deleted: "D",
};

function isPlaceholderPath(filePath: string): boolean {
  return filePath === "(edit)" || filePath === "(write)" || filePath === "(delete)";
}

export function FileChangeRow({
  item,
  onActivate,
}: {
  item: FileChangeTimelineItem;
  onActivate?: (item: FileChangeTimelineItem) => void;
}) {
  const isClickable =
    item.completed && !item.isError && !!onActivate && !isPlaceholderPath(item.filePath);
  const Tag = isClickable ? "button" : "div";
  const t = useT();
  const [copied, setCopied] = useState(false);

  const running = !item.completed;
  const settle = usePixelSettle(pixelPhase(running, item.isError));

  const statusText = item.isError
    ? t("chat.fileChange.failed")
    : item.completed
      ? t("chat.fileChange.applied")
      : t("chat.fileChange.running");

  async function handleCopyPath(e: React.MouseEvent) {
    e.stopPropagation();
    await navigator.clipboard.writeText(item.filePath);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  }

  return (
    <Tag
      className={`file-change-row${isClickable ? " file-change-row--clickable" : ""}${settle ? ` ${settle}` : ""}`}
      type={isClickable ? "button" : undefined}
      onClick={isClickable ? () => onActivate!(item) : undefined}
      title={isClickable ? item.filePath : undefined}
      data-error={item.isError}
      data-completed={item.completed}
      data-running={running ? "true" : undefined}
      data-operation={item.operation}
    >
      <span
        className={`file-change-icon file-change-icon--${item.operation}`}
        aria-hidden
      >
        {OPERATION_LETTERS[item.operation]}
      </span>
      <span className="file-change-path">{item.filePath}</span>
      <button
        type="button"
        className="file-change-copy-btn"
        onClick={(e) => void handleCopyPath(e)}
        title={t("chat.fileChange.copyPath")}
        aria-label={t("chat.fileChange.copyPath")}
      >
        {copied ? (
          <span className="file-change-copied-text">{t("chat.fileChange.copied")}</span>
        ) : (
          <Copy size={12} />
        )}
      </button>
      {running ? <PixelGauge /> : null}
      <span className="file-change-status">
        {statusText}
        {item.changeCount && item.changeCount > 1 ? (
          <span className="op-count-badge">×{item.changeCount}</span>
        ) : null}
      </span>
      {isClickable && <span className="file-change-chevron" aria-hidden>›</span>}
    </Tag>
  );
}
