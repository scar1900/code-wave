import { useEffect, useState } from "react";
import { useT } from "@renderer/i18n/useT";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";
import type { Locale } from "@shared/types/locale";
import { SettingsCard, SettingsPanel } from "../SettingsScaffold";
import { useThemeStore, type ThemeMode } from "@renderer/state/theme-store";

export function GeneralSettingsSection() {
  const t = useT();
  const locale = useUiPreferencesStore((s) => s.locale);
  const setLocale = useUiPreferencesStore((s) => s.setLocale);
  const themeMode = useThemeStore((s) => s.mode);
  const setThemeMode = useThemeStore((s) => s.setMode);

  const [draft, setDraft] = useState<string | null>(null);
  const [stored, setStored] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedTick, setSavedTick] = useState(false);

  useEffect(() => {
    void window.codeWave.getUiPreferences().then((result) => {
      if (result.ok) {
        setStored(result.proxyUrl);
      }
    });
  }, []);

  const effective = (draft ?? stored ?? "").trim();
  const proxyInvalid = effective !== "" && !/^https?:\/\//i.test(effective);

  const onProxyChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setDraft(event.target.value);
  };

  const onSaveProxy = async () => {
    setSaving(true);
    try {
      const result = await window.codeWave.setUiPreferences({ proxyUrl: effective });
      if (result.ok) {
        setStored(effective);
        setDraft(null);
        setSavedTick(true);
        window.setTimeout(() => setSavedTick(false), 2000);
      } else {
        console.warn("Failed to persist proxy URL", result.reason);
      }
    } finally {
      setSaving(false);
    }
  };

  const onChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    const next = event.target.value as Locale;
    setLocale(next);
    void window.codeWave
      .setUiPreferences({ locale: next })
      .then((result) => {
        if (!result.ok) {
          console.warn("Failed to persist locale", result.reason);
        }
      });
  };

  return (
    <SettingsPanel
      title={t("settings.categories.general")}
      description={t("settings.general.description")}
    >
      <SettingsCard className="settings-general-appearance">
        <div className="settings-card-eyebrow">{t("settings.general.appearance")}</div>
        <div className="settings-form-row">
          <div className="settings-form-copy">
            <label className="settings-form-label" htmlFor="settings-language">
              {t("settings.language.label")}
            </label>
            <p className="settings-form-desc">{t("settings.language.description")}</p>
          </div>
          <div className="settings-form-control settings-form-control-inline">
            <select
              id="settings-language"
              className="settings-select"
              value={locale}
              onChange={onChange}
            >
              <option value="zh-CN">中文</option>
              <option value="en-US">English</option>
            </select>
          </div>
        </div>
        <div className="settings-form-row">
          <div className="settings-form-copy">
            <label className="settings-form-label" htmlFor="settings-theme">
              {t("settings.theme.label")}
            </label>
            <p className="settings-form-desc">{t("settings.theme.description")}</p>
          </div>
          <div className="settings-form-control settings-form-control-inline">
            <select
              id="settings-theme"
              className="settings-select"
              value={themeMode}
              onChange={(e) => setThemeMode(e.target.value as ThemeMode)}
            >
              <option value="system">{t("settings.theme.options.system")}</option>
              <option value="light">{t("settings.theme.options.light")}</option>
              <option value="dark">{t("settings.theme.options.dark")}</option>
            </select>
          </div>
        </div>
      </SettingsCard>
      <SettingsCard className="settings-general-proxy">
        <label className="settings-card-eyebrow" htmlFor="settings-proxy">
          {t("settings.proxy.label")}
        </label>
        <p className="settings-form-desc settings-general-proxy-description">
          {t("settings.proxy.description")}
        </p>
        <div className="settings-form-row settings-general-proxy-row">
          <div className="settings-form-control settings-form-control-inline">
            <input
              id="settings-proxy"
              className="settings-input settings-proxy-input"
              value={draft ?? stored}
              onChange={onProxyChange}
              placeholder={t("settings.proxy.placeholder")}
            />
            <button
              type="button"
              className="settings-inline-save"
              disabled={saving || proxyInvalid}
              onClick={() => void onSaveProxy()}
            >
              {savedTick ? t("settings.proxy.saved") : t("settings.proxy.save")}
            </button>
          </div>
        </div>
      </SettingsCard>
    </SettingsPanel>
  );
}
