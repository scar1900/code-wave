import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown } from "lucide-react";

export type SettingsSelectOption = {
  value: string;
  label: string;
};

type SettingsSelectProps = {
  value: string;
  options: SettingsSelectOption[];
  onChange: (value: string) => void | Promise<void>;
  ariaLabel: string;
  disabled?: boolean;
  emptyLabel?: string;
  triggerClassName?: string;
  shellClassName?: string;
  menuAlign?: "left" | "right";
};

type MenuPosition = {
  top: number;
  left: number;
  minWidth: number;
  maxHeight: number;
};

const MENU_GAP = 6;
const VIEWPORT_PADDING = 8;
const MENU_MAX_HEIGHT = 280;

function positionMenu(
  trigger: HTMLElement,
  menu: HTMLElement | null,
  menuAlign: "left" | "right",
): MenuPosition {
  const triggerRect = trigger.getBoundingClientRect();
  const menuWidth = Math.max(triggerRect.width, menu?.offsetWidth ?? 0);
  const menuHeight = menu?.offsetHeight ?? 0;
  const spaceBelow = window.innerHeight - triggerRect.bottom - VIEWPORT_PADDING;
  const spaceAbove = triggerRect.top - VIEWPORT_PADDING;
  const openUp = menuHeight > spaceBelow && spaceAbove > spaceBelow;
  const maxHeight = Math.max(
    80,
    Math.min(MENU_MAX_HEIGHT, (openUp ? spaceAbove : spaceBelow) - MENU_GAP),
  );
  const height = menuHeight > 0 ? Math.min(menuHeight, maxHeight) : maxHeight;
  let left =
    menuAlign === "right" ? triggerRect.right - menuWidth : triggerRect.left;
  left = Math.min(
    Math.max(VIEWPORT_PADDING, left),
    Math.max(VIEWPORT_PADDING, window.innerWidth - menuWidth - VIEWPORT_PADDING),
  );

  return {
    top: openUp ? triggerRect.top - height - MENU_GAP : triggerRect.bottom + MENU_GAP,
    left,
    minWidth: triggerRect.width,
    maxHeight,
  };
}

export function SettingsSelect({
  value,
  options,
  onChange,
  ariaLabel,
  disabled = false,
  emptyLabel = "—",
  triggerClassName,
  shellClassName,
  menuAlign = "left",
}: SettingsSelectProps) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<MenuPosition | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();
  const selectedOption = options.find((option) => option.value === value);
  const displayLabel = selectedOption?.label ?? emptyLabel;

  useLayoutEffect(() => {
    if (!open) {
      setPosition(null);
      return;
    }

    const trigger = triggerRef.current;
    if (!trigger) return;
    setPosition(positionMenu(trigger, menuRef.current, menuAlign));
  }, [open, menuAlign, options, value]);

  useEffect(() => {
    if (!open) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
      }
    }

    function handlePointerDown(event: MouseEvent) {
      const target = event.target as Node;
      if (containerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    }

    function handleViewportChange(event?: Event) {
      if (
        event &&
        event.target instanceof Node &&
        menuRef.current?.contains(event.target)
      ) {
        return;
      }
      setOpen(false);
    }

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("resize", handleViewportChange);
    window.addEventListener("scroll", handleViewportChange, true);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("resize", handleViewportChange);
      window.removeEventListener("scroll", handleViewportChange, true);
    };
  }, [open]);

  async function handleSelect(nextValue: string) {
    if (nextValue === value) {
      setOpen(false);
      return;
    }

    setOpen(false);
    await onChange(nextValue);
  }

  const menu = open ? (
    <div
      ref={menuRef}
      id={listboxId}
      className="settings-select-menu"
      data-align={menuAlign}
      role="listbox"
      aria-label={ariaLabel}
      style={
        position
          ? {
              top: position.top,
              left: position.left,
              minWidth: position.minWidth,
              maxHeight: position.maxHeight,
            }
          : { visibility: "hidden" }
      }
    >
      {options.length === 0 ? (
        <div className="settings-select-empty">{emptyLabel}</div>
      ) : (
        options.map((option) => (
          <button
            key={option.value}
            type="button"
            role="option"
            aria-selected={option.value === value}
            className={[
              "settings-select-item",
              option.value === value ? "is-active" : "",
            ].filter(Boolean).join(" ")}
            onClick={() => void handleSelect(option.value)}
          >
            {option.label}
          </button>
        ))
      )}
    </div>
  ) : null;

  return (
    <div
      className={[
        "settings-select-shell",
        shellClassName ?? "",
      ].filter(Boolean).join(" ")}
      ref={containerRef}
    >
      <button
        ref={triggerRef}
        type="button"
        className={[
          "settings-select-trigger",
          triggerClassName ?? "",
        ].filter(Boolean).join(" ")}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        disabled={disabled || options.length === 0}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="settings-select-trigger-label">{displayLabel}</span>
        <ChevronDown size={12} aria-hidden="true" />
      </button>

      {menu && typeof document !== "undefined" ? createPortal(menu, document.body) : null}
    </div>
  );
}
