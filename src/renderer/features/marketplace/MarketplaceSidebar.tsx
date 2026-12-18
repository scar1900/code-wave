import { useState } from "react";
import { Check, Plus, X } from "lucide-react";
import { useT } from "@renderer/i18n/useT";
import type { MarketplaceListItem } from "@shared/contracts/ipc";

type MarketplaceSidebarProps = {
  marketplaces: MarketplaceListItem[];
  isLoading: boolean;
  onBack: () => void;
  onAddMarketplace: (source: string) => void;
  onRemoveMarketplace: (name: string) => void;
};

export function MarketplaceSidebar({
  marketplaces,
  isLoading,
  onBack,
  onAddMarketplace,
  onRemoveMarketplace,
}: MarketplaceSidebarProps) {
  const t = useT();
  const [isAddingSource, setIsAddingSource] = useState(false);
  const [source, setSource] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);

  function closeInlineEditor() {
    setIsAddingSource(false);
    setSource("");
    setValidationError(null);
  }

  function submitSource() {
    const trimmed = source.trim();
    if (!trimmed) {
      setValidationError(t("marketplace.addDialog.errorEmpty"));
      return;
    }

    onAddMarketplace(trimmed);
    closeInlineEditor();
  }

  return (
    <aside className="marketplace-sidebar">
      <div className="marketplace-sidebar-header">
        <button
          className="marketplace-back"
          type="button"
          onClick={onBack}
          aria-label={t("marketplace.back")}
        >
          <svg aria-hidden="true" viewBox="0 0 18 16" fill="currentColor">
            <path d="M8 0h2v2H8v2H6v2H4v1h14v2H4v1h2v2h2v2h2v2H8v-2H6v-2H4v-2H2V9H0V7h2V6h2V4h2V2h2z" />
          </svg>
          <span className="marketplace-back-label" aria-label="Code Wave" />
        </button>
      </div>

      <div className="marketplace-sidebar-scroll">
        <section className="marketplace-sidebar-block">
          <div className="marketplace-sidebar-eyebrow">
            {t("marketplace.sidebarEyebrow")}
          </div>
          <h2 className="marketplace-title">{t("marketplace.title")}</h2>

          <div className="marketplace-section-header">
            <span className="marketplace-section-title">{t("marketplace.sourcesLabel")}</span>
            {isLoading ? <span className="marketplace-loading-dot" /> : null}
          </div>

          <nav className="marketplace-source-list" aria-label={t("marketplace.sourcesTitle")}>
            {marketplaces.length === 0 ? (
              <div className="marketplace-empty">{t("marketplace.noSources")}</div>
            ) : (
              marketplaces.map((marketplace) => (
                <div
                  key={marketplace.name}
                  className="marketplace-source-chip"
                  title={marketplace.sourceUri}
                >
                  <span className="marketplace-source-name">{marketplace.name}</span>
                  {!marketplace.isDefault ? (
                    <button
                      className="marketplace-source-remove"
                      type="button"
                      onClick={() => onRemoveMarketplace(marketplace.name)}
                      title={t("marketplace.removeSource")}
                      aria-label={t("marketplace.removeSource")}
                    >
                      <X size={11} />
                    </button>
                  ) : null}
                </div>
              ))
            )}
          </nav>

          {isAddingSource ? (
            <div className="marketplace-add-inline">
              <div className="marketplace-add-inline-row">
                <input
                  type="text"
                  value={source}
                  onChange={(e) => {
                    setSource(e.target.value);
                    setValidationError(null);
                  }}
                  placeholder={t("marketplace.addDialog.sourcePlaceholder")}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      submitSource();
                    }
                    if (e.key === "Escape") {
                      closeInlineEditor();
                    }
                  }}
                  autoFocus
                />
                <button
                  type="button"
                  className="marketplace-add-inline-confirm"
                  onClick={submitSource}
                  aria-label={t("common.confirm")}
                >
                  <Check size={12} />
                </button>
              </div>
              {validationError ? (
                <div className="marketplace-inline-error" role="alert">
                  {validationError}
                </div>
              ) : null}
            </div>
          ) : null}
        </section>
      </div>

      <div className="marketplace-sidebar-art" aria-hidden="true" />
      <div className="marketplace-sidebar-footer">
        <button
          className="marketplace-add-source"
          type="button"
          onClick={() => {
            if (isAddingSource) {
              closeInlineEditor();
              return;
            }
            setIsAddingSource(true);
            setValidationError(null);
          }}
        >
          <Plus size={14} />
          {t("marketplace.addSource")}
        </button>
      </div>
    </aside>
  );
}
