import { useRef } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";

export type ColumnDragResult = "collapse" | "resize";

export function ColumnResizeHandle({
  edge,
  label,
  valueNow,
  valueMin,
  valueMax,
  onDragStart,
  onDrag,
  onDragEnd,
}: {
  edge: "left" | "right";
  label: string;
  valueNow: number;
  valueMin: number;
  valueMax: number;
  onDragStart: () => number;
  onDrag: (startWidth: number, deltaX: number) => ColumnDragResult;
  onDragEnd?: () => void;
}) {
  const dragging = useRef(false);

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const startWidth = onDragStart();
    const originX = event.clientX;
    dragging.current = true;
    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const end = () => {
      if (!dragging.current) return;
      dragging.current = false;
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      onDragEnd?.();
    };
    const onMove = (moveEvent: PointerEvent) => {
      const result = onDrag(startWidth, moveEvent.clientX - originX);
      if (result === "collapse") end();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }

  return (
    <div
      className={`column-resize-handle column-resize-handle-${edge}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={Math.round(valueNow)}
      aria-valuemin={valueMin}
      aria-valuemax={valueMax}
      onPointerDown={onPointerDown}
    />
  );
}
