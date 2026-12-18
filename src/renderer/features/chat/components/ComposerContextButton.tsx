import { useState, useCallback, useEffect, useRef } from "react";
import { useChatStore } from "../chat-store";
import { ContextUsageOverlay } from "./ContextUsageOverlay";

export function ComposerContextButton() {
  const contextUsage = useChatStore((s) => s.contextUsage);
  const [overlayOpen, setOverlayOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  const toggleOverlay = useCallback(() => {
    setOverlayOpen((prev) => !prev);
  }, []);

  const closeOverlay = useCallback(() => {
    setOverlayOpen(false);
  }, []);

  useEffect(() => {
    if (!overlayOpen) {
      return;
    }

    function handleMouseDown(event: MouseEvent) {
      if (wrapperRef.current?.contains(event.target as Node)) {
        return;
      }

      closeOverlay();
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        closeOverlay();
      }
    }

    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [closeOverlay, overlayOpen]);

  const { usedTokens, totalTokens, compressing } = contextUsage;
  const hasData = totalTokens > 0;
  const percentage = hasData ? Math.round((usedTokens / totalTokens) * 100) : 0;
  const displayText = hasData ? `${percentage}%` : "--";

  // Color thresholds — use CSS custom properties for theme consistency
  let color = "var(--meta)";
  if (hasData) {
    if (percentage < 60) color = "var(--success)";
    else if (percentage <= 80) color = "var(--warn)";
    else color = "var(--danger)";
  }

  return (
    <div ref={wrapperRef} className="composer-context-button-wrapper">
      <button
        type="button"
        className={`composer-context-button ${compressing ? "composer-context-button--compressing" : ""}`}
        onClick={toggleOverlay}
        aria-label={`Context usage: ${displayText}`}
        title={`Context usage: ${usedTokens} / ${totalTokens} tokens`}
      >
        <svg width="22" height="10" viewBox="0 0 22 10" aria-hidden="true" fill="currentColor">
          {[0, 1, 2].map((i) => (
            <path key={i} transform={`translate(${i * 7} 0)`} fillRule="evenodd"
              d={hasData && percentage > (i * 100) / 3 ? "M0 8l2-5h5L5 8z" : "M0 8l2-5h5L5 8zM1.5 7h3l1-3h-3z"} />
          ))}
        </svg>
        <span
          className="composer-context-button-label"
          style={{ color: hasData ? color : undefined }}
        >
          {displayText}
        </span>
      </button>
      {overlayOpen && (
        <ContextUsageOverlay onClose={closeOverlay} />
      )}
    </div>
  );
}
