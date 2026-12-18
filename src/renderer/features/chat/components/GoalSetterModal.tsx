import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useT } from "@renderer/i18n/useT";

type GoalSetterModalProps = {
  objective: string;
  onObjectiveChange: (value: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
  pending: boolean;
  title?: string;
  subtitle?: string;
  icon?: ReactNode;
};

export function GoalSetterModal({
  objective,
  onObjectiveChange,
  onConfirm,
  onCancel,
  pending,
  title,
  subtitle,
  icon,
}: GoalSetterModalProps) {
  const t = useT();
  const resolvedTitle = title ?? t("chat.composer.controls.goalPromptTitle");
  const resolvedSubtitle = subtitle ?? t("chat.composer.controls.goalPromptSubtitle");

  useEffect(() => {
    if (pending) {
      return;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onCancel();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onCancel, pending]);

  const content = (
    <div className="modal-stage">
      <div
        className="modal-backdrop"
        onClick={pending ? undefined : onCancel}
        aria-hidden="true"
      />
      <div className="modal" role="dialog" aria-modal="true" aria-label={resolvedTitle}>
        <div className="modal-head">
          {icon ?? (
            <div className="modal-icon">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg>
            </div>
          )}
          <div className="modal-title-wrap">
            <div className="modal-title">{resolvedTitle}</div>
            {resolvedSubtitle ? <div className="modal-sub">{resolvedSubtitle}</div> : null}
          </div>
          <button
            type="button"
            className="sheet-close"
            aria-label="关闭"
            onClick={onCancel}
            disabled={pending}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
          </button>
        </div>
        <div className="modal-body">
          <textarea
            className="goal-textarea"
            value={objective}
            onChange={(e) => onObjectiveChange(e.target.value)}
            placeholder={t("chat.composer.goalPlaceholder")}
            disabled={pending}
            autoFocus
          />
        </div>
        <div className="modal-foot">
          <button
            type="button"
            className="sheet-btn ghost"
            onClick={onCancel}
            disabled={pending}
          >
            {t("chat.composer.controls.goalPromptCancel")}
          </button>
          <button
            type="button"
            className="sheet-btn primary"
            onClick={onConfirm}
            disabled={pending || !objective.trim()}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
            {t("chat.composer.controls.goalPromptConfirm")}
          </button>
        </div>
      </div>
    </div>
  );

  return createPortal(content, document.body);
}
