import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useT } from "@renderer/i18n/useT";

type RenameSessionAlertProps = {
  sessionTitle: string;
  pending: boolean;
  error: string | null;
  onConfirm: (title: string) => void;
  onCancel: () => void;
};

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function RenameSessionAlert({
  sessionTitle,
  pending,
  error,
  onConfirm,
  onCancel,
}: RenameSessionAlertProps) {
  const t = useT();
  const [value, setValue] = useState(sessionTitle);
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const labelId = useId();
  const inputId = useId();
  const errorId = useId();

  useEffect(() => {
    const previouslyFocused = document.activeElement;
    const input = inputRef.current;
    input?.focus();
    input?.select();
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

  const trimmedTitle = value.trim();

  function handleConfirm() {
    if (pending || trimmedTitle.length === 0) return;
    onConfirm(trimmedTitle);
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
        aria-describedby={error ? `${labelId} ${errorId}` : labelId}
      >
        <div className="modal-head">
          <div className="modal-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
          </div>
          <div className="modal-title-wrap">
            <div className="modal-title" id={titleId}>
              {t("navigation.renameSession.title")}
            </div>
          </div>
          <button
            type="button"
            className="sheet-close"
            aria-label={t("navigation.renameSession.cancel")}
            onClick={onCancel}
            disabled={pending}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
          </button>
        </div>
        <div className="modal-body">
          <label className="modal-label" id={labelId} htmlFor={inputId}>
            {t("navigation.renameSession.inputLabel")}
          </label>
          <input
            ref={inputRef}
            id={inputId}
            className="alert-input"
            type="text"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                handleConfirm();
              }
            }}
            disabled={pending}
          />
          {error ? (
            <div className="modal-error" id={errorId} role="alert">
              {error}
            </div>
          ) : null}
        </div>
        <div className="modal-foot">
          <button
            type="button"
            className="sheet-btn ghost"
            onClick={onCancel}
            disabled={pending}
          >
            {t("navigation.renameSession.cancel")}
          </button>
          <button
            type="button"
            className="sheet-btn primary"
            onClick={handleConfirm}
            disabled={pending || trimmedTitle.length === 0}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
            {t("navigation.renameSession.confirm")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
