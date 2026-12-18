import type { ChangeEventHandler, ReactNode } from "react";

type SettingsPanelProps = {
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
};

type SettingsCardProps = {
  children: ReactNode;
  className?: string;
};

type SettingsSwitchProps = {
  checked: boolean;
  onChange: ChangeEventHandler<HTMLInputElement>;
  disabled?: boolean;
  id?: string;
};

export function SettingsPanel({
  title,
  description,
  actions,
  children,
}: SettingsPanelProps) {
  return (
    <section className="settings-panel">
      <div className={actions ? "settings-panel-header with-actions" : "settings-panel-header"}>
        <div>
          <div className="settings-panel-eyebrow">SETTINGS</div>
          <h2 className="settings-panel-title">{title}</h2>
          {description ? <p className="settings-panel-subtitle">{description}</p> : null}
        </div>
        {actions ? <div className="settings-panel-actions">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

export function SettingsCard({ children, className }: SettingsCardProps) {
  return <div className={className ? `settings-card ${className}` : "settings-card"}>{children}</div>;
}

export function SettingsSwitch({
  checked,
  onChange,
  disabled = false,
  id,
}: SettingsSwitchProps) {
  return (
    <label className="settings-switch">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={onChange}
        disabled={disabled}
      />
      <span className="settings-switch-slider" />
    </label>
  );
}
