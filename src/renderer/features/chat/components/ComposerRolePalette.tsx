import type { RoleAgentCatalogItem } from "@shared/contracts/ipc";

type ComposerRolePaletteProps = {
  items: RoleAgentCatalogItem[];
  onSelect: (item: RoleAgentCatalogItem) => void;
  emptyLabel: string;
};

export function ComposerRolePalette({ items, onSelect, emptyLabel }: ComposerRolePaletteProps) {
  if (items.length === 0) {
    return (
      <div className="composer-palette">
        <div className="composer-palette-empty">{emptyLabel}</div>
      </div>
    );
  }

  return (
    <div className="composer-palette">
      {items.map((item) => (
        <button
          key={item.name}
          type="button"
          className="composer-palette-item"
          onClick={() => onSelect(item)}
        >
          <span className="composer-palette-name">@{item.name}</span>
          {item.description && (
            <span className="composer-palette-description">{item.description}</span>
          )}
        </button>
      ))}
    </div>
  );
}
