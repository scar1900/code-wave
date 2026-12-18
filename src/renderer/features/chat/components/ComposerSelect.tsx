import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, type LucideIcon } from "lucide-react";

export type ComposerSelectOption = {
  value: string;
  label: string;
  icon?: LucideIcon;
  separatorBefore?: boolean;
  kind?: "option" | "action";
};

type ComposerSelectProps = {
  value: string;
  options: ComposerSelectOption[];
  onChange: (value: string) => void | Promise<void>;
  ariaLabel: string;
  disabled?: boolean;
  emptyLabel?: string;
  className?: string;
};

export function ComposerSelect({
  value,
  options,
  onChange,
  ariaLabel,
  disabled = false,
  emptyLabel = "—",
  className,
}: ComposerSelectProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const listboxRef = useRef<HTMLDivElement>(null);
  const listboxId = useId();
  const selectedOption = options.find((option) => option.value === value);
  const displayLabel = selectedOption?.label ?? emptyLabel;

  useEffect(() => {
    if (!open) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
        return;
      }

      const buttons = listboxRef.current?.querySelectorAll<HTMLButtonElement>(
        '[role="option"]',
      );
      if (!buttons || buttons.length === 0) return;
      const items = Array.from(buttons);
      const currentIndex = items.indexOf(
        document.activeElement as HTMLButtonElement,
      );

      if (event.key === "ArrowDown") {
        event.preventDefault();
        const nextIndex =
          currentIndex < 0 ? 0 : (currentIndex + 1) % items.length;
        items[nextIndex]?.focus();
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        const nextIndex =
          currentIndex < 0
            ? items.length - 1
            : (currentIndex - 1 + items.length) % items.length;
        items[nextIndex]?.focus();
      } else if (event.key === "Home") {
        event.preventDefault();
        items[0]?.focus();
      } else if (event.key === "End") {
        event.preventDefault();
        items[items.length - 1]?.focus();
      } else if (event.key === "Enter" || event.key === " ") {
        const focused = document.activeElement as HTMLElement | null;
        if (focused?.getAttribute("role") === "option") {
          event.preventDefault();
          const nextValue = focused.dataset.value;
          if (nextValue !== undefined) {
            void handleSelect(nextValue);
          }
        }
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

  useLayoutEffect(() => {
    if (!open) return;
    const buttons = listboxRef.current?.querySelectorAll<HTMLButtonElement>(
      '[role="option"]',
    );
    if (!buttons || buttons.length === 0) return;
    const items = Array.from(buttons);
    const currentIndex = options.findIndex(
      (option) => option.value === value && option.kind !== "action",
    );
    items[currentIndex >= 0 ? currentIndex : 0]?.focus();
  }, [open, options, value]);

  async function handleSelect(nextValue: string) {
    if (nextValue === value) {
      setOpen(false);
      return;
    }
    setOpen(false);
    await onChange(nextValue);
  }

  return (
    <div className={["composer-select", className].filter(Boolean).join(" ")} ref={containerRef}>
      <button
        type="button"
        className="composer-select-trigger"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        disabled={disabled || options.length === 0}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="composer-select-trigger-label">{displayLabel}</span>
        <ChevronDown size={12} aria-hidden="true" />
      </button>
      {open ? (
        <div
          id={listboxId}
          className="composer-select-menu"
          role="listbox"
          aria-label={ariaLabel}
          ref={listboxRef}
        >
          {options.length === 0 ? (
            <div className="composer-select-empty">{emptyLabel}</div>
          ) : (
            options.map((option) => (
              <React.Fragment key={option.value}>
                {option.separatorBefore ? (
                  <div className="composer-select-separator" />
                ) : null}
                <button
                  type="button"
                  role="option"
                  data-value={option.value}
                  aria-selected={
                    option.kind === "action" ? undefined : option.value === value
                  }
                  className={[
                    "composer-select-item",
                    option.value === value && option.kind !== "action"
                      ? "is-active"
                      : "",
                  ].filter(Boolean).join(" ")}
                  onClick={() => void handleSelect(option.value)}
                >
                  {option.icon ? (
                    <option.icon size={12} aria-hidden="true" />
                  ) : null}
                  {option.label}
                </button>
              </React.Fragment>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}
