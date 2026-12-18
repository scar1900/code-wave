import { useT } from "@renderer/i18n/useT";
import { StatusSuccessIcon, StatusErrorIcon } from "@renderer/shared/tool-icons";
import type { EnvironmentSubagentItem } from "./environment-panel-state";

export function SubagentsSection({
  items,
  onItemClick,
}: {
  items: EnvironmentSubagentItem[];
  onItemClick?: (id: string) => void;
}) {
  const t = useT();

  if (items.length === 0) return null;

  return (
    <div className="rightbar-section">
      <div className="rightbar-title">{t("chat.environment.subagents.label")}</div>
      <div className="subagent-list">
        {items.map((item) => (
          <article
            key={item.id}
            className="subagent-item"
            data-status={item.status}
            role={onItemClick ? "button" : undefined}
            tabIndex={onItemClick ? 0 : undefined}
            onClick={() => onItemClick?.(item.id)}
            onKeyDown={(e) => {
              if (onItemClick && (e.key === "Enter" || e.key === " ")) {
                e.preventDefault();
                onItemClick(item.id);
              }
            }}
          >
            <span className="subagent-item-status" data-status={item.status}>
              {item.status === "running" ? (
                <span className="subagent-dot" aria-hidden />
              ) : item.status === "error" ? (
                <StatusErrorIcon size={14} className="subagent-item-icon" />
              ) : (
                <StatusSuccessIcon size={14} className="subagent-item-icon" />
              )}
            </span>
            <div className="subagent-item-body">
              <div className="subagent-name">{item.subagentName}</div>
              <div className="subagent-task">{item.taskName}</div>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}

