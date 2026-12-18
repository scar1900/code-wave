import { useState } from "react";
import { useT } from "@renderer/i18n/useT";

type AddMarketplaceDialogProps = {
  onClose: () => void;
  onSubmit: (source: string) => void;
};

export function AddMarketplaceDialog({ onClose, onSubmit }: AddMarketplaceDialogProps) {
  const t = useT();
  const [source, setSource] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = source.trim();
    if (!trimmed) {
      setValidationError(t("marketplace.addDialog.errorEmpty"));
      return;
    }
    onSubmit(trimmed);
  }

  return (
    <div className="marketplace-dialog-overlay" onClick={onClose} role="presentation">
      <div className="marketplace-dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <h3>{t("marketplace.addDialog.title")}</h3>
        <form onSubmit={handleSubmit}>
          <label htmlFor="marketplace-source">{t("marketplace.addDialog.sourceLabel")}</label>
          <input
            id="marketplace-source"
            type="text"
            value={source}
            onChange={(e) => {
              setSource(e.target.value);
              setValidationError(null);
            }}
            placeholder={t("marketplace.addDialog.sourcePlaceholder")}
            autoFocus
          />
          {validationError ? (
            <div className="marketplace-dialog-error" role="alert">
              {validationError}
            </div>
          ) : null}
          <div className="marketplace-dialog-actions">
            <button type="button" onClick={onClose}>
              {t("common.cancel")}
            </button>
            <button type="submit">{t("common.confirm")}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
