import type { ReactNode } from "react";
import { useT } from "@renderer/i18n/useT";
import {
  BashIcon,
  BellIcon,
  DotIcon,
  McpIcon,
  SkillIcon,
} from "@renderer/shared/tool-icons";
import type { ToolCallTimelineItem } from "../conversation-timeline";
import { PixelGauge } from "./PixelGauge";
import { pixelPhase, usePixelSettle } from "./use-pixel-settle";

function isMcp(toolName: string): boolean {
  return toolName.startsWith("mcp__");
}

function isSkill(toolName: string): boolean {
  return toolName === "skill";
}

function mcpDisplayName(toolName: string): string {
  return toolName.replace(/^mcp__/, "");
}

function formatArgLine(key: string, value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === "string" && value.length === 0) return null;
  const str = typeof value === "string" ? value : JSON.stringify(value);
  const truncated = str.length > 80 ? str.slice(0, 80) + "\u2026" : str;
  return `${key}: ${truncated}`;
}

/** Extract up to 5 display lines from the tool args for MCP / skill calls. */
function argDisplayLines(item: ToolCallTimelineItem): string[] {
  if (!item.args || Object.keys(item.args).length === 0) return [];
  const priorityKeys = ["path", "name", "query", "pattern", "url", "nodeId", "fileKey"];
  const lines: string[] = [];
  // Priority keys first
  for (const key of priorityKeys) {
    const line = formatArgLine(key, item.args[key]);
    if (line) lines.push(line);
    if (lines.length >= 5) return lines;
  }
  // Remaining keys
  for (const [key, value] of Object.entries(item.args)) {
    if (priorityKeys.includes(key)) continue;
    const line = formatArgLine(key, value);
    if (line) lines.push(line);
    if (lines.length >= 5) return lines;
  }
  return lines;
}

export function ToolCallRow({ item }: { item: ToolCallTimelineItem }) {
  const t = useT();
  const mcp = isMcp(item.toolName);
  const skill = isSkill(item.toolName);
  const specialized = mcp || skill;
  const running = item.completed !== true;
  const settle = usePixelSettle(pixelPhase(running, item.isError));

  // MCP / skill calls: distinct card with icon, intent, and arg lines
  if (specialized) {
    const icon = mcp ? <McpIcon size={16} /> : <SkillIcon size={16} />;
    const label = mcp ? "MCP" : t("chat.toolCall.skill");
    const displayName = mcp ? mcpDisplayName(item.toolName) : item.summary.replace(/^skill: /, "");
    const lines = argDisplayLines(item);

    return (
      <article
        className={["tool-call-row", "tool-call-row--specialized", settle].filter(Boolean).join(" ")}
        data-kind={mcp ? "mcp" : "skill"}
        data-error={item.isError}
        data-running={running ? "true" : undefined}
      >
        <header className="tool-call-specialized-header">
          <span className="tool-call-specialized-icon" aria-hidden>{icon}</span>
          <span className="tool-call-specialized-label">{label}</span>
          <span className="tool-call-specialized-name">{displayName}</span>
          {item.callCount && item.callCount > 1 ? <span className="op-count-badge">×{item.callCount}</span> : null}
          {running ? <PixelGauge /> : null}
        </header>
        {item.intent ? (
          <div className="tool-call-specialized-intent">{item.intent}</div>
        ) : null}
        {lines.length > 0 ? (
          <div className="tool-call-specialized-args">
            {lines.map((line, i) => (
              <span key={i} className="tool-call-specialized-arg-line">{line}</span>
            ))}
          </div>
        ) : null}
        {item.isError && item.errorDetail ? (
          <div className="tool-call-specialized-error">{item.errorDetail}</div>
        ) : null}
        {item.isError ? (
          <span className="tool-call-failed">{t("chat.toolCall.failed")}</span>
        ) : null}
      </article>
    );
  }

  // Regular tool calls: keep the simple inline row
  const title = item.isError
    ? [item.summary, item.errorDetail].filter(Boolean).join("\n")
    : item.summary;
  return (
    <article
      className={["tool-call-row", settle].filter(Boolean).join(" ")}
      data-error={item.isError}
      data-running={running ? "true" : undefined}
      title={title}
    >
      <span className="tool-call-icon" aria-hidden>{renderToolIcon(item.toolName)}</span>
      <span className="tool-call-summary">{item.summary}</span>
      {item.callCount && item.callCount > 1 ? <span className="op-count-badge">×{item.callCount}</span> : null}
      {running ? <PixelGauge /> : null}
      {item.isError ? <span className="tool-call-failed">{t("chat.toolCall.failed")}</span> : null}
    </article>
  );
}

function renderToolIcon(toolName: string): ReactNode {
  if (isMcp(toolName)) return <McpIcon />;
  if (isSkill(toolName)) return <SkillIcon />;
  switch (toolName) {
    case "bash":
      return <BashIcon />;
    case "notifications":
      return <BellIcon />;
    default:
      return <DotIcon />;
  }
}
