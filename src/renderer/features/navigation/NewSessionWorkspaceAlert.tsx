import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { useT } from "@renderer/i18n/useT";

interface Props {
  pending: boolean;
  onConfirmIsolated: () => void;
  onConfirmReadOnly: () => void;
  onCancel: () => void;
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function NewSessionWorkspaceAlert({
  pending,
  onConfirmIsolated,
  onConfirmReadOnly,
  onCancel,
}: Props) {
  const t = useT();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const previouslyFocused = document.activeElement;
    cancelBtnRef.current?.focus();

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
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      if (previouslyFocused instanceof HTMLElement && previouslyFocused.isConnected) {
        previouslyFocused.focus();
      }
    };
  }, [onCancel, pending]);

  return createPortal(
    <div className="modal-stage">
      <div
        className="modal-backdrop"
        onClick={pending ? undefined : onCancel}
        aria-hidden="true"
      />
      <div
        ref={dialogRef}
        className="modal modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
      >
        <div className="modal-head">
          <div className="modal-title-wrap">
            <h2 className="modal-title" id={titleId}>
              {t("navigation.newSessionWorkspace.title")}
            </h2>
          </div>
        </div>
        <div className="modal-body">
          <p className="modal-sub" id={descriptionId}>
            {t("navigation.newSessionWorkspace.description")}
          </p>
        </div>
        <div className="modal-foot">
          <button
            ref={cancelBtnRef}
            className="sheet-btn modal-btn ghost"
            type="button"
            disabled={pending}
            onClick={onCancel}
          >
            {t("navigation.newSessionWorkspace.cancel")}
          </button>
          <button
            className="sheet-btn modal-btn secondary"
            type="button"
            disabled={pending}
            onClick={onConfirmReadOnly}
          >
            {t("navigation.newSessionWorkspace.readOnly")}
          </button>
          <button
            className="sheet-btn modal-btn primary"
            type="button"
            disabled={pending}
            onClick={onConfirmIsolated}
          >
            {t("navigation.newSessionWorkspace.isolated")}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
