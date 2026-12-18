import { useState, useEffect, useCallback, forwardRef, useImperativeHandle } from "react";
import type { SlashCatalogItem } from "@shared/contracts/ipc";

type ComposerSlashPaletteProps = {
  commands: SlashCatalogItem[];
  onSelect: (command: SlashCatalogItem) => void;
};

export interface ComposerSlashPaletteHandle {
  navigateUp: () => void;
  navigateDown: () => void;
  selectCurrent: () => void;
}

export const ComposerSlashPalette = forwardRef<
  ComposerSlashPaletteHandle,
  ComposerSlashPaletteProps
>(function ComposerSlashPalette({ commands, onSelect }, ref) {
  const [highlighted, setHighlighted] = useState(0);

  useEffect(() => {
    setHighlighted(0);
  }, [commands.length]);

  const selectHighlighted = useCallback(() => {
    if (commands.length === 0) return;
    const idx = Math.min(highlighted, commands.length - 1);
    onSelect(commands[idx]);
  }, [commands, highlighted, onSelect]);

  useImperativeHandle(ref, () => ({
    navigateUp: () => {
      setHighlighted((prev) =>
        prev <= 0 ? commands.length - 1 : prev - 1,
      );
    },
    navigateDown: () => {
      setHighlighted((prev) =>
        prev >= commands.length - 1 ? 0 : prev + 1,
      );
    },
    selectCurrent: () => {
      selectHighlighted();
    },
  }), [commands.length, selectHighlighted]);

  if (commands.length === 0) return null;

  return (
    <div className="composer-palette">
      {commands.map((command, i) => (
        <button
          key={command.name}
          type="button"
          className={`composer-palette-item${i === highlighted ? " composer-palette-item-highlighted" : ""}`}
          onClick={() => onSelect(command)}
        >
          <span className="composer-palette-name">/{command.name}</span>
        </button>
      ))}
    </div>
  );
});
