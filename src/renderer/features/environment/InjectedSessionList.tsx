import { Fragment, useEffect, useState } from "react";
import { ChevronDown, ChevronUp, CircleAlert, X } from "lucide-react";
import type { InjectedSession } from "@shared/contracts/ipc";
import { useT } from "@renderer/i18n/useT";
import { useChatStore } from "@renderer/features/chat/chat-store";
import { getCollapsedInjectedView } from "./environment-panel-state";

// Mirrors MAX_VISIBLE_INJECTED_SESSIONS in environment-panel-state (not exported).
const MAX_VISIBLE_INJECTED_SESSIONS = 3;

export function InjectedSessionList() {
  const t = useT();
  const items = useChatStore((state) => state.environmentPanel.injectedSessions);
  const removeInjectedSession = useChatStore((state) => state.removeInjectedSession);
  const retryInjectedSession = useChatStore((state) => state.retryInjectedSession);
  const [expanded, setExpanded] = useState(false);
  const [openSummaryId, setOpenSummaryId] = useState<string | null>(null);

  // Once the list shrinks back within the visible window, drop the expanded
  // flag so a later overflow starts collapsed again.
  useEffect(() => {
    if (items.length <= MAX_VISIBLE_INJECTED_SESSIONS) {
      setExpanded(false);
    }
  }, [items.length]);

  if (items.length === 0) return null;

  const { items: visible, hiddenCount } = getCollapsedInjectedView(items, expanded);
  const canCollapse = expanded && items.length > MAX_VISIBLE_INJECTED_SESSIONS;
  const toggleVisible = hiddenCount > 0 || canCollapse;
  const MoreIcon = expanded ? ChevronUp : ChevronDown;

  return (
    <div className="rightbar-section">
      <div className="rightbar-title">{t("chat.environment.injectedSessions.label")}</div>
      <div className="injected-list">
        {visible.map((item) => (
          <Fragment key={item.id}>
            <InjectedSessionRow
              item={item}
              summaryOpen={openSummaryId === item.id}
              onToggleSummary={() =>
                setOpenSummaryId((current) => (current === item.id ? null : item.id))
              }
              onRemove={() => removeInjectedSession(item.id)}
              onRetry={() => void retryInjectedSession(item.id)}
            />
            {item.status === "injected" && openSummaryId === item.id ? (
              <div className="injected-summary" id={summaryIdFor(item.id)}>
                {item.summary}
              </div>
            ) : null}
          </Fragment>
        ))}
      </div>
      {toggleVisible ? (
        <button
          type="button"
          className="injected-more"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <MoreIcon size={12} aria-hidden="true" />
          <span>
            {expanded
              ? t("chat.environment.injectedSessions.showLess")
              : t("chat.environment.injectedSessions.more", { count: hiddenCount })}
          </span>
        </button>
      ) : null}
    </div>
  );
}

function summaryIdFor(id: string): string {
  return `injected-summary-${id}`;
}

type InjectedSessionRowProps = {
  item: InjectedSession;
  summaryOpen: boolean;
  onToggleSummary: () => void;
  onRemove: () => void;
  onRetry: () => void;
};

function InjectedSessionRow({
  item,
  summaryOpen,
  onToggleSummary,
  onRemove,
  onRetry,
}: InjectedSessionRowProps) {
  const t = useT();

  const removeButton = (
    <button
      type="button"
      className="x"
      aria-label={t("chat.environment.injectedSessions.remove")}
      onClick={(event) => {
        event.stopPropagation();
        onRemove();
      }}
    >
      <X size={10} aria-hidden="true" />
    </button>
  );

  if (item.status === "injecting") {
    return (
      <div className="injected-item" data-status="injecting">
        <span className="spinner" aria-hidden="true" />
        <span className="name">{item.sessionTitle}</span>
        <span className="status">{t("chat.environment.injectedSessions.injecting")}</span>
        {removeButton}
      </div>
    );
  }

  if (item.status === "error") {
    return (
      <div className="injected-item" data-status="error">
        <CircleAlert size={12} className="error-icon" aria-hidden="true" />
        <span className="name">{item.sessionTitle}</span>
        <span className="error-text" title={item.error}>
          {t("chat.environment.injectedSessions.failed")}
        </span>
        <button type="button" className="injected-retry" onClick={onRetry}>
          {t("chat.environment.injectedSessions.retry")}
        </button>
        {removeButton}
      </div>
    );
  }

  return (
    <div className="injected-item" data-status="injected">
      <span className="dot" aria-hidden="true" />
      <button
        type="button"
        className="toggle"
        aria-expanded={summaryOpen}
        aria-controls={summaryIdFor(item.id)}
        onClick={onToggleSummary}
      >
        <span className="name">{item.sessionTitle}</span>
        {summaryOpen ? (
          <ChevronUp size={12} aria-hidden="true" />
        ) : (
          <ChevronDown size={12} aria-hidden="true" />
        )}
        <span className="sr-only">
          {summaryOpen
            ? t("chat.environment.injectedSessions.collapseSummary")
            : t("chat.environment.injectedSessions.expandSummary")}
        </span>
      </button>
      {removeButton}
    </div>
  );
}
