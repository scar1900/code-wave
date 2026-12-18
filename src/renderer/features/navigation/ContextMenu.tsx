import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import { createPortal } from "react-dom";

export type ContextMenuItem = {
  key: string;
  icon: ReactNode;
  label: string;
  onSelect: () => void;
};

type ContextMenuProps = {
  position: { x: number; y: number };
  items: ContextMenuItem[];
  onClose: () => void;
};

const VIEWPORT_GUTTER = 8;

export function ContextMenu({ position, items, onClose }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const [coords, setCoords] = useState(position);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  // Measure once mounted, then clamp inside the viewport with an 8px gutter
  // (client coordinates; the menu itself is position: fixed).
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const rect = menu.getBoundingClientRect();
    const left = Math.max(
      VIEWPORT_GUTTER,
      Math.min(position.x, window.innerWidth - rect.width - VIEWPORT_GUTTER),
    );
    const top = Math.max(
      VIEWPORT_GUTTER,
      Math.min(position.y, window.innerHeight - rect.height - VIEWPORT_GUTTER),
    );
    setCoords((previous) =>
      previous.x === left && previous.y === top ? previous : { x: left, y: top },
    );
  }, [position.x, position.y]);

  useEffect(() => {
    menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
  }, []);

  useEffect(() => {
    function handlePointerDown(event: Event) {
      const menu = menuRef.current;
      if (menu && event.target instanceof Node && !menu.contains(event.target)) {
        onCloseRef.current();
      }
    }
    function handleDismiss() {
      onCloseRef.current();
    }
    document.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("blur", handleDismiss);
    window.addEventListener("resize", handleDismiss);
    window.addEventListener("scroll", handleDismiss, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("blur", handleDismiss);
      window.removeEventListener("resize", handleDismiss);
      window.removeEventListener("scroll", handleDismiss, true);
    };
  }, []);

  function handleKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onCloseRef.current();
      return;
    }
    const menuItems = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [],
    );
    if (menuItems.length === 0) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const direction = event.key === "ArrowDown" ? 1 : -1;
      const activeIndex = menuItems.findIndex((item) => item === document.activeElement);
      const nextIndex =
        activeIndex === -1
          ? direction === 1
            ? 0
            : menuItems.length - 1
          : (activeIndex + direction + menuItems.length) % menuItems.length;
      menuItems[nextIndex].focus();
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      const active = document.activeElement;
      if (active instanceof HTMLButtonElement && menuItems.includes(active)) {
        active.click();
      }
    }
  }

  return createPortal(
    <div
      ref={menuRef}
      className="ctx-menu"
      role="menu"
      style={{ left: coords.x, top: coords.y }}
      onKeyDown={handleKeyDown}
    >
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          role="menuitem"
          className="ctx-menu-item"
          onClick={item.onSelect}
        >
          {item.icon}
          {item.label}
        </button>
      ))}
    </div>,
    document.body,
  );
}
