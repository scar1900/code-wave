import React, { useEffect, useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { ComposerSelectOption } from "./ComposerSelect";

export interface CascadingModelPickerProps {
  providerOptions: ComposerSelectOption[];
  modelOptionsByProvider: Record<string, ComposerSelectOption[]>;
  selectedProviderId: string | null;
  selectedModelRef: string | null;
  onModelSelect: (modelRef: string) => void;
  onAddProvider: () => void;
  disabled?: boolean;
  noModelsLabel: string;
}

export function CascadingModelPicker({
  providerOptions,
  modelOptionsByProvider,
  selectedProviderId,
  selectedModelRef,
  onModelSelect,
  onAddProvider,
  disabled = false,
  noModelsLabel,
}: CascadingModelPickerProps) {
  const [open, setOpen] = useState(false);
  const [hoveredProviderId, setHoveredProviderId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  const selectedProvider = providerOptions.find((o) => o.value === selectedProviderId);
  const selectedModel = modelOptionsByProvider[selectedProviderId ?? ""]?.find(
    (o) => o.value === selectedModelRef,
  );
  const displayLabel =
    selectedProvider && selectedModel
      ? `${selectedProvider.label} / ${selectedModel.label}`
      : selectedProvider
        ? selectedProvider.label
        : "选择模型";

  // Close on Escape and outside pointerdown — also reset hover state
  useEffect(() => {
    if (!open) {
      setHoveredProviderId(null);
      return;
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    }
    function handlePointerDown(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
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

  const activeProviderId = hoveredProviderId ?? selectedProviderId;
  const activeModelOptions = modelOptionsByProvider[activeProviderId ?? ""] ?? [];

  function handleProviderEnter(providerId: string) {
    if (providerId === "__add-provider__") return;
    setHoveredProviderId(providerId);
  }

  function handleAddProviderClick() {
    onAddProvider();
    setOpen(false);
  }

  function handleModelClick(modelRef: string) {
    onModelSelect(modelRef);
    setOpen(false);
  }

  function renderOptionButton(
    option: ComposerSelectOption,
    isActive: boolean,
    onClick: () => void,
    onMouseEnter?: () => void,
  ) {
    return (
      <button
        key={option.value}
        type="button"
        data-value={option.value}
        className={["cascading-model-picker-item", isActive ? "is-active" : ""]
          .filter(Boolean)
          .join(" ")}
        onClick={onClick}
        onMouseEnter={onMouseEnter}
      >
        {option.icon ? <option.icon size={12} aria-hidden="true" /> : null}
        {option.label}
      </button>
    );
  }

  return (
    <div className="cascading-model-picker" ref={containerRef}>
      <button
        type="button"
        className="composer-select-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={panelId}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="composer-select-trigger-label">{displayLabel}</span>
        <ChevronDown size={12} aria-hidden="true" />
      </button>
      {open ? (
        <div id={panelId} className="cascading-model-picker-panel" role="dialog">
          <div className="cascading-model-picker-providers">
            {providerOptions.map((option) => {
              const isAddProvider = option.value === "__add-provider__";
              const isActive = isAddProvider
                ? false
                : option.value === activeProviderId;
              return (
                <React.Fragment key={option.value}>
                  {option.separatorBefore ? (
                    <div className="cascading-model-picker-separator" />
                  ) : null}
                  {renderOptionButton(
                    option,
                    isActive,
                    isAddProvider ? handleAddProviderClick : () => {},
                    isAddProvider ? undefined : () => handleProviderEnter(option.value),
                  )}
                </React.Fragment>
              );
            })}
          </div>
          <div className="cascading-model-picker-models">
            {activeModelOptions.length === 0 ? (
              <div className="cascading-model-picker-empty">{noModelsLabel}</div>
            ) : (
              activeModelOptions.map((option) =>
                renderOptionButton(option, option.value === selectedModelRef, () =>
                  handleModelClick(option.value),
                ),
              )
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
