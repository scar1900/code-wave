import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactPortal,
} from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useT } from "@renderer/i18n/useT";

export type RuntimeErrorPopoverProps = {
  id: string;
  anchor: HTMLButtonElement;
  title: string;
  detail: string;
  onClose(): void;
};

type PopoverPosition = {
  top: number;
  right: number;
};

export function RuntimeErrorPopover(props: RuntimeErrorPopoverProps): ReactPortal {
  const t = useT();
  const popoverRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<PopoverPosition | null>(null);

  const handleClose = useCallback(() => {
    props.anchor.focus();
    props.onClose();
  }, [props.anchor, props.onClose]);

  useLayoutEffect(() => {
    const popover = popoverRef.current;
    if (!popover) return;

    const anchorRect = props.anchor.getBoundingClientRect();
    const popoverRect = popover.getBoundingClientRect();
    let top = anchorRect.bottom + 4;
    let right = Math.max(8, window.innerWidth - anchorRect.right);

    if (top + popoverRect.height > window.innerHeight - 8) {
      top = Math.max(8, anchorRect.top - popoverRect.height - 4);
    }

    if (window.innerWidth - right < popoverRect.width + 8) {
      right = Math.max(8, window.innerWidth - popoverRect.width - 8);
    }

    setPosition({ top, right });
  }, [props.anchor, props.title, props.detail]);

  useLayoutEffect(() => {
    popoverRef.current?.focus();
  }, []);

  useEffect(() => {
    function handlePointerDown(event: PointerEvent) {
      const popover = popoverRef.current;
      if (popover && !popover.contains(event.target as Node)) {
        handleClose();
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        handleClose();
      }
    }

    function handleScroll(event: Event) {
      const popover = popoverRef.current;
      if (event.target instanceof Node && popover?.contains(event.target)) {
        return;
      }

      handleClose();
    }

    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", handleScroll, true);
    window.addEventListener("resize", handleClose);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("resize", handleClose);
    };
  }, [handleClose]);

  return createPortal(
    <div
      ref={popoverRef}
      className="runtime-error-popover"
      role="dialog"
      aria-modal="false"
      aria-labelledby={`${props.id}-title`}
      tabIndex={-1}
      style={
        position
          ? { position: "fixed", top: position.top, right: position.right }
          : { visibility: "hidden" }
      }
    >
      <div className="runtime-error-popover-header">
        <h2 id={`${props.id}-title`} className="runtime-error-popover-title">
          {props.title}
        </h2>
        <button
          type="button"
          className="runtime-error-popover-close"
          onClick={handleClose}
          aria-label={t("common.close")}
        >
          <X size={14} />
        </button>
      </div>
      <div className="runtime-error-popover-body">
        <pre className="runtime-error-popover-detail">{props.detail}</pre>
      </div>
    </div>,
    document.body,
  );
}
