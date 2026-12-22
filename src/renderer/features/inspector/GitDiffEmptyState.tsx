import type { CSSProperties, ReactNode } from "react";

type GitDiffEmptyStateProps = {
  kind: "not-initialized" | "no-changes" | "unavailable";
  children: ReactNode;
  onRetry?: () => void;
  retryLabel?: string;
};

/** Pixel-art robot used for the Git diff empty and failure states. */
export function GitDiffEmptyState({
  kind,
  children,
  onRetry,
  retryLabel,
}: GitDiffEmptyStateProps) {
  const isHappy = kind === "no-changes";
  const eyeColor = isHappy ? "var(--accent)" : "var(--warn)";

  return (
    <div className="inspector-pane git-diff-empty-state">
      <div className="git-diff-empty-state__content">
        <svg
          className="git-diff-empty-state__robot"
          viewBox="0 0 96 96"
          width="96"
          height="96"
          role="img"
          aria-hidden="true"
          shapeRendering="crispEdges"
          style={{ "--git-diff-eye": eyeColor } as CSSProperties}
        >
          {/* Antenna and status light */}
          <rect x="45" y="6" width="6" height="6" fill="var(--git-diff-shell-shadow, var(--border-strong))" />
          <rect x="42" y="12" width="12" height="4" fill="var(--git-diff-shell-shadow, var(--border-strong))" />
          <rect x="45" y="9" width="6" height="6" fill="var(--git-diff-eye)" />

          {/* Stepped white shell */}
          <path
            d="M24 20h48v4h8v8h4v32h-4v8h-8v4H24v-4h-8v-8h-4V32h4v-8h8z"
            fill="var(--git-diff-shell, var(--surface))"
          />
          <path
            d="M24 20h48v4h8v8h4v32h-4v8h-8v4H24v-4h-8v-8h-4V32h4v-8h8z"
            fill="none"
            stroke="var(--git-diff-shell-shadow, var(--border-strong))"
            strokeWidth="4"
          />

          {/* Deep blue face mask */}
          <path
            d="M24 36h48v4h8v24h-8v8H24v-8h-8V40h8z"
            fill="var(--git-diff-mask, #15223b)"
          />
          <path d="M24 36h48v4H24z" fill="var(--git-diff-mask-highlight, #293956)" />

          {/* Two expressions share the same mask. */}
          {isHappy ? (
            <>
              <path d="M28 52h4v4h4v4h4v-4h4v-4h4v8h-4v4H36v-4h-8z" fill="var(--git-diff-eye)" />
              <path d="M52 52h4v4h4v4h4v-4h4v-4h4v8h-4v4H60v-4h-8z" fill="var(--git-diff-eye)" />
            </>
          ) : (
            <>
              <rect x="28" y="49" width="12" height="12" fill="var(--git-diff-eye)" />
              <rect x="56" y="52" width="8" height="8" fill="var(--git-diff-eye)" />
              <rect x="44" y="64" width="8" height="4" fill="var(--git-diff-eye)" opacity="0.7" />
            </>
          )}

          {/* Small side pixels echo the app icon silhouette. */}
          <rect x="8" y="36" width="4" height="12" fill="var(--git-diff-shell-shadow, var(--border-strong))" />
          <rect x="84" y="36" width="4" height="12" fill="var(--git-diff-shell-shadow, var(--border-strong))" />
        </svg>
        <div className="git-diff-empty-state__label">{children}</div>
        {onRetry && retryLabel && (
          <button type="button" onClick={onRetry}>
            {retryLabel}
          </button>
        )}
      </div>
    </div>
  );
}
