import { ChevronDown, ChevronUp } from "lucide-react";
import { useT } from "@renderer/i18n/useT";
import { useChatStore } from "@renderer/features/chat/chat-store";
import { getCollapsedTodoView } from "./environment-panel-state";

export function TodoSection() {
  const t = useT();
  const todoRound = useChatStore((state) => state.environmentPanel.todoRound);
  const setExpanded = useChatStore((state) => state.setTodoRoundExpanded);

  if (!todoRound) return null;

  const { items, hiddenCount } = getCollapsedTodoView(todoRound);
  const canCollapse = todoRound.expanded && todoRound.items.length > 5;
  const toggleVisible = hiddenCount > 0 || canCollapse;
  const expanded = todoRound.expanded && hiddenCount === 0;
  const label = expanded
    ? t("chat.environment.todo.showLess")
    : t("chat.environment.todo.more", { count: hiddenCount });
  const Icon = expanded ? ChevronUp : ChevronDown;

  return (
    <div className="rightbar-section">
      <div className="rightbar-title">{t("chat.environment.todo.label")}</div>
      <div className="todo-list">
        {items.map((item, index) => (
          <div
            key={`${item.phase ?? "task"}:${item.id}:${index}`}
            className={`todo-item${item.status === "in_progress" ? " active" : ""}`}
            data-status={item.status}
          >
            <span className="radio" aria-hidden="true" />
            <span>{item.step}</span>
          </div>
        ))}
      </div>
      {toggleVisible ? (
        <button
          type="button"
          className="todo-more"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <Icon size={12} aria-hidden="true" />
          <span>{label}</span>
        </button>
      ) : null}
    </div>
  );
}
