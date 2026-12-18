import type { ReactNode } from "react";

export type ActionSheetAction = {
  label: string;
  onClick: () => void;
  variant?: "primary" | "secondary" | "ghost" | "danger-soft";
  disabled?: boolean;
  icon?: ReactNode;
};

type ComposerActionSheetProps = {
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  description?: ReactNode;
  actions: ActionSheetAction[];
  actionsClassName?: string;
  children?: ReactNode;
  onClose?: () => void;
};

function actionButtonClass(variant?: ActionSheetAction["variant"]): string {
  if (variant === "danger-soft") return "sheet-btn danger-soft";
  if (variant === "ghost") return "sheet-btn ghost";
  if (variant === "secondary") return "sheet-btn secondary";
  return "sheet-btn primary";
}

export function ComposerActionSheet({
  title,
  subtitle,
  icon,
  description,
  actions,
  actionsClassName,
  children,
  onClose,
}: ComposerActionSheetProps) {
  return (
    <section className="composer-action-sheet" role="region" aria-label={title}>
      <div className="sheet-arrow" aria-hidden="true" />
      <header className="sheet-head">
        {icon ? <div className="sheet-icon">{icon}</div> : null}
        <div className="sheet-title-wrap">
          <div className="sheet-title">{title}</div>
          {subtitle ? <div className="sheet-sub">{subtitle}</div> : null}
        </div>
        {onClose ? (
          <button
            type="button"
            className="sheet-close"
            aria-label="关闭"
            onClick={onClose}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
          </button>
        ) : null}
      </header>
      {description || children ? (
        <div className="sheet-body">
          {description ? <div className="sheet-description">{description}</div> : null}
          {children}
        </div>
      ) : null}
      <div className={["sheet-actions", actionsClassName].filter(Boolean).join(" ")}>
        {actions.map((action) => (
          <button
            key={action.label}
            type="button"
            className={actionButtonClass(action.variant)}
            disabled={action.disabled}
            onClick={action.onClick}
          >
            {action.icon ? <span className="sheet-btn-icon">{action.icon}</span> : null}
            {action.label}
          </button>
        ))}
      </div>
    </section>
  );
}
