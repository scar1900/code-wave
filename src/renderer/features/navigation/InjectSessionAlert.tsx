import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useT } from "@renderer/i18n/useT";

type InjectSessionAlertProps = {
  sessionTitle: string;
  pending: boolean;
  onConfirm: (focus: string | null) => void;
  onCancel: () => void;
};

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function InjectSessionAlert({
  sessionTitle,
  pending,
  onConfirm,
  onCancel,
}: InjectSessionAlertProps) {
  const t = useT();
  const [value, setValue] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const labelId = useId();
  const textareaId = useId();

  useEffect(() => {
    const previouslyFocused = document.activeElement;
    textareaRef.current?.focus();
    return () => {
      if (previouslyFocused instanceof HTMLElement && previouslyFocused.isConnected) {
        previouslyFocused.focus();
      }
    };
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        if (pending) return;
        event.preventDefault();
        onCancel();
        return;
      }
      if (event.key !== "Tab") return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      const leaving = event.shiftKey
        ? active === first || !dialog.contains(active)
        : active === last || !dialog.contains(active);
      if (leaving) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onCancel, pending]);

  function handleConfirm() {
    if (pending) return;
    const trimmed = value.trim();
    onConfirm(trimmed === "" ? null : trimmed);
  }

  return createPortal(
    <div className="modal-stage">
      <div
        className="modal-backdrop"
        onClick={pending ? undefined : onCancel}
        aria-hidden="true"
      />
      <div
        ref={dialogRef}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
      >
        <div className="modal-head">
          <div className="modal-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 17H7A5 5 0 0 1 7 7h2"/><path d="M15 7h2a5 5 0 0 1 0 10h-2"/><line x1="8" y1="12" x2="16" y2="12"/></svg>
          </div>
          <div className="modal-title-wrap">
            <div className="modal-title" id={titleId}>
              {t("navigation.injectSession.title")}
            </div>
            <div className="modal-sub" id={descriptionId}>
              {t("navigation.injectSession.description", { title: sessionTitle })}
            </div>
          </div>
          <button
            type="button"
            className="sheet-close"
            aria-label={t("navigation.injectSession.cancel")}
            onClick={onCancel}
            disabled={pending}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
          </button>
        </div>
        <div className="modal-body">
          <label className="modal-label" id={labelId} htmlFor={textareaId}>
            {t("navigation.injectSession.focusLabel")}
          </label>
          <textarea
            ref={textareaRef}
            id={textareaId}
            className="alert-input"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder={t("navigation.injectSession.focusPlaceholder")}
            disabled={pending}
          />
        </div>
        <div className="modal-foot">
          <button
            type="button"
            className="sheet-btn ghost"
            onClick={onCancel}
            disabled={pending}
          >
            {t("navigation.injectSession.cancel")}
          </button>
          <button
            type="button"
            className="sheet-btn primary"
            onClick={handleConfirm}
            disabled={pending}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
            {t("navigation.injectSession.confirm")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
