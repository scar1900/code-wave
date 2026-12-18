import { useEffect, useState } from "react";
import { useT } from "@renderer/i18n/useT";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";
import { SettingsSidebar } from "./SettingsSidebar";
import { GeneralSettingsSection } from "./sections/GeneralSettingsSection";
import { ModelsSettingsSection } from "./sections/ModelsSettingsSection";
import { SkillProvidersSettingsSection } from "./sections/SkillProvidersSettingsSection";
import { McpSettingsSection } from "./sections/McpSettingsSection";
import { HarnessSettingsSection } from "./sections/HarnessSettingsSection";
import type { SettingsSection } from "@renderer/state/settings-navigation";
import { SETTINGS_SECTION_META } from "./settings-sections";

export function SettingsPage() {
  const t = useT();
  const setView = useUiPreferencesStore((s) => s.setView);
  const settingsIntent = useUiPreferencesStore((s) => s.settingsIntent);
  const consumeSettingsIntent = useUiPreferencesStore((s) => s.consumeSettingsIntent);
  const [section, setSection] = useState<SettingsSection>("general");
  const activeSection = SETTINGS_SECTION_META[section];
  const ActiveIcon = activeSection.icon;

  // Follow settings intent
  useEffect(() => {
    if (settingsIntent) {
      setSection(settingsIntent.section);
    }
  }, [settingsIntent?.id]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setView("chat");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setView]);

  return (
    <>
      <SettingsSidebar section={section} setSection={setSection} />
      <main className="settings-main-shell">
        <header className="settings-topbar">
          <div className="settings-topbar-title">
            <ActiveIcon size={18} />
            <h1>{t(activeSection.labelKey as never)}</h1>
          </div>
          <div className="settings-topbar-actions">
          </div>
        </header>
        <div className="settings-content">
          <div className="settings-content-inner">
            {section === "general" ? (
              <GeneralSettingsSection />
            ) : section === "skill-providers" ? (
              <SkillProvidersSettingsSection />
            ) : section === "mcp" ? (
              <McpSettingsSection />
            ) : section === "harness" ? (
              <HarnessSettingsSection />
            ) : (
              <ModelsSettingsSection
                addProviderRequestId={
                  settingsIntent?.section === "models" && settingsIntent.action === "add-provider"
                    ? settingsIntent.id
                    : null
                }
                onAddProviderRequestHandled={consumeSettingsIntent}
              />
            )}
          </div>
        </div>
      </main>
    </>
  );
}
