import { useEffect, useRef, useState } from "react";
import { useT } from "@renderer/i18n/useT";

type ComposerAttachButtonProps = {
  disabled?: boolean;
  onPickFiles: () => void;
};

export function ComposerAttachButton({
  disabled,
  onPickFiles,
}: ComposerAttachButtonProps) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const firstItemRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    firstItemRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
      }
    }

    function handlePointerDown(event: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [open]);

  return (
    <div className="composer-attach" ref={containerRef}>
      <button
        type="button"
        className="composer-attach-trigger"
        aria-label={t("chat.composer.aria.attach")}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <line x1="12" y1="5" x2="12" y2="19" />
          <line x1="5" y1="12" x2="19" y2="12" />
        </svg>
      </button>
      {open ? (
        <div className="composer-attach-menu" role="menu">
          <button
            type="button"
            role="menuitem"
            ref={firstItemRef}
            onClick={() => {
              setOpen(false);
              onPickFiles();
            }}
          >
            {t("chat.composer.controls.attach")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
