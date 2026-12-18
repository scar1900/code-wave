import { ArrowLeft } from "lucide-react";
import { useT } from "@renderer/i18n/useT";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";
import type { SettingsSection } from "@renderer/state/settings-navigation";
import { SETTINGS_SECTIONS } from "./settings-sections";

type SettingsSidebarProps = {
  section: SettingsSection;
  setSection: (section: SettingsSection) => void;
};

export function SettingsSidebar({ section, setSection }: SettingsSidebarProps) {
  const t = useT();
  const setView = useUiPreferencesStore((s) => s.setView);
  const settingsIntent = useUiPreferencesStore((s) => s.settingsIntent);
  const consumeSettingsIntent = useUiPreferencesStore((s) => s.consumeSettingsIntent);

  return (
    <aside className="settings-sidebar">
      <div className="settings-sidebar-header">
        <button
          className="settings-back"
          type="button"
          onClick={() => setView("chat")}
        >
          <ArrowLeft size={14} />
          <span className="settings-back-label" aria-label="Code Wave" />
        </button>
      </div>

      <div className="settings-sidebar-scroll">
        <div className="settings-sidebar-group">
          <div className="settings-sidebar-label">{t("settings.title")}</div>
          <nav className="settings-categories">
            {SETTINGS_SECTIONS.map((entry) => {
              const Icon = entry.icon;
              return (
                <button
                  key={entry.id}
                  className="settings-category"
                  type="button"
                  data-active={section === entry.id}
                  onClick={() => {
                    if (settingsIntent) {
                      consumeSettingsIntent(settingsIntent.id);
                    }
                    setSection(entry.id);
                  }}
                >
                  <Icon size={15} />
                  <span>{t(entry.labelKey as never)}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </div>

      <div className="settings-sidebar-footer">Code Wave</div>
    </aside>
  );
}
