import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from "react";
import { createPortal } from "react-dom";
import { useT } from "@renderer/i18n/useT";
import { useInspectorStore } from "./inspector-store";
import { useProjectFilesModalStore } from "@renderer/features/navigation/project-files-modal-store";

const VIEWPORT_GUTTER = 8;
const ANCHOR_GAP = 4;

type InspectorAddMenuProps = {
  anchorRef: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
};

export function InspectorAddMenu({ anchorRef, onClose }: InspectorAddMenuProps) {
  const t = useT();
  const menuRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const [coords, setCoords] = useState({ x: 0, y: 0 });

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  // Anchor below-left of the "+" button once mounted, then clamp inside the
  // viewport with an 8px gutter (client coordinates; the menu is position: fixed).
  useLayoutEffect(() => {
    const menu = menuRef.current;
    const anchor = anchorRef.current;
    if (!menu || !anchor) return;
    const menuRect = menu.getBoundingClientRect();
    const anchorRect = anchor.getBoundingClientRect();
    const left = Math.max(
      VIEWPORT_GUTTER,
      Math.min(
        anchorRect.left,
        window.innerWidth - menuRect.width - VIEWPORT_GUTTER,
      ),
    );
    const top = Math.max(
      VIEWPORT_GUTTER,
      Math.min(
        anchorRect.bottom + ANCHOR_GAP,
        window.innerHeight - menuRect.height - VIEWPORT_GUTTER,
      ),
    );
    setCoords((previous) =>
      previous.x === left && previous.y === top ? previous : { x: left, y: top },
    );
  }, [anchorRef]);

  useEffect(() => {
    menuRef.current
      ?.querySelector<HTMLButtonElement>('[role="menuitem"]')
      ?.focus();
  }, []);

  useEffect(() => {
    function handlePointerDown(event: Event) {
      if (!(event.target instanceof Node)) return;
      // Ignore the anchor so the "+" button's own click can toggle the menu
      // closed instead of closing on pointerdown and instantly reopening.
      if (anchorRef.current?.contains(event.target)) return;
      const menu = menuRef.current;
      if (menu && !menu.contains(event.target)) {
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
  }, [anchorRef]);

  function handleKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onCloseRef.current();
      return;
    }
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ??
        [],
    );
    if (items.length === 0) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const direction = event.key === "ArrowDown" ? 1 : -1;
      const activeIndex = items.findIndex((item) => item === document.activeElement);
      const nextIndex =
        activeIndex === -1
          ? direction === 1
            ? 0
            : items.length - 1
          : (activeIndex + direction + items.length) % items.length;
      items[nextIndex].focus();
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      const active = document.activeElement;
      if (active instanceof HTMLButtonElement && items.includes(active)) {
        active.click();
      }
    }
  }

  function handleOpenFile() {
    onCloseRef.current();
    useProjectFilesModalStore.getState().open();
  }

  function handleOpenWeb() {
    onCloseRef.current();
    useInspectorStore.getState().openEmptyWebTab();
  }

  return createPortal(
    <div
      ref={menuRef}
      className="ctx-menu"
      role="menu"
      aria-label={t("chat.inspector.addPage")}
      style={{ left: coords.x, top: coords.y }}
      onKeyDown={handleKeyDown}
    >
      <button
        type="button"
        role="menuitem"
        className="ctx-menu-item"
        onClick={handleOpenFile}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>
        {t("chat.inspector.addOpenFile")}
      </button>
      <button
        type="button"
        role="menuitem"
        className="ctx-menu-item"
        onClick={handleOpenWeb}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a13.5 13.5 0 0 1 0 18 13.5 13.5 0 0 1 0-18Z"/></svg>
        {t("chat.inspector.addOpenWeb")}
      </button>
    </div>,
    document.body,
  );
}
