import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactPortal,
} from "react";
import { createPortal } from "react-dom";
import type { ProviderModelOption } from "@shared/types/provider";
import { useT } from "@renderer/i18n/useT";

export type ProviderModelPickerPopoverProps = {
  id: string;
  anchor: HTMLButtonElement;
  providerLabel: string;
  providerTypeLabel: string;
  models: readonly ProviderModelOption[];
  currentModelId: string;
  usedModelIds: ReadonlySet<string>;
  onSelect(option: ProviderModelOption): void;
  onClose(): void;
};

type PopoverPosition = {
  top: number;
  right: number;
};

export function ProviderModelPickerPopover(
  props: ProviderModelPickerPopoverProps,
): ReactPortal {
  const t = useT();
  const popoverRef = useRef<HTMLDivElement>(null);
  const modelButtonRefs = useRef(new Map<string, HTMLButtonElement>());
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
  }, [props.anchor, props.models]);

  useLayoutEffect(() => {
    const firstModel = props.models[0];
    const focusTarget =
      modelButtonRefs.current.get(props.currentModelId) ??
      (firstModel ? modelButtonRefs.current.get(firstModel.id) : popoverRef.current);

    focusTarget?.focus();
  }, [props.currentModelId, props.models]);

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

  const title = `${props.providerLabel} · ${props.providerTypeLabel}`;

  return createPortal(
    <div
      ref={popoverRef}
      className="settings-model-fetch-popover"
      id={props.id}
      role="dialog"
      aria-label={title}
      tabIndex={-1}
      style={{
        top: position?.top ?? 0,
        right: position?.right ?? 0,
        visibility: position ? "visible" : "hidden",
      }}
    >
      {props.models.length === 0 ? (
        <div className="settings-model-fetch-popover-empty">
          {t("settings.models.noFetchedModels")}
        </div>
      ) : (
        <>
          <div className="settings-model-fetch-popover-header">
            <span>{title}</span>
            <span className="settings-model-fetch-popover-count">
              {t("settings.models.availableModelCount", {
                count: props.models.length,
              })}
            </span>
          </div>
          <div className="settings-model-fetch-popover-list">
            {props.models.map((model) => (
              <button
                key={model.id}
                ref={(button) => {
                  if (button) {
                    modelButtonRefs.current.set(model.id, button);
                  } else {
                    modelButtonRefs.current.delete(model.id);
                  }
                }}
                type="button"
                className="settings-model-fetch-popover-item"
                onClick={() => props.onSelect(model)}
              >
                <span className="settings-model-fetch-popover-id">{model.id}</span>
                {model.supportsImage ? (
                  <span className="settings-model-fetch-popover-badge">
                    {t("settings.models.visionBadge")}
                  </span>
                ) : null}
                {props.usedModelIds.has(model.id) ? (
                  <span className="settings-model-fetch-popover-badge">
                    {t("settings.models.alreadyAdded")}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        </>
      )}
    </div>,
    document.body,
  );
}
